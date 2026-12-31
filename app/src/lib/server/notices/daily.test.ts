import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { notice } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { listen } from '#lib/server/live/signals.ts';
import { shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { setRounds } from '#lib/server/rounds/index.ts';
import { dailySweep, latestSummaryTime } from './daily.ts';
import { changeSetting } from './settings.ts';

describe('TSK-FAADCB the daily summary', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeEach(async () => {
		opened = await openLocal('memory://');
	});
	afterEach(() => opened.close());
	const { shop, submit } = shops(db);

	it('is the latest 08:00 UTC that is not in the future', () => {
		expect(latestSummaryTime(new Date('2026-12-11T07:59:00Z')).toISOString()).toBe(
			'2026-12-10T08:00:00.000Z'
		);
		expect(latestSummaryTime(new Date('2026-12-11T08:00:00Z')).toISOString()).toBe(
			'2026-12-11T08:00:00.000Z'
		);
		expect(latestSummaryTime(new Date('2026-12-11T23:59:00Z')).toISOString()).toBe(
			'2026-12-11T08:00:00.000Z'
		);
	});

	it('at the first run from 08:00 UTC, marks what a person moved to daily and tells them once', async () => {
		const s = await shop(['Editor', 'Viewer']);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		const [ben, vi] = s.people as [string, string];
		await changeSetting(db(), vi, 'submitted', { daily: true });
		await submit(s, ben, TEXT.replace('Count the till', 'Count the till twice'), 'Why.', T0);
		const mine = () => db().select().from(notice).where(eq(notice.accountId, vi));
		const waiting = (await mine()).filter((n) => n.kind === 'submitted');
		expect(waiting).toHaveLength(1);
		// Moved to daily: no live signal, and it waits for the summary.
		expect(waiting[0]).toMatchObject({ live: false, summarisedAt: null });
		await db()
			.update(notice)
			.set({ createdAt: new Date('2026-12-10T12:00:00Z') });

		let heard = 0;
		const stop = listen(vi, () => (heard += 1));
		try {
			const before = new Date('2026-12-11T07:59:00Z');
			expect(await dailySweep(db(), before)).toEqual([]);
			const first = new Date('2026-12-11T08:00:00Z');
			expect(await dailySweep(db(), first)).toEqual([vi]);
			await new Promise((r) => setTimeout(r, 10));
			expect(heard).toBe(1);
			expect((await mine()).find((n) => n.kind === 'submitted')?.summarisedAt).toEqual(first);
			// The same day again: nothing left to mark, nobody told.
			expect(await dailySweep(db(), new Date('2026-12-11T08:15:00Z'))).toEqual([]);
			await new Promise((r) => setTimeout(r, 10));
			expect(heard).toBe(1);
		} finally {
			stop();
		}
	});

	it('leaves what came live alone', async () => {
		const s = await shop(['Editor', 'Viewer']);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		await submit(
			s,
			s.people[0]!,
			TEXT.replace('Count the till', 'Count the till twice'),
			'Why.',
			T0
		);
		await db()
			.update(notice)
			.set({ createdAt: new Date('2026-12-10T12:00:00Z') });
		expect(await dailySweep(db(), new Date('2026-12-11T09:00:00Z'))).toEqual([]);
		expect((await db().select().from(notice)).every((n) => n.summarisedAt === null)).toBe(true);
	});
});
