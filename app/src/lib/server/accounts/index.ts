import { createHash, randomBytes, randomInt } from 'node:crypto';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { withdrawAll } from '#lib/server/agents/tokens.ts';
import { record } from '#lib/server/db/record.ts';
import {
	accessReset,
	account,
	membership,
	recoveryCode,
	session,
	signInLink
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ACCESS_RESET_WITHDRAWN } from '#lib/server/team/events.ts';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './password.ts';
import {
	clearFailures,
	claimFailureTries,
	countLookup,
	counterKey,
	tooManyTries
} from './slowdown.ts';

/** `siteAdmin` is read with a session only (ADR-0044): whoever runs Kairan, made by a command and never by a page. */
export type Account = { id: string; email: string; siteAdmin?: boolean };
export const SESSION_COOKIE = 'kairan_session';
export type NewSession = { token: string; expiresAt: Date };
export type Problems = Partial<
	Record<'email' | 'password' | 'confirm' | 'code' | 'current' | 'form', string>
>;

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_DAYS = 30;
const RENEW_BELOW_DAYS = 15;
const CODE_COUNT = 10;
/** 16 characters of 31: about 79 bits, enough that the table's SHA-256 cannot be searched if it leaks. */
const CODE_LENGTH = 16;
/** No 0, o, 1, l or i: what a person copying a code by hand would mix up. */
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

const NO_MATCH = "That email and password don't match.";
const SIGN_IN_AGAIN = 'Sign in again to change your password.';
const NO_MATCH_CODE = "That email and recovery code don't match.";
const EXISTS = 'There is already an account with this email. Enter its password.';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
/** Inputs arrive from the network: anything that is not a string is empty. */
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** An email as accounts keep it (trimmed, lower-case), or the words that refuse it. */
export function checkEmail(value: unknown): { email: string } | { problem: string } {
	const email = text(value).trim().toLowerCase();
	const parts = email.split('@');
	const ok =
		email.length <= 254 &&
		parts.length === 2 &&
		parts[0] !== '' &&
		parts[1] !== '' &&
		!/\s/.test(email) &&
		![...email].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
	return ok ? { email } : { problem: 'Enter an email address, like name@example.com.' };
}

/** The rules for a new password, as signing up uses them; also used by an access reset link (ADR-0041). */
export function checkNewPassword(password: unknown, confirm: unknown): Problems {
	const value = text(password);
	const problems: Problems = {};
	if (value.trim() === '') problems.password = 'Enter a password of at least 12 characters.';
	else if (value.length < 12) problems.password = 'Use at least 12 characters.';
	else if (value.length > 256) problems.password = 'Use at most 256 characters.';
	else if (text(confirm) !== value) problems.confirm = 'The two passwords are different.';
	return problems;
}

const formProblem = (form: string) => ({ ok: false as const, problems: { form } as Problems });

async function newSession(db: Db, accountId: string, now: Date): Promise<NewSession> {
	const token = randomBytes(32).toString('base64url');
	const expiresAt = new Date(now.getTime() + SESSION_DAYS * DAY_MS);
	await db.insert(session).values({ id: sha256(token), accountId, createdAt: now, expiresAt });
	return { token, expiresAt };
}

/**
 * A new session for an account that is not deleted, made under a lock on the account row so a deletion under
 * way finishes first (ADR-0021 rule 1). For a sign-in that is not by password: Google or GitHub (ADR-0045).
 * Null when the account is gone.
 */
export async function startSession(
	db: Db,
	accountId: string,
	now: Date
): Promise<NewSession | null> {
	return db.transaction(async (tx) => {
		const [live] = await tx
			.select({ id: account.id })
			.from(account)
			.where(and(eq(account.id, accountId), isNull(account.deletedAt)))
			.for('share');
		return live ? newSession(tx, accountId, now) : null;
	});
}

class NoOpenLinks extends Error {}

/**
 * Runs a change to an account's password (a new password, or one set with a recovery code) in one
 * transaction, and withdraws the account's open access reset links in it, each with an entry in the record
 * and the reason why (ADR-0041 rule 2): a link must not outlive the member's own recovery. With no open link
 * there is nothing to record, so a plain transaction does it.
 */
async function changeWithdrawingLinks<T>(
	db: Db,
	accountId: string,
	now: Date,
	reason: string,
	write: (tx: Db) => Promise<T>,
	tries = 3
): Promise<T> {
	const open = and(
		eq(accessReset.accountId, accountId),
		isNull(accessReset.usedAt),
		isNull(accessReset.withdrawnAt)
	);
	if (accountId === '' || (await db.$count(accessReset, open)) === 0) return db.transaction(write);
	let labels: { organizationId: string; label: string }[] = [];
	try {
		return await record(
			db,
			() => {
				// The link was used or withdrawn between the look and the lock: nothing to record.
				if (labels.length === 0) throw new NoOpenLinks();
				return labels.map(({ organizationId, label }) => ({
					type: ACCESS_RESET_WITHDRAWN,
					actorLabel: label,
					viaAgent: false,
					at: now,
					before: label,
					after: null,
					reason,
					organizationId
				}));
			},
			async (tx) => {
				const out = await write(tx);
				const links = await tx
					.update(accessReset)
					.set({ withdrawnAt: now })
					.where(open)
					.returning({ organizationId: accessReset.organizationId });
				labels = [];
				for (const link of links) {
					const [person] = await tx
						.select({ label: membership.label })
						.from(membership)
						.where(
							and(
								eq(membership.organizationId, link.organizationId),
								eq(membership.accountId, accountId)
							)
						)
						.orderBy(desc(membership.joinedAt))
						.limit(1);
					labels.push({ organizationId: link.organizationId, label: person?.label ?? 'A member' });
				}
				return out;
			}
		);
	} catch (error) {
		// Looked at again: a link may have been made or replaced while this change waited.
		if (error instanceof NoOpenLinks) {
			if (tries <= 1) return db.transaction(write);
			return changeWithdrawingLinks(db, accountId, now, reason, write, tries - 1);
		}
		throw error;
	}
}

function makeCodes(): string[] {
	const codes = new Set<string>();
	while (codes.size < CODE_COUNT) {
		let code = '';
		for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
		codes.add(code.match(/.{4}/g)!.join('-'));
	}
	return [...codes];
}

/** Ten new recovery codes, and the rows that keep their hashes: the codes are shown once and never kept. */
export function newRecoveryCodes(accountId: string) {
	const codes = makeCodes();
	return {
		codes,
		rows: codes.map((code) => ({ accountId, codeHash: sha256(normaliseCode(code)) }))
	};
}

const normaliseCode = (code: string) => code.replace(/[\s-]/g, '').toLowerCase();

const uniqueViolation = (error: unknown) => {
	const cause = (error as { cause?: { code?: string } })?.cause ?? (error as { code?: string });
	return cause?.code === '23505';
};

/**
 * Does this email have an account? The email step shows it, as sign-up must (it says "there is already an
 * account"). The only brake is the per-client limit (the slowdown module), so a client can ask a bounded number of
 * times in a window; the answer is not hidden.
 */
export async function lookupEmail(
	db: Db,
	input: { email: string },
	now: Date,
	client: string
): Promise<{ ok: true; email: string; exists: boolean } | { ok: false; problems: Problems }> {
	const checked = checkEmail(input?.email);
	if ('problem' in checked) return { ok: false, problems: { email: checked.problem } };
	const wait = await countLookup(db, counterKey('lookup-client', text(client)), now);
	if (wait > 0) return formProblem(tooManyTries(wait));
	const exists = (await db.$count(account, eq(account.email, checked.email))) > 0;
	return { ok: true, email: checked.email, exists };
}

export async function signIn(
	db: Db,
	input: { email: string; password: string },
	now: Date,
	client: string
): Promise<
	{ ok: true; account: Account; session: NewSession } | { ok: false; problems: Problems }
> {
	const checked = checkEmail(input?.email);
	if ('problem' in checked) return { ok: false, problems: { email: checked.problem } };
	const password = text(input?.password);
	if (password === '') return { ok: false, problems: { password: 'Enter your password.' } };

	const emailKey = counterKey('fail-email', checked.email);
	const clientKey = counterKey('fail-client', text(client));
	// Claimed before any scrypt work: a burst of guesses cannot all get through.
	const wait = await claimFailureTries(db, emailKey, clientKey, now);
	if (wait > 0) return formProblem(tooManyTries(wait));

	const [row] = await db.select().from(account).where(eq(account.email, checked.email));
	// An account with no real hash (no password yet, as after a restore, ADR-0039) or no account at all takes
	// as long as a wrong password, and is refused whatever the dummy check says.
	const real = !!row && row.passwordHash.startsWith('scrypt$');
	const matches = real
		? await verifyPassword(password, row.passwordHash)
		: await verifyAgainstDummy(password);
	if (!row || !real || !matches) return formProblem(NO_MATCH);
	// The password was checked against what was read above. A change of password, a recovery code or an access
	// reset may have committed since: the session is made under a lock on the account, only if that hash is
	// still the one just verified and the account is not deleted (ADR-0021 rule 1, ADR-0041 rule 3).
	const made = await db.transaction(async (tx) => {
		const [live] = await tx
			.select({ id: account.id })
			.from(account)
			.where(
				and(
					eq(account.id, row.id),
					eq(account.passwordHash, row.passwordHash),
					isNull(account.deletedAt)
				)
			)
			.for('share');
		return live ? newSession(tx, row.id, now) : null;
	});
	if (!made) return formProblem(NO_MATCH);
	await clearFailures(db, emailKey, clientKey);
	return { ok: true, account: { id: row.id, email: row.email }, session: made };
}

export async function createAccount(
	db: Db,
	input: { email: string; password: string; confirm: string },
	now: Date,
	client: string
): Promise<
	| { ok: true; account: Account; session: NewSession; recoveryCodes: string[] }
	| { ok: false; problems: Problems; exists?: true }
> {
	const checked = checkEmail(input?.email);
	const problems: Problems = checkNewPassword(input?.password, input?.confirm);
	if ('problem' in checked) problems.email = checked.problem;
	if (Object.keys(problems).length > 0 || 'problem' in checked) return { ok: false, problems };

	const wait = await countLookup(db, counterKey('lookup-client', text(client)), now);
	if (wait > 0) return formProblem(tooManyTries(wait));

	const taken = { ok: false as const, exists: true as const, problems: { form: EXISTS } };
	if ((await db.$count(account, eq(account.email, checked.email))) > 0) return taken;

	const passwordHash = await hashPassword(text(input.password));
	const codes = makeCodes();
	try {
		return await db.transaction(async (tx) => {
			const [row] = await tx
				.insert(account)
				.values({ email: checked.email, passwordHash, createdAt: now })
				.returning();
			if (!row) throw new Error('The account was not created.');
			await tx
				.insert(recoveryCode)
				.values(
					codes.map((code) => ({ accountId: row.id, codeHash: sha256(normaliseCode(code)) }))
				);
			const made = await newSession(tx, row.id, now);
			return {
				ok: true as const,
				account: { id: row.id, email: row.email },
				session: made,
				recoveryCodes: codes
			};
		});
	} catch (error) {
		// Another request made the same account between the check and the insert.
		if (uniqueViolation(error)) return taken;
		throw error;
	}
}

export async function recoverWithCode(
	db: Db,
	input: {
		email: string;
		code: string;
		password: string;
		confirm: string;
		/** Withdraw the account's assistants' keys too; on unless it is `false`, as on the reset page. */
		withdrawKeys?: boolean;
	},
	now: Date,
	client: string
): Promise<
	{ ok: true; account: Account; session: NewSession } | { ok: false; problems: Problems }
> {
	const checked = checkEmail(input?.email);
	const problems: Problems = checkNewPassword(input?.password, input?.confirm);
	const code = normaliseCode(text(input?.code));
	if ('problem' in checked) problems.email = checked.problem;
	if (code === '') problems.code = 'Enter one of your recovery codes.';
	if (Object.keys(problems).length > 0 || 'problem' in checked) return { ok: false, problems };

	const emailKey = counterKey('fail-email', checked.email);
	const clientKey = counterKey('fail-client', text(client));
	// Claimed before any scrypt work: a burst of guesses cannot all get through.
	const wait = await claimFailureTries(db, emailKey, clientKey, now);
	if (wait > 0) return formProblem(tooManyTries(wait));

	// Always spent, so the time taken does not tell whether the email or the code was right.
	const passwordHash = await hashPassword(text(input.password));
	const withdrawKeys = input.withdrawKeys !== false;
	// Read only to find which account's open links go with the change; the lock below decides.
	const [found] = await db
		.select({ id: account.id })
		.from(account)
		.where(and(eq(account.email, checked.email), isNull(account.deletedAt)));
	const noMatch = new Error('no match');
	let done: { account: Account; session: NewSession } | null = null;
	try {
		done = await changeWithdrawingLinks(
			db,
			found?.id ?? '',
			now,
			'Used a recovery code.',
			async (tx) => {
				// Locked: a deletion under way finishes first, and the account is then not found.
				const [row] = await tx
					.select()
					.from(account)
					.where(and(eq(account.email, checked.email), isNull(account.deletedAt)))
					.for('update');
				if (!row) throw noMatch;
				// One statement: two requests with the same code cannot both get the row back.
				const spent = await tx
					.update(recoveryCode)
					.set({ usedAt: now })
					.where(
						and(
							eq(recoveryCode.accountId, row.id),
							eq(recoveryCode.codeHash, sha256(code)),
							isNull(recoveryCode.usedAt)
						)
					)
					.returning({ id: recoveryCode.id });
				if (spent.length === 0) throw noMatch;
				await tx.update(account).set({ passwordHash }).where(eq(account.id, row.id));
				await tx.delete(session).where(eq(session.accountId, row.id));
				// Google and GitHub are disconnected too (ADR-0049 rule 2): a recovery takes the account back from
				// whoever had another way in, and the person connects their own again on Account.
				await tx.delete(signInLink).where(eq(signInLink.accountId, row.id));
				if (withdrawKeys) await withdrawAll(tx, row.id, now);
				return {
					account: { id: row.id, email: row.email },
					session: await newSession(tx, row.id, now)
				};
			}
		);
	} catch (error) {
		if (error !== noMatch) throw error;
	}
	if (!done) return formProblem(NO_MATCH_CODE);
	await clearFailures(db, emailKey, clientKey);
	return { ok: true, ...done };
}

/** The account behind a cookie's token, or null. Under 15 days left, the session is extended to 30. */
export async function readSession(
	db: Db,
	token: string,
	now: Date
): Promise<{ account: Account; expiresAt: Date; renewed: boolean } | null> {
	const raw = text(token);
	if (raw === '') return null;
	const id = sha256(raw);
	const [row] = await db
		.select({
			expiresAt: session.expiresAt,
			id: account.id,
			email: account.email,
			siteAdmin: account.siteAdmin
		})
		.from(session)
		.innerJoin(account, eq(account.id, session.accountId))
		// A deleted account has no live session, even one a sign-in made while it was being deleted.
		.where(and(eq(session.id, id), isNull(account.deletedAt)));
	if (!row) return null;
	if (row.expiresAt.getTime() <= now.getTime()) {
		await db.delete(session).where(eq(session.id, id));
		return null;
	}
	let expiresAt = row.expiresAt;
	let renewed = false;
	if (expiresAt.getTime() - now.getTime() < RENEW_BELOW_DAYS * DAY_MS) {
		expiresAt = new Date(now.getTime() + SESSION_DAYS * DAY_MS);
		renewed = true;
		await db.update(session).set({ expiresAt }).where(eq(session.id, id));
	}
	return {
		account: { id: row.id, email: row.email, siteAdmin: row.siteAdmin },
		expiresAt,
		renewed
	};
}

/** How recent a sign-in must be for a change that adds a way in when there is no password to ask for (ADR-0049 rule 1). */
export const RECENT_SIGN_IN_MINUTES = 10;
const NOT_RECENT = `For your safety, this needs a fresh sign-in. Sign out, sign in again, then do it within ${RECENT_SIGN_IN_MINUTES} minutes.`;

/**
 * Whether the browser holding this session, of this account, signed in within the last RECENT_SIGN_IN_MINUTES. A
 * renewed session keeps the time it started.
 */
export async function signedInRecently(
	db: Db,
	token: string,
	accountId: string,
	now: Date
): Promise<boolean> {
	const raw = text(token);
	if (raw === '') return false;
	const [row] = await db
		.select({ createdAt: session.createdAt })
		.from(session)
		.where(and(eq(session.id, sha256(raw)), eq(session.accountId, accountId)));
	return !!row && now.getTime() - row.createdAt.getTime() <= RECENT_SIGN_IN_MINUTES * 60_000;
}

export type ItIsYou = { ok: true } | { ok: false; field: 'current' | 'form'; problem: string };

/**
 * The signed-in person shows it is them before a change that adds a way into the account (ADR-0049 rule 1): with a
 * password, by typing it, counted as a wrong sign-in is; with none, by a sign-in in the last RECENT_SIGN_IN_MINUTES.
 * A stolen session alone then cannot connect another Google or GitHub account, nor set a first password.
 */
export async function confirmItIsYou(
	db: Db,
	accountId: string,
	token: string,
	current: string,
	now: Date,
	client: string
): Promise<ItIsYou> {
	const [row] = await db
		.select({ email: account.email, passwordHash: account.passwordHash })
		.from(account)
		.where(and(eq(account.id, accountId), isNull(account.deletedAt)));
	if (!row) return { ok: false, field: 'form', problem: 'Sign in again.' };
	if (!row.passwordHash.startsWith('scrypt$'))
		return (await signedInRecently(db, token, accountId, now))
			? { ok: true }
			: { ok: false, field: 'form', problem: NOT_RECENT };
	const password = text(current);
	if (password === '') return { ok: false, field: 'current', problem: 'Enter your password.' };
	const emailKey = counterKey('fail-email', row.email);
	const clientKey = counterKey('fail-client', text(client));
	// Claimed before any scrypt work: a burst of guesses cannot all get through.
	const wait = await claimFailureTries(db, emailKey, clientKey, now);
	if (wait > 0) return { ok: false, field: 'form', problem: tooManyTries(wait) };
	if (!(await verifyPassword(password, row.passwordHash)))
		return { ok: false, field: 'current', problem: 'That is not your password.' };
	await clearFailures(db, emailKey, clientKey);
	return { ok: true };
}

// No parameter property: the restore command loads this file under plain Node, which only strips types.
class TakeoverRefused extends Error {
	readonly reason: 'verified' | 'gone' | 'taken';
	constructor(reason: 'verified' | 'gone' | 'taken') {
		super(reason);
		this.reason = reason;
	}
}

export type TakenOver =
	| { ok: true; account: Account; session: NewSession; recoveryCodes: string[] }
	| { ok: false; reason: 'verified' | 'gone' | 'taken' };

/**
 * A verified sign-in wins (ADR-0049 rule 4): the person Google or GitHub has just shown to own an email takes over
 * the account that holds it, when nobody ever showed that account to own it. In one transaction its password is
 * cleared, every browser is signed out, its recovery codes are replaced (the new ones come back once), its provider
 * links give way to this one, its assistants' keys and open access reset links are withdrawn, and its email is marked
 * shown. The account, its documents and its teams stay. Its public links are stopped by the caller, after.
 */
export async function takeOverUnverified(
	db: Db,
	provider: 'google' | 'github',
	identity: { subject: string; email: string },
	now: Date
): Promise<TakenOver> {
	// Read only to find which account's open links go with the change; the lock below decides.
	const [found] = await db
		.select({ id: account.id })
		.from(account)
		.where(and(eq(account.email, identity.email), isNull(account.deletedAt)));
	if (!found) return { ok: false, reason: 'gone' };
	const name = provider === 'google' ? 'Google' : 'GitHub';
	try {
		return await changeWithdrawingLinks(
			db,
			found.id,
			now,
			`Their email was claimed through ${name}.`,
			async (tx) => {
				const [row] = await tx
					.select()
					.from(account)
					.where(
						and(
							eq(account.id, found.id),
							eq(account.email, identity.email),
							isNull(account.deletedAt)
						)
					)
					.for('update');
				if (!row) throw new TakeoverRefused('gone');
				if (row.emailVerifiedAt) throw new TakeoverRefused('verified');
				const [held] = await tx
					.select({ accountId: signInLink.accountId })
					.from(signInLink)
					.where(and(eq(signInLink.provider, provider), eq(signInLink.subject, identity.subject)));
				if (held) throw new TakeoverRefused('taken');
				await tx
					.update(account)
					.set({ passwordHash: '', emailVerifiedAt: now })
					.where(eq(account.id, row.id));
				await tx.delete(session).where(eq(session.accountId, row.id));
				await tx.delete(recoveryCode).where(eq(recoveryCode.accountId, row.id));
				const fresh = newRecoveryCodes(row.id);
				await tx.insert(recoveryCode).values(fresh.rows);
				await tx.delete(signInLink).where(eq(signInLink.accountId, row.id));
				await tx.insert(signInLink).values({
					provider,
					subject: identity.subject,
					accountId: row.id,
					email: identity.email,
					linkedAt: now
				});
				await withdrawAll(tx, row.id, now);
				return {
					ok: true as const,
					account: { id: row.id, email: row.email },
					session: await newSession(tx, row.id, now),
					recoveryCodes: fresh.codes
				};
			}
		);
	} catch (error) {
		if (error instanceof TakeoverRefused) return { ok: false, reason: error.reason };
		// The same provider account was linked by another request between the look and the insert.
		if (uniqueViolation(error)) return { ok: false, reason: 'taken' };
		throw error;
	}
}

/** Ends one session. A token nobody holds is not an error. */
export async function signOut(db: Db, token: string): Promise<void> {
	const raw = text(token);
	if (raw === '') return;
	await db.delete(session).where(eq(session.id, sha256(raw)));
}

/**
 * A signed-in person's new password (ADR-0021 rule 1). Wrong current passwords count as wrong
 * sign-ins do, so a stolen session cannot guess its way to the password. Every other browser is
 * signed out; the one holding `keepToken` stays. Recovery codes are untouched. The account's assistants'
 * keys are withdrawn too, unless `withdrawKeys` is `false`, and so is its open access reset link.
 */
export async function changePassword(
	db: Db,
	accountId: string,
	keepToken: string,
	input: { current: string; password: string; confirm: string; withdrawKeys?: boolean },
	now: Date,
	client: string
): Promise<{ ok: true } | { ok: false; problems: Problems }> {
	const current = text(input?.current);
	const problems: Problems = checkNewPassword(input?.password, input?.confirm);
	if (current === '') problems.current = 'Enter your current password.';
	if (Object.keys(problems).length > 0) return { ok: false, problems };

	const [row] = await db
		.select()
		.from(account)
		.where(and(eq(account.id, accountId), isNull(account.deletedAt)));
	if (!row) return formProblem(SIGN_IN_AGAIN);
	const emailKey = counterKey('fail-email', row.email);
	const clientKey = counterKey('fail-client', text(client));
	// Claimed before any scrypt work: a burst of guesses cannot all get through.
	const wait = await claimFailureTries(db, emailKey, clientKey, now);
	if (wait > 0) return formProblem(tooManyTries(wait));
	if (!(await verifyPassword(current, row.passwordHash))) {
		return { ok: false, problems: { current: 'That is not your current password.' } };
	}
	await clearFailures(db, emailKey, clientKey);

	const passwordHash = await hashPassword(text(input.password));
	const keep = sha256(text(keepToken));
	const withdrawKeys = input.withdrawKeys !== false;
	const stale = new Error('stale');
	try {
		await changeWithdrawingLinks(db, accountId, now, 'Changed their password.', async (tx) => {
			// Only if the password is still the one just checked: an access reset or a recovery that committed
			// meanwhile is not overwritten (ADR-0041 rule 3). Waits for a deletion under way, then finds it gone.
			const updated = await tx
				.update(account)
				.set({ passwordHash })
				.where(
					and(
						eq(account.id, accountId),
						eq(account.passwordHash, row.passwordHash),
						isNull(account.deletedAt)
					)
				)
				.returning({ id: account.id });
			// Undoes the whole change, links and keys included.
			if (updated.length === 0) throw stale;
			await tx.delete(session).where(and(eq(session.accountId, accountId), ne(session.id, keep)));
			if (withdrawKeys) await withdrawAll(tx, accountId, now);
		});
	} catch (error) {
		if (error === stale) return formProblem(SIGN_IN_AGAIN);
		throw error;
	}
	return { ok: true };
}

export async function recoveryCodesLeft(db: Db, accountId: string): Promise<number> {
	return db.$count(
		recoveryCode,
		and(eq(recoveryCode.accountId, accountId), isNull(recoveryCode.usedAt))
	);
}
