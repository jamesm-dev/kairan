/**
 * Measures the performance budget in SPECS.
 *
 *   pnpm build && pnpm perf                        a large document, on this computer
 *   pnpm perf https://kairan.example/documents/…   any address, such as the live site
 *
 * With no address it fills a throwaway database with 100 steps, a team of 20 members and 5,000 entries
 * in the record, builds the app with that database allowed, serves it, signs in as the team's owner
 * (every page needs someone signed in), and cleans up afterwards.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium, devices } from '@playwright/test';
import { createBuilder, preview } from 'vite';
import { splitBlocks } from '#lib/documents/markdown/blocks.ts';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { record } from '#lib/server/db/record.ts';
import { document, section } from '#lib/server/db/schema.ts';
import { createInvite, createTeam, joinWithInvite, teamOverview } from '#lib/server/team/index.ts';

const BUDGET = { serverMs: 200, openMs: 2500, scriptKb: 80 };
const REQUESTS = 100;
/** KAIRAN_PERF_DETAIL=1 also lists what the pretend phone fetched, to see what the time went on. */
const DETAIL = process.env.KAIRAN_PERF_DETAIL === '1';
const MEMBERS = 20;
const OWNER = { email: 'owner@perf.test', password: 'perf-password-1' };

const given = process.argv[2];
if (given) report(await measure(new URL(given)));
else {
	const dir = mkdtempSync(join(tmpdir(), 'kairan-perf-'));
	const url = join(dir, 'data');
	try {
		const { id } = await fill(url);
		process.env.DATABASE_URL = url;
		await (await createBuilder({ mode: 'test', logLevel: 'error' })).buildApp();
		const server = await preview({ mode: 'test', logLevel: 'error', preview: { port: 4174 } });
		const page = new URL(`/documents/${id}`, server.resolvedUrls!.local[0]);
		report(await measure(page, await signIn(page)));
		await server.close();
		const holder = globalThis as { __kairanDb?: Promise<{ close: () => Promise<void> }> };
		await (await holder.__kairanDb)?.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** The session cookie of the team's owner, as the sign-in form's answer sets it. */
async function signIn(page: URL): Promise<string> {
	const response = await fetch(new URL('/signin?/password', page), {
		method: 'POST',
		body: new URLSearchParams(OWNER),
		headers: { origin: page.origin },
		redirect: 'manual'
	});
	const cookie = response.headers
		.getSetCookie()
		.map((c) => c.split(';')[0]!)
		.find((c) => c.startsWith('kairan_session='));
	if (!cookie) throw new Error(`Signing in as the owner answered ${response.status}`);
	return cookie;
}

async function measure(url: URL, cookie?: string) {
	const headers = cookie ? { cookie } : undefined;
	// The first answers carry the start-up, which is not what a budget for every page is about.
	for (let i = 0; i < 5; i += 1) await fetch(url, { headers });
	const server: number[] = [];
	const whole: number[] = [];
	let html = '';
	for (let i = 0; i < REQUESTS; i += 1) {
		const started = performance.now();
		const response = await fetch(url, { headers });
		html = await response.text();
		whole.push(performance.now() - started);
		if (!response.ok) throw new Error(`${url.pathname} answered ${response.status}`);
		// A page of someone signed out is a redirect to the sign-in form, which would measure nothing.
		if (cookie && !response.url.endsWith(url.pathname))
			throw new Error(`${url.pathname} led to ${response.url}`);
		server.push(Number(/app;dur=([\d.]+)/.exec(response.headers.get('server-timing') ?? '')?.[1]));
	}

	const scripts = [...html.matchAll(/<link[^>]+rel="modulepreload"[^>]*>/g)].map(
		([tag]) => /href="([^"]+)"/.exec(tag)![1]!
	);
	// The landing page sends no script on purpose. Any other page without one is not Kairan's.
	if (scripts.length === 0 && !html.includes('aria-label="Kairan"'))
		throw new Error('No scripts found: is this a built page of Kairan?');
	let scriptBytes = 0;
	for (const href of scripts) {
		const file = await fetch(new URL(href, url));
		scriptBytes += gzipSync(Buffer.from(await file.arrayBuffer()), { level: 9 }).length;
	}

	return {
		// The document's own numbered lines; the page's other lists (menus, History) are not steps.
		steps: html.match(/<li [^>]*data-line=/g)?.length ?? 0,
		serverMs: p95(server),
		wholeMs: p95(whole),
		openMs: await openOnPhone(url, cookie),
		scriptKb: scriptBytes / 1024
	};
}

/**
 * Time until the text can be read, on a pretend phone with an empty cache: Lighthouse's numbers for
 * a slow 4G connection (150 ms, 1.6 Mbit/s) and a processor four times slower than this one.
 */
async function openOnPhone(url: URL, cookie?: string): Promise<number> {
	const browser = await chromium.launch();
	const times: number[] = [];
	try {
		for (let i = 0; i < 5; i += 1) {
			const context = await browser.newContext(devices['Pixel 7']);
			if (cookie) {
				const [name, value] = cookie.split('=') as [string, string];
				await context.addCookies([{ name, value, url: url.origin }]);
			}
			const page = await context.newPage();
			const session = await context.newCDPSession(page);
			await session.send('Network.enable');
			await session.send('Network.emulateNetworkConditions', {
				offline: false,
				latency: 150,
				downloadThroughput: (1.6 * 1024 * 1024) / 8,
				uploadThroughput: (750 * 1024) / 8
			});
			await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
			const sizes: string[] = [];
			if (DETAIL)
				page.on('response', (r) =>
					sizes.push(
						`${r.status()} ${r.headers()['content-encoding'] ?? '-'} ${r.headers()['content-length'] ?? '?'} ${new URL(r.url()).pathname}`
					)
				);
			await page.goto(url.href, { waitUntil: 'networkidle' });
			if (DETAIL && i === 0) console.log(sizes.join('\n'));
			times.push(
				await page.evaluate(
					() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN
				)
			);
			await context.close();
		}
	} finally {
		await browser.close();
	}
	return Math.max(...times);
}

function report(m: Awaited<ReturnType<typeof measure>>) {
	const line = (name: string, value: number, unit: string, budget: number) =>
		console.log(
			`${value <= budget ? 'ok  ' : 'OVER'} ${name}: ${value.toFixed(1)} ${unit} (budget ${budget})`
		);
	console.log(`\n${m.steps} steps, ${REQUESTS} requests`);
	line('server time, p95', m.serverMs, 'ms', BUDGET.serverMs);
	line('readable on a pretend slow-4G phone, slowest of 5', m.openMs, 'ms', BUDGET.openMs);
	line('JavaScript, gzipped', m.scriptKb, 'KB', BUDGET.scriptKb);
	console.log(`     whole request as this computer sees it, p95: ${m.wholeMs.toFixed(1)} ms`);
	const over =
		!(m.serverMs <= BUDGET.serverMs) ||
		!(m.openMs <= BUDGET.openMs) ||
		!(m.scriptKb <= BUDGET.scriptKb);
	if (over) process.exitCode = 1;
}

/**
 * A team of 20 members, and its document: 100 steps under 10 headings, and 5,000 entries in the record
 * (the size the budget is set for, ROADMAP Phase 1).
 */
async function fill(url: string): Promise<{ id: string; organizationId: string }> {
	const { db, close } = await openLocal(url);
	const now = new Date();
	const made = await createAccount(db, { ...OWNER, confirm: OWNER.password }, now, 'perf-owner');
	if (!made.ok) throw new Error('The owner of the perf team was not made.');
	const team = await createTeam(db, made.account.id, 'Perf team', now);
	if (!team.ok) throw new Error(team.problem);
	const { organizationId } = team.member;
	const editor = (await teamOverview(db, made.account.id, now))?.roles.find(
		(r) => r.name === 'Editor'
	);
	for (let i = 1; i < MEMBERS; i += 1) {
		const email = `member${i}@perf.test`;
		const person = await createAccount(
			db,
			{ email, password: OWNER.password, confirm: OWNER.password },
			now,
			`perf-${i}`
		);
		const invite = await createInvite(db, made.account.id, editor!.id, now);
		if (!person.ok || !invite.ok) throw new Error(`Member ${i} was not made.`);
		const joined = await joinWithInvite(db, person.account.id, invite.token, now);
		if (!joined.ok) throw new Error(joined.problem);
	}
	const id = randomUUID();
	// Real Markdown, cut into sections the way the editor cuts it, so the page draws 100 numbered
	// steps, each with its line link, and not one long paragraph.
	const source = Array.from({ length: 10 }, (_, h) =>
		[
			`## Delivery ${h + 1}\n\n`,
			...Array.from(
				{ length: 10 },
				(_, s) =>
					`${s + 1}. Step ${h * 10 + s + 1}: check the delivery note against the order and sign for what arrived\n`
			),
			'\n'
		].join('')
	).join('');
	const steps = splitBlocks(source).map((b, position) => ({
		id: randomUUID(),
		documentId: id,
		position,
		kind: b.kind,
		text: b.text
	}));
	if (steps.filter((s) => s.kind === 'step').length !== 100) throw new Error('Not 100 steps.');
	const entries = Array.from({ length: 5000 }, (_, i) => {
		const step = steps[i % steps.length]!;
		return {
			documentId: id,
			organizationId,
			sectionId: step.id,
			type: 'section.edited',
			actorLabel: `Member ${(i % MEMBERS) + 1}`,
			at: now,
			before: step.text,
			after: step.text,
			reason: 'Two deliveries were signed for without being opened.'
		};
	});
	// One transaction: the rest of the history goes in through record() calls nested inside the first,
	// since record() refuses a transaction it did not open.
	await record(db, entries.slice(0, 1000), async (inner) => {
		await inner.insert(document).values({ id, title: 'Goods in', organizationId, createdAt: now });
		await inner.insert(section).values(steps);
		for (let i = 1000; i < entries.length; i += 1000) {
			await record(inner, entries.slice(i, i + 1000), () => Promise.resolve());
		}
	});
	await close();
	return { id, organizationId };
}

function p95(values: number[]): number {
	return [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]!;
}
