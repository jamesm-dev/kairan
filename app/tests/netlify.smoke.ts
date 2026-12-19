/**
 * Calls the built Netlify function the way Netlify does, with a database that does not answer:
 *
 *   pnpm build && pnpm test:netlify
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';

const FOLDER = '.netlify/v1/functions';
type Handler = (request: Request, context: { ip: string }) => Promise<Response>;
let handler: Handler;
let call: (path: string) => Promise<Response>;

before(async () => {
	assert.ok(existsSync(FOLDER), 'No Netlify build found: run `pnpm build` first.');
	process.env.DATABASE_URL = 'postgres://kairan:hunter2@127.0.0.1:1/postgres';
	const [file] = readdirSync(FOLDER).filter((name) => name.endsWith('.mjs'));
	const built = new URL(`../${FOLDER}/${file}`, import.meta.url);
	({ default: handler } = (await import(built.href)) as { default: Handler });
	call = (path) =>
		handler(new Request(`https://kairan.example${path}`, { headers: { accept: 'text/html' } }), {
			ip: '203.0.113.7'
		});
});

void describe('the built site', () => {
	void it('keeps the landing page up when the database is away', async () => {
		const landing = await call('/');
		assert.equal(landing.status, 200);
		assert.match(await landing.text(), /A record of why/);
	});

	void it('answers with plain words and its security headers when the database is away', async () => {
		const page = await call('/example');
		const html = await page.text();
		assert.equal(page.status, 500);
		assert.match(html, /Something went wrong/);
		assert.doesNotMatch(html, /hunter2|ECONNREFUSED|127\.0\.0\.1/);
		assert.equal(page.headers.get('x-frame-options'), 'DENY');
		assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/);
		// The normal build has no live address, so the page may connect to the site itself and nowhere else. A build
		// made with LIVE_WSS_URL set (and this run given the same) adds exactly that one address.
		const connect = /(?:^|; )connect-src ([^;]*)/.exec(
			page.headers.get('content-security-policy') ?? ''
		);
		const live = process.env.LIVE_WSS_URL?.trim();
		assert.equal(connect?.[1], live ? `'self' ${live}` : "'self'");

		const health = await call('/health');
		assert.equal(health.status, 503);
		assert.deepEqual(await health.json(), { ok: false });
	});

	void it('does not publish the /management dashboard, its writes, or the code behind them', async () => {
		for (const path of ['/management', '/management/api/state']) {
			assert.equal((await call(path)).status, 404, path);
		}
		const write = await handler(
			new Request('https://kairan.example/management/api/status', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: '{}'
			}),
			{ ip: '203.0.113.7' }
		);
		assert.equal(write.status, 404);
		const files = readdirSync('.netlify/v1', { recursive: true, encoding: 'utf8' })
			.filter((name) => /\.m?js$/.test(name))
			.map((name) => readFileSync(join('.netlify/v1', name), 'utf8'));
		for (const text of files)
			assert.doesNotMatch(text, /node:sqlite|DatabaseSync|task_meta|phase_advance/);
	});

	void it('does not publish the laptop outbox page or its "run the email job" button', async () => {
		assert.equal((await call('/dev/outbox')).status, 404);
		// The page's data answers 200, as every page's does, with the page itself a 404 and no emails in it.
		const data = (await (await call('/dev/outbox/__data.json')).json()) as {
			nodes: ({ type: string; error?: { status: number } } | null)[];
		};
		const page = data.nodes.at(-1);
		assert.equal(page?.type, 'error');
		assert.equal(page?.error?.status, 404);
		const run = await handler(
			new Request('https://kairan.example/dev/outbox?/run', {
				method: 'POST',
				headers: {
					'content-type': 'application/x-www-form-urlencoded',
					origin: 'https://kairan.example'
				},
				body: 'minutes=16'
			}),
			{ ip: '203.0.113.7' }
		);
		assert.equal(run.status, 404);
	});

	void it('serves the sign-in page with the database away, and ships no demo account', async () => {
		const page = await call('/signin');
		assert.equal(page.status, 200);
		assert.match(await page.text(), /Continue/);
		const files = readdirSync('.netlify/v1', { recursive: true, encoding: 'utf8' })
			.filter((name) => /\.m?js$/.test(name))
			.map((name) => readFileSync(join('.netlify/v1', name), 'utf8'));
		for (const text of files) assert.doesNotMatch(text, /demo-password|@kairan\.test/);
	});

	void it('keeps a session cookie when the database is away, and still signs out', async () => {
		const cookie = { cookie: 'kairan_session=x', accept: 'text/html' };
		const page = await handler(new Request('https://kairan.example/signin', { headers: cookie }), {
			ip: '203.0.113.7'
		});
		assert.equal(page.status, 200);
		assert.doesNotMatch(page.headers.get('set-cookie') ?? '', /kairan_session/);

		const out = await handler(
			new Request('https://kairan.example/signout', {
				method: 'POST',
				headers: { ...cookie, origin: 'https://kairan.example' }
			}),
			{ ip: '203.0.113.7' }
		);
		assert.equal(out.status, 303);
		assert.match(out.headers.get('location') ?? '', /^\.?\/$/);
		assert.match(out.headers.get('set-cookie') ?? '', /kairan_session=;|Max-Age=0|1970/i);
		// Over https the built site marks its cookie Secure: never sent over plain http.
		assert.match(out.headers.get('set-cookie') ?? '', /;\s*Secure/i);
	});

	void it('holds no local database it could fall back to', () => {
		const files = readdirSync('.netlify/v1', { recursive: true, encoding: 'utf8' })
			.filter((name) => /\.m?js$/.test(name))
			.map((name) => readFileSync(join('.netlify/v1', name), 'utf8'));
		assert.ok(files.length > 0);
		for (const text of files) assert.doesNotMatch(text, /electric-sql\/pglite/);
	});
});
