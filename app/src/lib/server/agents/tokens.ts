/**
 * Personal keys for an AI assistant (ADR-0009, ADR-0033, TSK-8E969D, TSK-2E1F7E). A key is 256 random bits
 * shown once; only its SHA-256 is stored, and a request is looked up by that hash, row by row, every time:
 * a key withdrawn a moment ago, or whose person deleted their account, is refused on the very next request.
 * Nothing here is cached, and no key has an expiry date it does not have.
 *
 * A key's creating, naming and withdrawing are bookkeeping, like a session: no entry in the record.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, count, eq, isNull, lt, or, sql } from 'drizzle-orm';
import {
	claimTry,
	clientNetwork,
	FREE_FAILURES_PER_CLIENT
} from '#lib/server/accounts/slowdown.ts';
import { account, agentToken, attemptCounter } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { isId, memberOf, NOT_FOUND, uniqueViolation } from '#lib/server/team/index.ts';
import type { Acting } from './acting.ts';

/** Keys a person may have at once, and the requests each may make in one 15-minute window (the plan's defaults). */
export const MAX_ACTIVE_KEYS = 10;
export const REQUESTS_PER_WINDOW = 600;
/** All of one person's keys together: making and withdrawing keys cannot multiply the allowance. */
export const REQUESTS_PER_ACCOUNT = 1200;
export const WINDOW_MS = 15 * 60 * 1000;
/** How long a key's "last used" is left alone before it is written again: one write a minute at most. */
const USED_EVERY_MS = 60 * 1000;
/** A key is this many characters or fewer; anything longer is no key of ours and is not even hashed. */
const MOST_CHARACTERS = 200;
const PREFIX = 'kairan_';

export const NAME_WORDS =
	'Give the key a name of 1 to 60 characters, without “@”, and without invisible or joining characters (so emoji built with them are not allowed).';
const TOO_MANY = `You have ${MAX_ACTIVE_KEYS} keys already. Withdraw one first.`;
const NAME_TAKEN = 'You have a key with that name already. Pick another.';
const GONE = 'Sign in again to make a key.';
const NO_TEAM = 'Assistant keys are for people in a team.';

export type Problem = { ok: false; problem: string };
const problem = (words: string): Problem => ({ ok: false, problem: words });

/** What is kept of a key: the hash of it. The key itself is never stored, logged or kept in memory. */
export const fingerprintOf = (token: string) => createHash('sha256').update(token).digest('hex');
const sha256 = fingerprintOf;

export type KeyShown = {
	id: string;
	name: string;
	createdAt: Date;
	lastUsedAt: Date | null;
};

/** Control, format and every default-ignorable character (shown as nothing), and the line separators. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u;

/** A name as stored: trimmed, 1 to 60 characters, no "@" (names show to every reader), no line breaks. */
export function checkName(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const name = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
	if (name === '' || [...name].length > 60) return null;
	// After NFKC a fullwidth “＠” is an @ too. Control, format and bidi characters (Cc, Cf: U+202A to U+202E,
	// U+2066 to U+2069, zero-width ones) could make a name read as another. Characters that show nothing but can
	// carry hidden text (variation selectors, the grapheme joiner, the Hangul fillers, the Mongolian selectors)
	// are refused too: the name reaches other people's assistants (the live helper strips the same set).
	if (name.includes('@') || HIDDEN.test(name)) return null;
	return name;
}

/**
 * Makes a key for the person: at least 256 bits from the system's secure random source. The key is in the
 * answer once, and nowhere else.
 */
export async function createToken(
	db: Db,
	accountId: string,
	input: { name: unknown },
	now: Date
): Promise<{ ok: true; token: string; id: string; name: string } | Problem> {
	const name = checkName(input?.name);
	if (name === null) return problem(NAME_WORDS);
	if (!isId(accountId)) return problem(GONE);
	const token = `${PREFIX}${randomBytes(32).toString('base64url')}`;
	try {
		return await db.transaction(async (tx) => {
			// The account's row, locked: two keys made at once cannot both be the tenth.
			const [live] = await tx
				.select({ id: account.id })
				.from(account)
				.where(and(eq(account.id, accountId), isNull(account.deletedAt)))
				.for('update');
			if (!live) return problem(GONE);
			// Keys are for team members: an account in no team (ADR-0044 rule 5) cannot make one.
			if (!(await memberOf(tx, accountId))) return problem(NO_TEAM);
			const [held] = await tx
				.select({ n: count() })
				.from(agentToken)
				.where(and(eq(agentToken.accountId, accountId), isNull(agentToken.withdrawnAt)));
			if ((held?.n ?? 0) >= MAX_ACTIVE_KEYS) return problem(TOO_MANY);
			const [made] = await tx
				.insert(agentToken)
				.values({ accountId, name, fingerprint: sha256(token), createdAt: now })
				.returning({ id: agentToken.id });
			return { ok: true as const, token, id: made!.id, name };
		});
	} catch (error) {
		if (uniqueViolation(error)) return problem(NAME_TAKEN);
		throw error;
	}
}

/** The person's keys that still work, oldest first: name, when made, when last used. */
export async function listTokens(db: Db, accountId: string): Promise<KeyShown[]> {
	if (!isId(accountId)) return [];
	return db
		.select({
			id: agentToken.id,
			name: agentToken.name,
			createdAt: agentToken.createdAt,
			lastUsedAt: agentToken.lastUsedAt
		})
		.from(agentToken)
		.where(and(eq(agentToken.accountId, accountId), isNull(agentToken.withdrawnAt)))
		.orderBy(asc(agentToken.createdAt), asc(agentToken.id));
}

/** Switches one of the person's own keys off. Another person's key, and one that is gone, are the same answer. */
export async function withdrawToken(
	db: Db,
	accountId: string,
	tokenId: unknown,
	now: Date
): Promise<{ ok: true } | Problem> {
	if (!isId(tokenId) || !isId(accountId)) return problem(NOT_FOUND);
	const done = await db
		.update(agentToken)
		.set({ withdrawnAt: now })
		.where(
			and(
				eq(agentToken.id, tokenId),
				eq(agentToken.accountId, accountId),
				isNull(agentToken.withdrawnAt)
			)
		)
		.returning({ id: agentToken.id });
	return done.length > 0 ? { ok: true } : problem(NOT_FOUND);
}

/** Every key of an account, withdrawn: for a deleted account, inside its own transaction. */
export async function withdrawAll(tx: Db, accountId: string, now: Date): Promise<void> {
	await tx
		.update(agentToken)
		.set({ withdrawnAt: now })
		.where(and(eq(agentToken.accountId, accountId), isNull(agentToken.withdrawnAt)));
}

/**
 * Whether a key still works and its person is still in a team, asked afresh with nothing remembered from before:
 * what a held-open stream asks before each push and with each quiet line (TSK-3EE1CA). A person who has left
 * the team has nothing to be told.
 */
export async function keyStillWorks(db: Db, tokenId: string): Promise<boolean> {
	const [row] = await db
		.select({ accountId: agentToken.accountId })
		.from(agentToken)
		.innerJoin(account, eq(account.id, agentToken.accountId))
		.where(
			and(eq(agentToken.id, tokenId), isNull(agentToken.withdrawnAt), isNull(account.deletedAt))
		);
	return !!row && !!(await memberOf(db, row.accountId));
}

/** The key out of an `Authorization: Bearer …` header, or null for anything else. */
export function bearerOf(header: string | null | undefined): string | null {
	if (typeof header !== 'string') return null;
	const m = /^bearer +([^\s]+)$/i.exec(header.trim());
	const token = m?.[1];
	return token && token.length <= MOST_CHARACTERS ? token : null;
}

export type Refused = {
	ok: false;
	/** 401: no such key, or one that no longer works. 403: a real key whose person is in no team yet. 429: too many. */
	status: 401 | 403 | 429;
	message: string;
	/** Seconds to wait, for a 429. */
	retryAfter?: number;
};

export type Signed = { ok: true; acting: Acting };

const UNKNOWN = 'This key is not valid. It may have been withdrawn.';

const clientKey = (address: string) => `mcp-fail:${sha256(clientNetwork(address))}`;
/** Which count a request goes on: a key's, a person's keys together, or a person's heavy downloads (B1). */
export type CounterPrefix = 'mcp-key' | 'mcp-account' | 'download';
const counterOf = (prefix: CounterPrefix, id: string) => `${prefix}:${sha256(id)}`;

/**
 * Counts one request on the key, in the database, and says how long to wait in milliseconds: 0 allows it.
 * A request refused is not counted again. Fixed 15-minute windows, one atomic statement.
 */
export async function claimRequest(
	db: Db,
	tokenId: string,
	now: Date,
	limit = REQUESTS_PER_WINDOW,
	prefix: CounterPrefix = 'mcp-key'
): Promise<number> {
	const key = counterOf(prefix, tokenId);
	const at = sql`${now.toISOString()}::timestamptz`;
	const expired = sql`${attemptCounter.windowStart} <= ${at} - interval '15 minutes'`;
	const counted = await db
		.insert(attemptCounter)
		.values({ key, count: 1, windowStart: now, lastAt: now })
		.onConflictDoUpdate({
			target: attemptCounter.key,
			set: {
				count: sql`case when ${expired} then 1 else ${attemptCounter.count} + 1 end`,
				windowStart: sql`case when ${expired} then ${at} else ${attemptCounter.windowStart} end`,
				lastAt: now
			},
			setWhere: or(expired, lt(attemptCounter.count, limit))
		})
		.returning({ count: attemptCounter.count });
	if (counted.length > 0) return 0;
	const [row] = await db.select().from(attemptCounter).where(eq(attemptCounter.key, key));
	return row ? Math.max(1000, row.windowStart.getTime() + WINDOW_MS - now.getTime()) : 1000;
}

/** Takes a claimed request back off a count (the other count refused it). */
export async function releaseRequest(db: Db, id: string, prefix: CounterPrefix): Promise<void> {
	await db
		.update(attemptCounter)
		.set({ count: sql`greatest(${attemptCounter.count} - 1, 0)` })
		.where(eq(attemptCounter.key, counterOf(prefix, id)));
}

/**
 * Who the request is, from its header, looked up fresh: the key's row (not withdrawn), its person (not
 * deleted) and their team now. A request that names no working key is counted against its client's network
 * (a try each, as failed sign-ins are), and past that allowance is told to wait. A working key is counted
 * against its own allowance.
 */
export async function authenticate(
	db: Db,
	header: string | null | undefined,
	client: string,
	now: Date
): Promise<Signed | Refused> {
	// Deliberate: a key is looked up by its hash BEFORE the network's failure counter is touched, and only a
	// failed lookup counts. Many people behind one shared address, each with a good key, are never held back by
	// each other; and with 256-bit keys, guessing one is out of the question, so the counter only quiets noise.
	const failed = async (): Promise<Refused> => {
		const wait = await claimTry(db, clientKey(client), FREE_FAILURES_PER_CLIENT, now);
		return wait > 0
			? {
					ok: false,
					status: 429,
					message: 'Too many tries. Please wait and try again.',
					retryAfter: Math.max(1, Math.ceil(wait / 1000))
				}
			: { ok: false, status: 401, message: UNKNOWN };
	};
	const token = bearerOf(header);
	if (token === null) return failed();
	const [row] = await db
		.select({
			id: agentToken.id,
			name: agentToken.name,
			accountId: agentToken.accountId,
			lastUsedAt: agentToken.lastUsedAt
		})
		.from(agentToken)
		.innerJoin(account, eq(account.id, agentToken.accountId))
		.where(
			and(
				eq(agentToken.fingerprint, sha256(token)),
				isNull(agentToken.withdrawnAt),
				isNull(account.deletedAt)
			)
		);
	if (!row) return failed();
	// The person's ceiling first, then the key's. Whichever refuses, the other's count is given back, so a
	// runaway key cannot use up the person's allowance for their other keys, nor the reverse.
	let wait = await claimRequest(db, row.accountId, now, REQUESTS_PER_ACCOUNT, 'mcp-account');
	if (wait === 0) {
		wait = await claimRequest(db, row.id, now);
		if (wait > 0) await releaseRequest(db, row.accountId, 'mcp-account');
	}
	if (wait > 0) {
		return {
			ok: false,
			status: 429,
			message: 'This key has made too many requests. Please wait and try again.',
			retryAfter: Math.ceil(wait / 1000)
		};
	}
	if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= USED_EVERY_MS) {
		await db.update(agentToken).set({ lastUsedAt: now }).where(eq(agentToken.id, row.id));
	}
	const member = await memberOf(db, row.accountId);
	if (!member) {
		return { ok: false, status: 403, message: 'Join or start a team in Kairan first.' };
	}
	return {
		ok: true,
		acting: {
			accountId: row.accountId,
			organizationId: member.organizationId,
			label: member.label,
			tokenId: row.id,
			tokenName: row.name
		}
	};
}
