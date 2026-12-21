import { createHash } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import { eq, inArray, sql } from 'drizzle-orm';
import { attemptCounter } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

const WINDOW_MS = 15 * 60 * 1000;
/** The limits, in one place. Wrong guesses that cost nothing before each further try has to wait: */
export const FREE_FAILURES_PER_EMAIL = 5;
export const FREE_FAILURES_PER_CLIENT = 50;
/** Requests for access one client may make in a window before each further one waits (ADR-0044 rule 2). */
export const FREE_ASKS_PER_CLIENT = 5;
/**
 * The same on a computer (`pnpm dev`, the browser tests): every visitor there is one address, and the browser
 * tests ask for access for each team they start. The published build always uses FREE_ASKS_PER_CLIENT.
 */
export const FREE_ASKS_ON_A_COMPUTER = 1000;
/** Lookups (lookupEmail, createAccount) one client may make in each 15-minute window. */
export const LOOKUPS_PER_WINDOW = 100;
/**
 * The same on a computer with its in-process database (`pnpm dev`, the browser tests), where every visitor is one
 * address. Only hooks.server.ts raises it, and only there: the published build and every Netlify function keep
 * LOOKUPS_PER_WINDOW.
 */
export const LOOKUPS_ON_A_COMPUTER = 10_000;
let lookupLimit = LOOKUPS_PER_WINDOW;
export function countLookupsAsOnAComputer(): void {
	lookupLimit = LOOKUPS_ON_A_COMPUTER;
}

/** 'ask-client' counts a client's requests for access (ADR-0044), apart from its sign-in failures. */
type CounterKind = 'fail-email' | 'fail-client' | 'lookup-client' | 'ask-client';

/** The eight 16-bit groups of an IPv6 address (`::` expanded, a dotted tail converted). */
function groupsOf(address: string): number[] {
	let text = address;
	const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
	if (dotted) {
		const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
		text =
			text.slice(0, dotted.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}
	const [head = '', tail] = text.split('::');
	const part = (side: string) => (side === '' ? [] : side.split(':').map((g) => parseInt(g, 16)));
	const first = part(head);
	if (tail === undefined) return first;
	const last = part(tail);
	return [...first, ...Array<number>(8 - first.length - last.length).fill(0), ...last];
}

/**
 * What a client is counted as: an IPv4 address as it is, an IPv6 address by its first 64 bits (one
 * home or office holds a whole /64, so rotating inside it must not buy fresh tries), and an
 * IPv4-mapped IPv6 address as the IPv4 address. Anything else is used as given.
 */
export function clientNetwork(address: string): string {
	const text = address.trim().toLowerCase().split('%')[0] ?? '';
	if (isIPv4(text)) return text;
	if (!isIPv6(text)) return text;
	const g = groupsOf(text);
	if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
		return `${(g[6]! >> 8) & 255}.${g[6]! & 255}.${(g[7]! >> 8) & 255}.${g[7]! & 255}`;
	}
	return `${g
		.slice(0, 4)
		.map((x) => x.toString(16))
		.join(':')}::/64`;
}

/** Only ever the hash of an email or an address reaches the table. */
export const counterKey = (kind: CounterKind, value: string) =>
	`${kind}:${createHash('sha256')
		.update(kind === 'fail-email' ? value : clientNetwork(value))
		.digest('hex')}`;

const stamp = (at: Date) => sql`${at.toISOString()}::timestamptz`;

/** "Too many tries. Please wait 20 seconds and try again." (minutes from 120 seconds). */
export function tooManyTries(waitMs: number): string {
	const seconds = Math.max(1, Math.ceil(waitMs / 1000));
	const wait =
		seconds >= 120
			? `${Math.ceil(seconds / 60)} minutes`
			: `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
	return `Too many tries. Please wait ${wait} and try again.`;
}

/** How long a key with this many claimed tries makes the next one wait: free tries, then 1 s, 2 s, 4 s… */
const neededMs = (count: number, free: number) =>
	Math.min(2 ** Math.min(Math.max(count - free, 0), 20) * 1000, WINDOW_MS);

/**
 * Claims one try on a key BEFORE any password work, in one atomic statement, so that a burst of
 * requests cannot all get through while the first is still being checked. Returns 0 when the try is
 * allowed, otherwise how long to wait in milliseconds; a refused try is not counted. The count is
 * tries claimed: a success takes its own back (see `releaseTry`, `clearFailures`).
 */
export async function claimTry(db: Db, key: string, free: number, now: Date): Promise<number> {
	const quiet = sql`${attemptCounter.lastAt} <= ${stamp(now)} - interval '15 minutes'`;
	const wait = sql`least(power(2, least(greatest(${attemptCounter.count} - ${free}::int, 0), 20)), 900) * interval '1 second'`;
	const claimed = await db
		.insert(attemptCounter)
		.values({ key, count: 1, windowStart: now, lastAt: now })
		.onConflictDoUpdate({
			target: attemptCounter.key,
			set: {
				count: sql`case when ${quiet} then 1 else ${attemptCounter.count} + 1 end`,
				windowStart: sql`case when ${quiet} then ${stamp(now)} else ${attemptCounter.windowStart} end`,
				lastAt: now
			},
			setWhere: sql`${quiet} or ${attemptCounter.count} < ${free}::int or ${attemptCounter.lastAt} <= ${stamp(now)} - (${wait})`
		})
		.returning({ count: attemptCounter.count });
	if (claimed.length > 0) return 0;
	const [row] = await db.select().from(attemptCounter).where(eq(attemptCounter.key, key));
	if (!row) return 1000;
	return Math.max(1, neededMs(row.count, free) - (now.getTime() - row.lastAt.getTime()));
}

/**
 * Claims a try on the client, then on the email. One refused means none counted.
 *
 * The client goes first on purpose. A claim moves its key's `last_at` to now, and a release gives back
 * the count but not that time. Claimed second, an email would have its wait renewed by every request
 * from an address that is itself already refused: such an address could keep any account at "wait 1
 * second" for ever, at no cost to itself. Claimed first, a refused address touches nobody's email.
 */
export async function claimFailureTries(
	db: Db,
	emailKey: string,
	clientKey: string,
	now: Date
): Promise<number> {
	const clientWait = await claimTry(db, clientKey, FREE_FAILURES_PER_CLIENT, now);
	if (clientWait > 0) return clientWait;
	const emailWait = await claimTry(db, emailKey, FREE_FAILURES_PER_EMAIL, now);
	if (emailWait > 0) await releaseTry(db, clientKey);
	return emailWait;
}

/** Takes a claimed try back off a key (the person turned out to be right). */
export async function releaseTry(db: Db, key: string): Promise<void> {
	await db
		.update(attemptCounter)
		.set({ count: sql`greatest(${attemptCounter.count} - 1, 0)` })
		.where(eq(attemptCounter.key, key));
}

/** A right password forgets the email's failures and takes its own try back off the client. */
export async function clearFailures(db: Db, emailKey: string, clientKey: string): Promise<void> {
	await db.delete(attemptCounter).where(eq(attemptCounter.key, emailKey));
	await releaseTry(db, clientKey);
}

/**
 * Counts one lookup for this client and says how long to wait, in milliseconds: 0 means it was
 * allowed. A refused lookup is not counted again.
 */
export async function countLookup(db: Db, key: string, now: Date): Promise<number> {
	const expired = sql`${attemptCounter.windowStart} <= ${stamp(now)} - interval '15 minutes'`;
	const counted = await db
		.insert(attemptCounter)
		.values({ key, count: 1, windowStart: now, lastAt: now })
		.onConflictDoUpdate({
			target: attemptCounter.key,
			set: {
				count: sql`case when ${expired} then 1 else ${attemptCounter.count} + 1 end`,
				windowStart: sql`case when ${expired} then ${stamp(now)} else ${attemptCounter.windowStart} end`,
				lastAt: now
			},
			setWhere: sql`${expired} or ${attemptCounter.count} < ${lookupLimit}`
		})
		.returning({ count: attemptCounter.count });
	if (counted.length > 0) return 0;
	const [row] = await db
		.select()
		.from(attemptCounter)
		.where(inArray(attemptCounter.key, [key]));
	return row ? Math.max(1, row.windowStart.getTime() + WINDOW_MS - now.getTime()) : 0;
}
