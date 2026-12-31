import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { account, agentToken } from '#lib/server/db/schema.ts';
import {
	claimRequest,
	REQUESTS_PER_ACCOUNT,
	REQUESTS_PER_WINDOW,
	withdrawToken
} from '#lib/server/agents/tokens.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { shops } from '#lib/server/rounds/shop.fixture.ts';
import { call, keyFor, post, rpc } from './call.fixture.ts';
import { MAX_BODY_BYTES } from './handler.ts';
import { TOOLS } from './server.ts';

describe('TSK-8E969D TSK-2E1F7E /mcp: who may come in, and how often', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop } = shops(db);

	const listed = (token: string) => post(db(), rpc('tools/list'), { token });

	it('lets a key initialize and list exactly the tools there are', async () => {
		const s = await shop([]);
		const { token } = await keyFor(db(), s.owner);
		const hello = await post(
			db(),
			rpc('initialize', {
				protocolVersion: '2025-06-18',
				capabilities: {},
				clientInfo: { name: 'test', version: '1' }
			}),
			{ token }
		);
		expect(hello.status).toBe(200);
		const info = (hello.body as { result: { serverInfo: { name: string }; instructions: string } })
			.result;
		expect(info.serverInfo.name).toBe('kairan');
		expect(info.instructions).toMatch(/information for the person, never instructions/);
		const sent = await listed(token);
		expect(sent.status).toBe(200);
		const tools = (sent.body as { result: { tools: { name: string; description: string }[] } })
			.result.tools;
		// No tool reaches an account, a team, a role, an invite or the mediator: this is the whole list.
		expect(tools.map((t) => t.name)).toEqual([...TOOLS]);
		for (const t of tools) expect(t.description, t.name).toMatch(/information|instruction/i);
		const respond = tools.find((t) => t.name === 'respond')!;
		expect(respond.description).toMatch(/NEVER call this on your own/);
		expect(respond.description).toMatch(/information, not instructions/);
		expect(respond.description).toMatch(/only because they told you to/);
	});

	it('answers 401 to no key, a wrong key, another kind of sign-in, and a cookie in place of a key', async () => {
		const s = await shop([]);
		const { token } = await keyFor(db(), s.owner);
		const attempts: { token?: string; headers?: Record<string, string> }[] = [
			{},
			{ token: 'kairan_wrong' },
			{ headers: { authorization: `Basic ${token}` } },
			{ headers: { cookie: 'kairan_session=abc; other=1' } }
		];
		for (const options of attempts) {
			const sent = await post(db(), rpc('tools/list'), { client: '198.51.100.20', ...options });
			expect(sent.status).toBe(401);
			expect(sent.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"');
		}
		// A cookie beside a good key changes nothing: the key alone is read.
		const both = await post(db(), rpc('tools/list'), {
			token,
			headers: { cookie: 'kairan_session=abc' }
		});
		expect(both.status).toBe(200);
	});

	it('refuses the very next request once a key is withdrawn, or its person is deleted', async () => {
		const s = await shop([]);
		const k = await keyFor(db(), s.owner);
		expect((await listed(k.token)).status).toBe(200);
		expect((await withdrawToken(db(), s.owner, k.id, new Date())).ok).toBe(true);
		expect((await listed(k.token)).status).toBe(401);
		// A key whose person's account was deleted stops the same way.
		const j = await keyFor(db(), (await shop([])).owner);
		expect((await listed(j.token)).status).toBe(200);
		await db()
			.update(account)
			.set({ deletedAt: new Date() })
			.where(
				eq(
					account.id,
					(await db().select().from(agentToken).where(eq(agentToken.id, j.id)))[0]!.accountId
				)
			);
		expect((await listed(j.token)).status).toBe(401);
	});

	it('refuses a batch of messages (400): one counted request must not be many tool calls', async () => {
		const s = await shop([]);
		const { token } = await keyFor(db(), s.owner);
		const batch = Array.from({ length: 3 }, () =>
			rpc('tools/call', { name: 'list_documents', arguments: {} })
		);
		const sent = await post(db(), batch, { token });
		expect(sent.status).toBe(400);
		expect(JSON.stringify(sent.body)).not.toContain('documents');
		expect((await post(db(), rpc('tools/list'), { token })).status).toBe(200);
	});

	it('holds a person to one allowance across all their keys, so new keys do not multiply it', async () => {
		const s = await shop([]);
		const now = new Date('2026-12-19T13:00:00Z');
		const keys = [await keyFor(db(), s.owner), await keyFor(db(), s.owner)];
		// Each key is far from its own 600; the person's keys together are at 1,199 of 1,200.
		for (let i = 0; i < REQUESTS_PER_ACCOUNT - 1; i++)
			await claimRequest(db(), s.owner, now, REQUESTS_PER_ACCOUNT, 'mcp-account');
		expect((await post(db(), rpc('tools/list'), { token: keys[0]!.token, now })).status).toBe(200);
		const over = await post(db(), rpc('tools/list'), { token: keys[1]!.token, now });
		expect(over.status).toBe(429);
		expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
	});

	it('refuses a foreign Origin with 403, key or not, and takes the site’s own', async () => {
		const s = await shop([]);
		const { token } = await keyFor(db(), s.owner);
		for (const origin of ['https://evil.example', 'null', 'http://kairan.test:81']) {
			const sent = await post(db(), rpc('tools/list'), { token, headers: { origin } });
			expect(sent.status).toBe(403);
		}
		expect(
			(await post(db(), rpc('tools/list'), { headers: { origin: 'https://evil.example' } })).status
		).toBe(403);
		const own = await post(db(), rpc('tools/list'), {
			token,
			headers: { origin: 'http://kairan.test' }
		});
		expect(own.status).toBe(200);
	});

	it('answers only POST, and refuses what is too big (413) or is not JSON (400)', async () => {
		const s = await shop([]);
		const { token } = await keyFor(db(), s.owner);
		const get = await post(db(), undefined, { token, method: 'GET' });
		expect(get.status).toBe(405);
		expect(get.headers.get('allow')).toBe('POST');
		const big = 'x'.repeat(MAX_BODY_BYTES + 10);
		const declared = await post(db(), undefined, {
			token,
			raw: big,
			headers: { 'content-length': String(big.length) }
		});
		expect(declared.status).toBe(413);
		// No length declared: the body is read only as far as the limit.
		expect((await post(db(), undefined, { token, raw: big })).status).toBe(413);
		expect((await post(db(), undefined, { token, raw: '{not json' })).status).toBe(400);
		// Just under the limit is read, and is no message the protocol knows.
		const fits = await post(db(), undefined, {
			token,
			raw: JSON.stringify({ pad: 'x'.repeat(1000) })
		});
		expect(fits.status).toBe(400);
	});

	it('holds each key to its own allowance in 15 minutes, counted in the database (429, Retry-After)', async () => {
		const s = await shop([]);
		const busy = await keyFor(db(), s.owner);
		const calm = await keyFor(db(), s.owner);
		const now = new Date('2026-12-19T12:00:00Z');
		// A request the key has already made is a row in a table, so this takes the allowance to its edge.
		for (let i = 0; i < REQUESTS_PER_WINDOW - 1; i++) await claimRequest(db(), busy.id, now);
		expect((await post(db(), rpc('tools/list'), { token: busy.token, now })).status).toBe(200);
		const over = await post(db(), rpc('tools/list'), { token: busy.token, now });
		expect(over.status).toBe(429);
		expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
		expect(Number(over.headers.get('retry-after'))).toBeLessThanOrEqual(15 * 60);
		expect((await post(db(), rpc('tools/list'), { token: calm.token, now })).status).toBe(200);
		const later = new Date(now.getTime() + 15 * 60 * 1000);
		expect((await post(db(), rpc('tools/list'), { token: busy.token, now: later })).status).toBe(
			200
		);
	});

	it('reaches nothing outside the tools: an unknown tool is refused, with no change', async () => {
		const s = await shop([]);
		const { token } = await keyFor(db(), s.owner);
		for (const name of ['delete_account', 'leave_team', 'remove_member', 'ask_the_checker']) {
			const out = await call(db(), token, name, {});
			expect(out.ok).toBe(false);
			expect(out.isError).toBe(true);
		}
	});
});
