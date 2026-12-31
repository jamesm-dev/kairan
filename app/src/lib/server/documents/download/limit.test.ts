import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { at, shops, T0 } from '#lib/server/rounds/shop.fixture.ts';
import {
	claimDownload,
	HEAVY_DOWNLOADS_PER_WINDOW,
	isHeavyFormat,
	tooManyDownloads
} from './limit.ts';

const seen = vi.hoisted(() => ({ db: null as Db | null, catchUps: 0 }));
vi.mock('#lib/server/db/index.ts', () => ({ getDb: () => Promise.resolve(seen.db) }));
vi.mock('#lib/server/rounds/index.ts', () => ({
	catchUp: () => Promise.resolve(void (seen.catchUps += 1)),
	catchUpTeam: () => Promise.resolve(void (seen.catchUps += 1))
}));

describe('TSK-78C2C6 B1 heavy downloads are counted per person', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		seen.db = opened.db;
	});
	afterAll(() => opened.close());
	const { person } = shops(db);

	it('allows 30 in a window, refuses the 31st with the wait, and allows again in a new window', async () => {
		const who = await person();
		for (let i = 0; i < HEAVY_DOWNLOADS_PER_WINDOW; i++)
			expect(await claimDownload(db(), who, T0)).toBe(0);
		const wait = await claimDownload(db(), who, T0);
		expect(wait).toBeGreaterThan(0);
		expect(wait).toBeLessThanOrEqual(15 * 60 * 1000);
		expect(await claimDownload(db(), who, at(15 * 60))).toBe(0);
	});

	it('keeps one person’s count away from another’s', async () => {
		const [a, b] = [await person(), await person()];
		for (let i = 0; i < HEAVY_DOWNLOADS_PER_WINDOW + 1; i++) await claimDownload(db(), a, T0);
		expect(await claimDownload(db(), a, T0)).toBeGreaterThan(0);
		expect(await claimDownload(db(), b, T0)).toBe(0);
	});

	it('knows PDF and Word as heavy, and Markdown, HTML and nonsense as not', () => {
		expect(['pdf', 'docx'].map(isHeavyFormat)).toEqual([true, true]);
		expect(['md', 'html', 'zip', '', null].map(isHeavyFormat)).toEqual([
			false,
			false,
			false,
			false,
			false
		]);
	});

	it('answers 429 with a Retry-After in whole seconds and a plain sentence', async () => {
		const res = tooManyDownloads(61_500);
		expect(res.status).toBe(429);
		expect(res.headers.get('retry-after')).toBe('62');
		expect(await res.text()).toMatch(/wait/i);
		expect(tooManyDownloads(10).headers.get('retry-after')).toBe('1');
	});

	it('the routes count before reading anything: the 31st is refused before the round catch-up or any file', async () => {
		const { GET: vault } = await import('../../../../routes/(app)/documents/vault/+server.ts');
		const { GET: one } =
			await import('../../../../routes/(app)/documents/[id]/download/+server.ts');
		const who = await person();
		const ask = (get: unknown, url: string, id = 'x') =>
			(get as (e: unknown) => Promise<Response>)({
				locals: { account: { id: who } },
				params: { id },
				url: new URL(url)
			});
		seen.catchUps = 0;
		// 15 zips and 15 PDFs share the one count; a Markdown download is not counted at all.
		for (let i = 0; i < 15; i++) {
			await ask(vault, 'https://k.test/documents/vault').catch(() => null);
			await ask(one, 'https://k.test/d?format=pdf').catch(() => null);
		}
		for (let i = 0; i < 5; i++) await ask(one, 'https://k.test/d?format=md').catch(() => null);
		expect(seen.catchUps).toBe(35);
		const zip = await ask(vault, 'https://k.test/documents/vault');
		expect(zip.status).toBe(429);
		expect(zip.headers.get('retry-after')).toMatch(/^\d+$/);
		const docx = await ask(one, 'https://k.test/d?format=docx');
		expect(docx.status).toBe(429);
		expect(seen.catchUps).toBe(35);
		// Markdown is still free for this person.
		await ask(one, 'https://k.test/d?format=md').catch(() => null);
		expect(seen.catchUps).toBe(36);
	});
});
