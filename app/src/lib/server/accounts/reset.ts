/**
 * Access reset links (ADR-0041, TSK-B58243). The team owner makes a one-time link for a current member; whoever
 * holds it sets a new password. Only the SHA-256 of the 32-byte token is kept and looked up, as invites do
 * (ADR-0003); the raw token is returned once, to the owner who made it, and is never logged or recorded. Every
 * link that does not work (unknown, expired, used, withdrawn, its person moved on) gets the same answer.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, lt } from 'drizzle-orm';
import { listTokens, withdrawAll } from '#lib/server/agents/tokens.ts';
import { record } from '#lib/server/db/record.ts';
import {
	accessReset,
	account,
	event,
	membership,
	organization,
	recoveryCode,
	session,
	signInLink
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import {
	ACCESS_RESET_MADE,
	ACCESS_RESET_USED,
	ACCESS_RESET_WITHDRAWN
} from '#lib/server/team/events.ts';
import { collided } from '#lib/server/errors.ts';
import { stopLinksOf } from '#lib/server/links/index.ts';
import { ownerOf, uniqueViolation, type Done, type Member } from '#lib/server/team/index.ts';
import { checkNewPassword, newRecoveryCodes, type Problems } from './index.ts';
import { hashPassword } from './password.ts';
import {
	claimTry,
	counterKey,
	countLookup,
	FREE_FAILURES_PER_CLIENT,
	releaseTry,
	tooManyTries
} from './slowdown.ts';

const HOUR_MS = 60 * 60 * 1000;
/** How long a link works (ADR-0041 rule 2). */
export const RESET_HOURS = 24;
const MOST_CHARACTERS = 200;
const NOT_OWNER = 'Only the team owner can do that.';
const NOT_MEMBER = 'That person is not in your team.';
const YOURSELF = 'You cannot make a link for yourself: use one of your recovery codes.';
const NOT_VALID = 'This link is not valid. Ask the team owner for a new one.';
const BUSY = 'Try again.';
const NOT_RESTORED = 'The restored account is not a current member of the restored team.';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Thrown inside a change to undo all of it, with the words to show instead. */
// No parameter property: plain Node runs this file for `pnpm restore`, and strips types only.
class Refused extends Error {
	readonly problem: string;
	constructor(problem: string) {
		super(problem);
		this.problem = problem;
	}
}

/** The person's membership of the owner's team, locked and read again inside the change. */
async function currentMember(tx: Db, organizationId: string, accountId: string, lock = true) {
	const query = tx
		.select({ label: membership.label, accountId: membership.accountId })
		.from(membership)
		.where(
			and(
				eq(membership.organizationId, organizationId),
				eq(membership.accountId, accountId),
				isNull(membership.removedAt)
			)
		);
	const [row] = await (lock ? query.for('update') : query);
	if (!row) return null;
	return (await tx.$count(account, and(eq(account.id, accountId), isNull(account.deletedAt)))) > 0
		? row
		: null;
}

const isId = (value: unknown): value is string =>
	typeof value === 'string' &&
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** The owner is still the owner: read again inside the change, so a change of owner cannot slip past. */
async function stillOwner(tx: Db, owner: Member, actorId: string) {
	const [held] = await tx
		.select({ id: membership.id })
		.from(membership)
		.where(
			and(
				eq(membership.organizationId, owner.organizationId),
				eq(membership.accountId, actorId),
				isNull(membership.removedAt)
			)
		)
		.for('update');
	if (!held) throw new Refused(NOT_OWNER);
}

/**
 * A new reset link for a current member of the owner's team, never for the owner. An open link for the same
 * person is withdrawn in the same write. The token comes back once, here.
 */
export async function makeResetLink(
	db: Db,
	actorId: string,
	memberAccountId: string,
	now: Date
): Promise<Done<{ token: string; expiresAt: Date }>> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return { ok: false, problem: NOT_OWNER };
	if (!isId(memberAccountId)) return { ok: false, problem: NOT_MEMBER };
	// A uuid is the same in any case: compare and use it in one case only.
	memberAccountId = memberAccountId.toLowerCase();
	if (memberAccountId === actorId.toLowerCase()) return { ok: false, problem: YOURSELF };
	const token = randomBytes(32).toString('base64url');
	const expiresAt = new Date(now.getTime() + RESET_HOURS * HOUR_MS);
	let replaced = false;
	let label = '';
	try {
		await record(
			db,
			() => [
				{
					type: ACCESS_RESET_MADE,
					actorLabel: owner.label,
					viaAgent: false,
					at: now,
					before: null,
					after: label,
					reason: replaced ? 'Replaced an earlier link.' : null,
					organizationId: owner.organizationId
				}
			],
			async (tx) => {
				await stillOwner(tx, owner, actorId);
				const person = await currentMember(tx, owner.organizationId, memberAccountId);
				if (!person) throw new Refused(NOT_MEMBER);
				// The database's own value, not the typed one: never the owner themselves.
				if (person.accountId === actorId) throw new Refused(YOURSELF);
				label = person.label;
				const older = await tx
					.update(accessReset)
					.set({ withdrawnAt: now })
					.where(
						and(
							eq(accessReset.accountId, memberAccountId),
							isNull(accessReset.usedAt),
							isNull(accessReset.withdrawnAt)
						)
					)
					.returning({ id: accessReset.id });
				replaced = older.length > 0;
				await tx.insert(accessReset).values({
					id: randomUUID(),
					organizationId: owner.organizationId,
					accountId: memberAccountId,
					tokenHash: sha256(token),
					madeBy: actorId,
					madeAt: now,
					expiresAt
				});
			}
		);
	} catch (error) {
		if (error instanceof Refused) return { ok: false, problem: error.problem };
		if (uniqueViolation(error)) return { ok: false, problem: BUSY };
		throw error;
	}
	return { ok: true, token, expiresAt };
}

/**
 * The restore's variant (ADR-0039 rule 6, ADR-0041 rule 5): called after the restore has committed, with a
 * plain database, for the team owner. Made by nobody (`madeBy` null) and recorded under Kairan's own label,
 * through `record()` like any other reset link. Throws, and writes nothing, unless the account is a current,
 * live member of the team. Returns the raw token, to be printed once on the screen and nowhere else.
 */
export async function makeRestoreLink(
	db: Db,
	input: { organizationId: string; accountId: string; now: Date }
): Promise<string> {
	const { organizationId, accountId, now } = input;
	const token = randomBytes(32).toString('base64url');
	let label = '';
	let replaced = false;
	await record(
		db,
		() => [
			{
				type: ACCESS_RESET_MADE,
				actorLabel: 'Kairan',
				viaAgent: false,
				at: now,
				before: null,
				after: label,
				reason: replaced ? 'Made by a restore. Replaced an earlier link.' : 'Made by a restore.',
				organizationId
			}
		],
		async (tx) => {
			const person = await currentMember(tx, organizationId, accountId);
			if (!person) throw new Error(NOT_RESTORED);
			label = person.label;
			const older = await tx
				.update(accessReset)
				.set({ withdrawnAt: now })
				.where(
					and(
						eq(accessReset.accountId, accountId),
						isNull(accessReset.usedAt),
						isNull(accessReset.withdrawnAt)
					)
				)
				.returning({ id: accessReset.id });
			replaced = older.length > 0;
			await tx.insert(accessReset).values({
				organizationId,
				accountId,
				tokenHash: sha256(token),
				madeBy: null,
				madeAt: now,
				expiresAt: new Date(now.getTime() + RESET_HOURS * HOUR_MS)
			});
		}
	);
	return token;
}

/** Withdraws the open link of a member of the owner's team. */
export async function withdrawResetLink(
	db: Db,
	actorId: string,
	memberAccountId: string,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return { ok: false, problem: NOT_OWNER };
	if (!isId(memberAccountId)) return { ok: false, problem: NOT_MEMBER };
	memberAccountId = memberAccountId.toLowerCase();
	// Set inside the change, read when its entry is asked for.
	let label = '';
	try {
		await record(
			db,
			() => [
				{
					type: ACCESS_RESET_WITHDRAWN,
					actorLabel: owner.label,
					viaAgent: false,
					at: now,
					before: label,
					after: null,
					reason: null,
					organizationId: owner.organizationId
				}
			],
			async (tx) => {
				await stillOwner(tx, owner, actorId);
				const withdrawn = await tx
					.update(accessReset)
					.set({ withdrawnAt: now })
					.where(
						and(
							eq(accessReset.organizationId, owner.organizationId),
							eq(accessReset.accountId, memberAccountId),
							isNull(accessReset.usedAt),
							isNull(accessReset.withdrawnAt)
						)
					)
					.returning({ id: accessReset.id });
				if (withdrawn.length === 0) throw new Refused('There is no open link for that person.');
				const [person] = await tx
					.select({ label: membership.label })
					.from(membership)
					.where(
						and(
							eq(membership.organizationId, owner.organizationId),
							eq(membership.accountId, memberAccountId)
						)
					)
					.orderBy(desc(membership.joinedAt))
					.limit(1);
				label = person?.label ?? 'A member';
			}
		);
	} catch (error) {
		if (error instanceof Refused) return { ok: false, problem: error.problem };
		throw error;
	}
	return { ok: true };
}

export type OpenLink = { accountId: string; madeAt: Date; expiresAt: Date; expired: boolean };

/**
 * The Team page's view for the owner: each member's open link, never its token (only a hash exists).
 * Null for anyone but the team owner.
 */
export async function resetLinkFor(db: Db, actorId: string, now: Date): Promise<OpenLink[] | null> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return null;
	const rows = await db
		.select({
			accountId: accessReset.accountId,
			madeAt: accessReset.madeAt,
			expiresAt: accessReset.expiresAt
		})
		.from(accessReset)
		.where(
			and(
				eq(accessReset.organizationId, owner.organizationId),
				isNull(accessReset.usedAt),
				isNull(accessReset.withdrawnAt)
			)
		);
	return rows.map((row) => ({ ...row, expired: row.expiresAt.getTime() <= now.getTime() }));
}

const linkByToken = (tx: Db, raw: string) =>
	tx
		.select()
		.from(accessReset)
		.where(eq(accessReset.tokenHash, sha256(raw)));

/**
 * The link's row, only while it can still be used, and only while its person is still in its team. Locking
 * (a use) takes the locks in the order deleting an account, joining, the owner's make and a removal take
 * them: the accounts first (the maker's, then the person's), then the memberships in the same order, the
 * link's row last, and then checks everything again.
 */
async function usableLink(tx: Db, token: string, now: Date, lock: boolean) {
	const raw = text(token);
	if (raw === '' || raw.length > MOST_CHARACTERS) return null;
	let [row] = await linkByToken(tx, raw);
	if (!row) return null;
	if (lock) {
		// The accounts first, then the memberships: the order a deletion and joining take them.
		for (const id of [row.madeBy, row.accountId])
			if (id)
				await tx.select({ id: account.id }).from(account).where(eq(account.id, id)).for('update');
		if (row.madeBy) await currentMember(tx, row.organizationId, row.madeBy);
		await currentMember(tx, row.organizationId, row.accountId);
		[row] = await linkByToken(tx, raw).for('update');
		if (!row) return null;
	}
	if (row.usedAt || row.withdrawnAt) return null;
	// Both ends are checked here: the database cannot tell a raw token from its hash, so the limit is code's.
	if (row.expiresAt.getTime() <= now.getTime()) return null;
	if (row.madeAt.getTime() + RESET_HOURS * HOUR_MS <= now.getTime()) return null;
	const person = await currentMember(tx, row.organizationId, row.accountId, lock);
	if (!person) return null;
	// Made by a team owner who is still in the team (or by a restore, madeBy null).
	if (row.madeBy && !(await currentMember(tx, row.organizationId, row.madeBy, lock))) return null;
	const [who] = await tx
		.select({ email: account.email, teamName: organization.name })
		.from(account)
		.innerJoin(organization, eq(organization.id, row.organizationId))
		.where(eq(account.id, row.accountId));
	if (!who) return null;
	return { ...row, ...who, label: person.label };
}

/** A working assistant's key as the reset page lists it: never its fingerprint. */
export type ResetKey = { name: string; createdAt: Date; lastUsedAt: Date | null };

export type ResetPreview =
	{ ok: true; email: string; teamName: string; keys: ResetKey[] } | { ok: false; problem: string };

/**
 * Whose access a link resets, for the page that asks for the new password. Every link that does not work
 * answers in the same words, so nothing is learned from the difference. Counted per client like a lookup.
 */
export async function previewReset(
	db: Db,
	token: string,
	now: Date,
	client = ''
): Promise<ResetPreview> {
	const wait = await countLookup(db, counterKey('lookup-client', text(client)), now);
	if (wait > 0) return { ok: false, problem: tooManyTries(wait) };
	const row = await usableLink(db, token, now, false);
	if (!row) return { ok: false, problem: NOT_VALID };
	const keys = (await listTokens(db, row.accountId)).map((key) => ({
		name: key.name,
		createdAt: key.createdAt,
		lastUsedAt: key.lastUsedAt
	}));
	return { ok: true, email: row.email, teamName: row.teamName, keys };
}

/**
 * Sets the new password behind a link: ends every session, replaces the recovery codes (the new ones come
 * back once), disconnects Google and GitHub, withdraws the account's assistants' keys unless asked not to, and
 * records it; then stops the public links of the account's own documents (ADR-0049 rule 3). Once only.
 */
export async function useResetLink(
	db: Db,
	token: string,
	input: { password: string; again: string; withdrawKeys?: boolean },
	now: Date,
	client = ''
): Promise<
	{ ok: true; email: string; recoveryCodes: string[] } | { ok: false; problems: Problems }
> {
	const problems = checkNewPassword(input?.password, input?.again);
	if (Object.keys(problems).length > 0) return { ok: false, problems };
	const fail = (form: string) => ({ ok: false as const, problems: { form } as Problems });
	const clientKey = counterKey('fail-client', text(client));
	// Claimed before any password work, and given back on success: a bad link counts like a wrong password.
	const wait = await claimTry(db, clientKey, FREE_FAILURES_PER_CLIENT, now);
	if (wait > 0) return fail(tooManyTries(wait));
	// Always spent, so the time taken does not tell a good link from a bad one.
	const passwordHash = await hashPassword(text(input.password));
	const withdrawKeys = input.withdrawKeys !== false;
	let label = '';
	let email = '';
	let organizationId = '';
	let fresh: ReturnType<typeof newRecoveryCodes> | null = null;
	let withdrawn = false;
	let accountId = '';
	try {
		await record(
			db,
			() => [
				{
					type: ACCESS_RESET_USED,
					actorLabel: label,
					viaAgent: false,
					at: now,
					before: null,
					after: null,
					reason: withdrawn ? 'Assistants’ keys withdrawn.' : null,
					organizationId
				}
			],
			async (tx) => {
				const link = await usableLink(tx, token, now, true);
				if (!link) throw new Refused(NOT_VALID);
				label = link.label;
				email = link.email;
				organizationId = link.organizationId;
				// Locked: a deletion under way finishes first, and the account is then not found.
				const [row] = await tx
					.select({ id: account.id })
					.from(account)
					.where(and(eq(account.id, link.accountId), isNull(account.deletedAt)))
					.for('update');
				if (!row) throw new Refused(NOT_VALID);
				// One statement: two requests with the same link cannot both get the row back.
				const spent = await tx
					.update(accessReset)
					.set({ usedAt: now })
					.where(
						and(
							eq(accessReset.id, link.id),
							isNull(accessReset.usedAt),
							isNull(accessReset.withdrawnAt)
						)
					)
					.returning({ id: accessReset.id });
				if (spent.length === 0) throw new Refused(NOT_VALID);
				await tx.update(account).set({ passwordHash }).where(eq(account.id, link.accountId));
				await tx.delete(session).where(eq(session.accountId, link.accountId));
				await tx.delete(recoveryCode).where(eq(recoveryCode.accountId, link.accountId));
				// Whoever holds the link takes the account over: no other way in is left behind (ADR-0049 rule 3).
				await tx.delete(signInLink).where(eq(signInLink.accountId, link.accountId));
				fresh = newRecoveryCodes(link.accountId);
				await tx.insert(recoveryCode).values(fresh.rows);
				if (withdrawKeys) {
					withdrawn = (await listTokens(tx, link.accountId)).length > 0;
					await withdrawAll(tx, link.accountId, now);
				}
				accountId = link.accountId;
			}
		);
	} catch (error) {
		if (error instanceof Refused) return fail(error.problem);
		// Two writes met and the database ended one: nothing was changed, so the try is given back.
		if (collided(error)) {
			await releaseTry(db, clientKey);
			return fail(BUSY);
		}
		throw error;
	}
	await releaseTry(db, clientKey);
	// The member's own documents are not the team's: a link made public before the reset is not left open to
	// whoever reset it, each stop with its entry (ADR-0049 rule 3). The member can turn one on again.
	await stopLinksOf(db, accountId, now);
	return { ok: true, email, recoveryCodes: fresh!.codes };
}

/**
 * When this account's access was last reset and by whom, for its Account page (ADR-0041 rule 4), read from
 * the record, which a full copy keeps. `by` is the owner's label, or null for a restore (made by Kairan).
 * Null when it never was.
 */
export async function lastReset(
	db: Db,
	accountId: string
): Promise<{ at: Date; by: string | null } | null> {
	const places = await db
		.select({ organizationId: membership.organizationId, label: membership.label })
		.from(membership)
		.where(eq(membership.accountId, accountId));
	if (places.length === 0) return null;
	const used = await db
		.select({
			id: event.id,
			at: event.at,
			organizationId: event.organizationId,
			label: event.actorLabel
		})
		.from(event)
		.where(
			and(
				eq(event.type, ACCESS_RESET_USED),
				inArray(
					event.organizationId,
					places.map((place) => place.organizationId)
				),
				inArray(
					event.actorLabel,
					places.map((place) => place.label)
				)
			)
		)
		.orderBy(desc(event.id))
		.limit(50);
	const found = used.find((entry) =>
		places.some((p) => p.organizationId === entry.organizationId && p.label === entry.label)
	);
	if (!found) return null;
	const [made] = await db
		.select({ by: event.actorLabel })
		.from(event)
		.where(
			and(
				eq(event.type, ACCESS_RESET_MADE),
				eq(event.organizationId, found.organizationId!),
				eq(event.after, found.label),
				lt(event.id, found.id)
			)
		)
		.orderBy(desc(event.id))
		.limit(1);
	return { at: found.at, by: !made || made.by === 'Kairan' ? null : made.by };
}
