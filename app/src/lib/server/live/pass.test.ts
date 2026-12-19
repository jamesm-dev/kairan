import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { agentToken } from '#lib/server/db/schema.ts';
import { withdrawToken } from '#lib/server/agents/tokens.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { keyFor } from '#lib/server/mcp/call.fixture.ts';
import { shops } from '#lib/server/rounds/shop.fixture.ts';
import { handlePass, PASS_LASTS_SECONDS, signPass } from './pass.ts';
import { topicFor } from './supabase.ts';

const KEY = 'a test secret that is long enough to lock with';
const WSS = 'wss://abcdefghijklmnopqrst.supabase.co';
const settings = { key: KEY, wss: WSS };

const parts = (jwt: string) => jwt.split('.');
const claimsOf = (jwt: string) =>
	JSON.parse(Buffer.from(parts(jwt)[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;

describe('TSK-E4C688 the pass', () => {
	it('is a five-minute HS256 token for one topic, signed with the key and nobody else’s', () => {
		const now = new Date('2026-12-19T10:00:00Z');
		const topic = topicFor('ana', KEY);
		const { pass, expiresAt } = signPass({ key: KEY, topic, now });
		const [head, body, signature] = parts(pass) as [string, string, string];
		expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({
			alg: 'HS256',
			typ: 'JWT'
		});
		expect(signature).toBe(createHmac('sha256', KEY).update(`${head}.${body}`).digest('base64url'));
		expect(signature).not.toBe(
			createHmac('sha256', KEY + 'x')
				.update(`${head}.${body}`)
				.digest('base64url')
		);
		const claims = claimsOf(pass);
		expect(claims).toEqual({
			role: 'authenticated',
			aud: 'authenticated',
			kairan_topic: topic,
			iat: now.getTime() / 1000,
			exp: now.getTime() / 1000 + 300
		});
		expect(PASS_LASTS_SECONDS).toBe(300);
		expect(expiresAt.getTime() - now.getTime()).toBe(5 * 60_000);
		// Nothing of the person is in it but the hashed channel.
		expect(pass).not.toContain('ana');
	});
});

describe('TSK-E4C688 POST /notices/pass', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop } = shops(db);
	const now = new Date();

	const ask = (
		over: {
			headers?: Record<string, string>;
			session?: string | null;
			settings?: typeof settings | null;
			client?: string;
		} = {}
	) =>
		handlePass(
			new Request('https://kairan.example/notices/pass', {
				method: 'POST',
				headers: over.headers ?? {}
			}),
			{
				settings: over.settings === undefined ? settings : over.settings,
				db: () => Promise.resolve(db()),
				now,
				client: over.client ?? '203.0.113.1',
				sessionAccountId: over.session ?? null
			}
		);

	it('gives a signed-in person their own channel, and says never to keep it', async () => {
		const s = await shop([]);
		const response = await ask({ session: s.owner });
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		const body = (await response.json()) as Record<string, string>;
		expect(Object.keys(body).sort()).toEqual(['expiresAt', 'lastsMs', 'pass', 'topic', 'url']);
		expect(body.lastsMs).toBe(300_000);
		expect(body.url).toBe(WSS);
		expect(body.topic).toBe(topicFor(s.owner, KEY));
		expect(claimsOf(body.pass!).kairan_topic).toBe(body.topic);
		expect(Date.parse(body.expiresAt!)).toBe(Math.floor(now.getTime() / 1000) * 1000 + 300_000);
	});

	it('gives each person only their own: one cannot ask for another’s', async () => {
		const s = await shop([]);
		const other = await shop([]);
		const mine = (await (await ask({ session: s.owner })).json()) as { topic: string };
		const theirs = (await (await ask({ session: other.owner })).json()) as { topic: string };
		expect(mine.topic).not.toBe(theirs.topic);
		// Whatever the request says, the person is the session: a body or query naming another changes nothing.
		const sly = await handlePass(
			new Request(`https://kairan.example/notices/pass?account=${other.owner}`, {
				method: 'POST',
				body: JSON.stringify({ accountId: other.owner }),
				headers: { 'content-type': 'application/json' }
			}),
			{
				settings,
				db: () => Promise.resolve(db()),
				now,
				client: '203.0.113.1',
				sessionAccountId: s.owner
			}
		);
		expect(((await sly.json()) as { topic: string }).topic).toBe(mine.topic);
	});

	it('works with a personal key, for that key’s person, and ignores the session beside it', async () => {
		const s = await shop([]);
		const other = await shop([]);
		const { token } = await keyFor(db(), s.owner);
		const response = await ask({
			headers: { authorization: `Bearer ${token}` },
			session: other.owner
		});
		expect(response.status).toBe(200);
		expect(((await response.json()) as { topic: string }).topic).toBe(topicFor(s.owner, KEY));
	});

	it('refuses a key that is wrong or withdrawn, the very next time', async () => {
		const s = await shop([]);
		const { token, id } = await keyFor(db(), s.owner);
		const wrong = await ask({
			headers: { authorization: 'Bearer kairan_wrong' },
			session: s.owner,
			client: '198.51.100.9'
		});
		expect(wrong.status).toBe(401);
		expect(wrong.headers.get('cache-control')).toBe('no-store');
		expect(await ask({ headers: { authorization: `Bearer ${token}` } })).toHaveProperty(
			'status',
			200
		);
		const [row] = await db().select().from(agentToken).where(eq(agentToken.id, id));
		await withdrawToken(db(), s.owner, row!.id, now);
		const after = await ask({
			headers: { authorization: `Bearer ${token}` },
			client: '198.51.100.9'
		});
		expect(after.status).toBe(401);
		expect(await after.text()).not.toContain('pass');
	});

	it('is 404 when the live service is not set up, even for a signed-in person', async () => {
		const s = await shop([]);
		const response = await ask({ session: s.owner, settings: null });
		expect(response.status).toBe(404);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.text()).toBe('');
	});

	it('is 401 signed out, and 403 for a page of another site', async () => {
		const s = await shop([]);
		expect((await ask()).status).toBe(401);
		const foreign = await ask({ session: s.owner, headers: { origin: 'https://evil.example' } });
		expect(foreign.status).toBe(403);
		const own = await ask({ session: s.owner, headers: { origin: 'https://kairan.example' } });
		expect(own.status).toBe(200);
	});
});
