import { createHash, randomBytes, randomInt } from 'node:crypto';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { account, recoveryCode, session } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './password.ts';
import {
	clearFailures,
	claimFailureTries,
	countLookup,
	counterKey,
	tooManyTries
} from './slowdown.ts';

export type Account = { id: string; email: string };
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

/** Is this email new here? Counted per client, so the lookup cannot be used to list who has an account. */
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
	await clearFailures(db, emailKey, clientKey);
	return {
		ok: true,
		account: { id: row.id, email: row.email },
		session: await newSession(db, row.id, now)
	};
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
	input: { email: string; code: string; password: string; confirm: string },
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
	const done = await db.transaction(async (tx) => {
		// Locked: a deletion under way finishes first, and the account is then not found.
		const [row] = await tx
			.select()
			.from(account)
			.where(and(eq(account.email, checked.email), isNull(account.deletedAt)))
			.for('update');
		if (!row) return null;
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
		if (spent.length === 0) return null;
		await tx.update(account).set({ passwordHash }).where(eq(account.id, row.id));
		await tx.delete(session).where(eq(session.accountId, row.id));
		return {
			account: { id: row.id, email: row.email },
			session: await newSession(tx, row.id, now)
		};
	});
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
		.select({ expiresAt: session.expiresAt, id: account.id, email: account.email })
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
	return { account: { id: row.id, email: row.email }, expiresAt, renewed };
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
 * signed out; the one holding `keepToken` stays. Recovery codes are untouched.
 */
export async function changePassword(
	db: Db,
	accountId: string,
	keepToken: string,
	input: { current: string; password: string; confirm: string },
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
	const changed = await db.transaction(async (tx) => {
		// Waits for a deletion under way, then finds the account gone and changes nothing.
		const updated = await tx
			.update(account)
			.set({ passwordHash })
			.where(and(eq(account.id, accountId), isNull(account.deletedAt)))
			.returning({ id: account.id });
		if (updated.length === 0) return false;
		await tx.delete(session).where(and(eq(session.accountId, accountId), ne(session.id, keep)));
		return true;
	});
	return changed ? { ok: true } : formProblem(SIGN_IN_AGAIN);
}

export async function recoveryCodesLeft(db: Db, accountId: string): Promise<number> {
	return db.$count(
		recoveryCode,
		and(eq(recoveryCode.accountId, accountId), isNull(recoveryCode.usedAt))
	);
}
