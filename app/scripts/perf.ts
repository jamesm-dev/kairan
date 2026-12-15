/**
 * Measures the performance budget in SPECS.
 *
 *   pnpm build && pnpm perf                        a large document, on this computer
 *   pnpm perf https://kairan.example/documents/…   any address, such as the live site
 *
 * With no address it fills a throwaway database with 100 steps and 5,000 entries in the record,
 * builds the app with that database allowed, serves it, and cleans up afterwards.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium, devices } from '@playwright/test';
import { createBuilder, preview } from 'vite';
import { openLocal } from '#lib/server/db/local.ts';
import { record } from '#lib/server/db/record.ts';
import { document, section } from '#lib/server/db/schema.ts';

const BUDGET = { serverMs: 200, openMs: 2500, scriptKb: 80 };
const REQUESTS = 100;

const given = process.argv[2];
if (given) report(await measure(new URL(given)));
else {
	const dir = mkdtempSync(join(tmpdir(), 'kairan-perf-'));
	const url = join(dir, 'data');
	try {
		const id = await fill(url);
		process.env.DATABASE_URL = url;
		await (await createBuilder({ mode: 'test', logLevel: 'error' })).buildApp();
		const server = await preview({ mode: 'test', logLevel: 'error', preview: { port: 4174 } });
		report(await measure(new URL(`/documents/${id}`, server.resolvedUrls!.local[0])));
		await server.close();
		const holder = globalThis as { __kairanDb?: Promise<{ close: () => Promise<void> }> };
		await (await holder.__kairanDb)?.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

async function measure(url: URL) {
	// The first answers carry the start-up, which is not what a budget for every page is about.
	for (let i = 0; i < 5; i += 1) await fetch(url);
	const server: number[] = [];
	const whole: number[] = [];
	let html = '';
	for (let i = 0; i < REQUESTS; i += 1) {
		const started = performance.now();
		const response = await fetch(url);
		html = await response.text();
		whole.push(performance.now() - started);
		if (!response.ok) throw new Error(`${url.pathname} answered ${response.status}`);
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
		steps: html.match(/<li[ >]/g)?.length ?? 0,
		serverMs: p95(server),
		wholeMs: p95(whole),
		openMs: await openOnPhone(url),
		scriptKb: scriptBytes / 1024
	};
}

/**
 * Time until the text can be read, on a pretend phone with an empty cache: Lighthouse's numbers for
 * a slow 4G connection (150 ms, 1.6 Mbit/s) and a processor four times slower than this one.
 */
async function openOnPhone(url: URL): Promise<number> {
	const browser = await chromium.launch();
	const times: number[] = [];
	try {
		for (let i = 0; i < 5; i += 1) {
			const context = await browser.newContext(devices['Pixel 7']);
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
			await page.goto(url.href, { waitUntil: 'networkidle' });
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

/** 100 steps under 10 headings, and 5,000 entries: the size the budget is set for. */
async function fill(url: string): Promise<string> {
	const { db, close } = await openLocal(url);
	const id = randomUUID();
	const now = new Date();
	const steps = Array.from({ length: 110 }, (_, position) => ({
		id: randomUUID(),
		documentId: id,
		position,
		kind: position % 12 === 0 ? ('heading' as const) : ('step' as const),
		text: `Step ${position}: check the delivery note against the order and sign for what arrived`
	}));
	const entries = Array.from({ length: 5000 }, (_, i) => {
		const step = steps[i % steps.length]!;
		return {
			documentId: id,
			sectionId: step.id,
			type: 'section.edited',
			actorLabel: `Member ${i % 20}`,
			at: now,
			before: step.text,
			after: step.text,
			reason: 'Two deliveries were signed for without being opened.'
		};
	});
	await db.transaction(async (tx) => {
		await record(tx, entries.slice(0, 1000), async (inner) => {
			await inner.insert(document).values({ id, title: 'Goods in', createdAt: now });
			await inner.insert(section).values(steps);
		});
		for (let i = 1000; i < entries.length; i += 1000) {
			await record(tx, entries.slice(i, i + 1000), () => Promise.resolve());
		}
	});
	await close();
	return id;
}

function p95(values: number[]): number {
	return [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]!;
}
