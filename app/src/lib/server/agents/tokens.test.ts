import { eq, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import * as schema from '#lib/server/db/schema.ts';
import { agentToken, attemptCounter, account } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createTeam } from '#lib/server/team/index.ts';
import { at, shops, T0 } from '#lib/server/rounds/shop.fixture.ts';
import {
	authenticate,
	bearerOf,
	checkName,
	claimRequest,
	createToken,
	fingerprintOf,
	listTokens,
	MAX_ACTIVE_KEYS,
	withdrawToken
} from './tokens.ts';

describe('TSK-8E969D personal keys', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { person: bare } = shops(db);
	/** Keys are for people in a team (ADR-0044): each person here has one of their own. */
	const person = async () => {
		const id = await bare();
		const team = await createTeam(db(), id, 'Keys', T0);
		if (!team.ok) throw new Error(team.problem);
		return id;
	};

	const made = async (who: string, name: string, now = T0) => {
		const k = await createToken(db(), who, { name }, now);
		if (!k.ok) throw new Error(k.problem);
		return k;
	};

	it('makes a key of at least 256 random bits, shown once, and keeps only its SHA-256', async () => {
		const who = await person();
		const a = await made(who, 'First');
		const b = await made(who, 'Second');
		expect(a.token).not.toBe(b.token);
		const bits = Buffer.from(a.token.replace(/^kairan_/, ''), 'base64url').length * 8;
		expect(bits).toBeGreaterThanOrEqual(256);
		const [row] = await db().select().from(agentToken).where(eq(agentToken.id, a.id));
		expect(row!.fingerprint).toBe(fingerprintOf(a.token));
		expect(row!.fingerprint).toMatch(/^[0-9a-f]{64}$/);
		// Nowhere in the database, in any table, is the key itself.
		const tables = Object.values(schema).filter((t) => is(t, PgTable));
		expect(tables.length).toBeGreaterThan(20);
		for (const table of tables) {
			const rows = await db().select().from(table);
			const text = JSON.stringify(rows, (_k, v: unknown) =>
				typeof v === 'bigint' ? String(v) : v
			);
			expect(text, getTableName(table as PgTable)).not.toContain(a.token);
		}
	});

	it('names a key 1 to 60 characters, without @, once among the person’s working keys', async () => {
		const who = await person();
		for (const bad of ['', '   ', 'x'.repeat(61), 'ana@example.com', 'bell\u0007', 7, null]) {
			expect((await createToken(db(), who, { name: bad }, T0)).ok).toBe(false);
		}
		expect(checkName('  My   helper ')).toBe('My helper');
		// Fullwidth “＠”, bidi and zero-width characters are refused too, after normalising.
		for (const bad of [
			'ana＠example',
			'ev\u202eil',
			'a\u2066b\u2069',
			'zero\u200bwidth',
			// Characters that carry hidden text: variation selectors, the Hangul filler, a Mongolian selector.
			'heart\u2764\uFE0F',
			'a\u{E0100}b',
			'a\u3164b',
			'a\u180Bb'
		])
			expect(checkName(bad), bad).toBeNull();
		expect(checkName('Ｃｌａｕｄｅ')).toBe('Claude');
		await made(who, 'Laptop');
		const again = await createToken(db(), who, { name: 'LAPTOP' }, T0);
		expect(again).toMatchObject({ ok: false });
		// Another person may use the name; so may this one once it is withdrawn.
		await made(await person(), 'Laptop');
		const [mine] = await listTokens(db(), who);
		expect((await withdrawToken(db(), who, mine!.id, at(1))).ok).toBe(true);
		await made(who, 'Laptop');
	});

	it('allows ten working keys and no more', async () => {
		const who = await person();
		for (let i = 0; i < MAX_ACTIVE_KEYS; i++) await made(who, `Key ${i}`);
		const eleventh = await createToken(db(), who, { name: 'One too many' }, T0);
		expect(eleventh.ok).toBe(false);
		const [first] = await listTokens(db(), who);
		await withdrawToken(db(), who, first!.id, T0);
		expect((await createToken(db(), who, { name: 'One too many' }, T0)).ok).toBe(true);
	});

	it('lists name, made and last used; withdraws only one’s own', async () => {
		const ana = await person();
		const ben = await person();
		const k = await made(ana, 'Ana’s helper');
		expect(await listTokens(db(), ana)).toEqual([
			{ id: k.id, name: 'Ana’s helper', createdAt: T0, lastUsedAt: null }
		]);
		expect((await withdrawToken(db(), ben, k.id, T0)).ok).toBe(false);
		expect(await listTokens(db(), ana)).toHaveLength(1);
		expect((await withdrawToken(db(), ana, 'nope', T0)).ok).toBe(false);
		expect((await withdrawToken(db(), ana, k.id, T0)).ok).toBe(true);
		expect((await withdrawToken(db(), ana, k.id, T0)).ok).toBe(false);
		expect(await listTokens(db(), ana)).toEqual([]);
	});

	it('reads only a Bearer key', () => {
		expect(bearerOf('Bearer abc')).toBe('abc');
		expect(bearerOf('bearer abc')).toBe('abc');
		for (const bad of [
			null,
			undefined,
			'',
			'Basic abc',
			'Bearer',
			'Bearer a b',
			`Bearer ${'x'.repeat(300)}`
		])
			expect(bearerOf(bad)).toBeNull();
	});
});

describe('TSK-8E969D, TSK-2E1F7E a request is judged by the database every time', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, person } = shops(db);

	it('knows the person, their team and label, and writes "last used" at most once a minute', async () => {
		const s = await shop([]);
		const k = await createToken(db(), s.owner, { name: 'Mine' }, T0);
		if (!k.ok) throw new Error(k.problem);
		const got = await authenticate(db(), `Bearer ${k.token}`, '198.51.100.1', at(1));
		expect(got).toMatchObject({
			ok: true,
			acting: { accountId: s.owner, organizationId: s.orgId, tokenId: k.id, tokenName: 'Mine' }
		});
		const used = async () =>
			(await db().select().from(agentToken).where(eq(agentToken.id, k.id)))[0]!.lastUsedAt;
		expect(await used()).toEqual(at(1));
		await authenticate(db(), `Bearer ${k.token}`, '198.51.100.1', new Date(at(1).getTime() + 5000));
		expect(await used()).toEqual(at(1));
		const later = new Date(at(1).getTime() + 61_000);
		await authenticate(db(), `Bearer ${k.token}`, '198.51.100.1', later);
		expect(await used()).toEqual(later);
	});

	it('refuses an unknown key, no header, and a withdrawn key on the very next request', async () => {
		const s = await shop([]);
		const k = await createToken(db(), s.owner, { name: 'Mine' }, T0);
		if (!k.ok) throw new Error(k.problem);
		expect((await authenticate(db(), `Bearer ${k.token}`, '198.51.100.2', T0)).ok).toBe(true);
		expect(await authenticate(db(), null, '198.51.100.2', T0)).toMatchObject({ status: 401 });
		expect(await authenticate(db(), 'Bearer nonsense', '198.51.100.2', T0)).toMatchObject({
			status: 401
		});
		await withdrawToken(db(), s.owner, k.id, T0);
		expect(await authenticate(db(), `Bearer ${k.token}`, '198.51.100.2', T0)).toMatchObject({
			ok: false,
			status: 401
		});
	});

	it('refuses the key of an account that was deleted, ', async () => {
		const solo = await person();
		await createTeam(db(), solo, 'Solo', T0);
		const k = await createToken(db(), solo, { name: 'Mine' }, T0);
		if (!k.ok) throw new Error(k.problem);
		expect((await authenticate(db(), `Bearer ${k.token}`, '198.51.100.3', T0)).ok).toBe(true);
		// Only the account's row: the key's own is still there, and still refused.
		await db().update(account).set({ deletedAt: T0 }).where(eq(account.id, solo));
		expect(await authenticate(db(), `Bearer ${k.token}`, '198.51.100.3', T0)).toMatchObject({
			status: 401
		});
	});

	it('says a key whose person is in no team yet is not allowed here (403)', async () => {
		// Made while in a team, and the team is gone from under it: nothing lets such a key through.
		const lone = await person();
		const token = 'kairan_' + 'x'.repeat(43);
		await db()
			.insert(agentToken)
			.values({ accountId: lone, name: 'Mine', fingerprint: fingerprintOf(token), createdAt: T0 });
		const k = { token };
		expect(await createToken(db(), lone, { name: 'Other' }, T0)).toMatchObject({ ok: false });
		expect(await authenticate(db(), `Bearer ${k.token}`, '198.51.100.5', T0)).toMatchObject({
			ok: false,
			status: 403
		});
	});

	it('counts requests for each key in the database, and tells a key past its allowance to wait', async () => {
		const s = await shop([]);
		const k = await createToken(db(), s.owner, { name: 'Busy' }, T0);
		const other = await createToken(db(), s.owner, { name: 'Calm' }, T0);
		if (!k.ok || !other.ok) throw new Error('no key');
		for (let i = 0; i < 5; i++) expect(await claimRequest(db(), k.id, T0, 5)).toBe(0);
		const wait = await claimRequest(db(), k.id, T0, 5);
		expect(wait).toBeGreaterThan(0);
		expect(wait).toBeLessThanOrEqual(15 * 60 * 1000);
		// The count is in a table: it is not forgotten with a process, and it is the key's own.
		const rows = await db().select().from(attemptCounter);
		expect(rows.some((r) => r.key.startsWith('mcp-key:') && r.count === 5)).toBe(true);
		expect(await claimRequest(db(), other.id, T0, 5)).toBe(0);
		// A new window starts after 15 minutes.
		expect(await claimRequest(db(), k.id, new Date(T0.getTime() + 15 * 60 * 1000), 5)).toBe(0);
	});

	it('a key over its own limit does not use up the person’s allowance for their other keys', async () => {
		const s = await shop([]);
		const busy = await createToken(db(), s.owner, { name: 'Runaway' }, T0);
		if (!busy.ok) throw new Error(busy.problem);
		for (let i = 0; i < 600; i++) await claimRequest(db(), busy.id, T0);
		const account = async () =>
			(await db().select().from(attemptCounter)).find(
				(r) => r.key === `mcp-account:${fingerprintOf(s.owner)}`
			)?.count ?? 0;
		const before = await account();
		for (let i = 0; i < 5; i++)
			expect(await authenticate(db(), `Bearer ${busy.token}`, '198.51.100.9', T0)).toMatchObject({
				ok: false,
				status: 429
			});
		expect(await account()).toBe(before);
		// And another key of theirs still goes through, with the whole of what is left.
		const calm = await createToken(db(), s.owner, { name: 'Calm' }, T0);
		if (!calm.ok) throw new Error(calm.problem);
		expect((await authenticate(db(), `Bearer ${calm.token}`, '198.51.100.9', T0)).ok).toBe(true);
		expect(await account()).toBe(before + 1);
	});

	it('counts keys that do not work against the caller’s network, and slows it down past 50', async () => {
		const client = '2001:db8:1:2:aaaa::1';
		let status = 0;
		for (let i = 0; i < 50; i++)
			status = ((await authenticate(db(), 'Bearer wrong', client, T0)) as { status: number })
				.status;
		expect(status).toBe(401);
		const slowed = await authenticate(db(), 'Bearer wrong', client, T0);
		expect(slowed).toMatchObject({ ok: false, status: 429 });
		expect((slowed as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
		// Counted by network: another address in the same /64 is held back too, a different one is not.
		expect(await authenticate(db(), 'Bearer wrong', '2001:db8:1:2:bbbb::9', T0)).toMatchObject({
			status: 429
		});
		expect(await authenticate(db(), 'Bearer wrong', '192.0.2.200', T0)).toMatchObject({
			status: 401
		});
	});
});
