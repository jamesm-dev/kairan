import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { jobRun } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { DAY_3, practiceDeps, world } from '#lib/server/checks/world.fixture.ts';
import { check } from './check.ts';
import { CHECK, mayStartJob, TICK, TICK_FAILED, tick } from './jobs.ts';
import { lastSuccess } from './run.ts';

describe('TSK-B7262A the background jobs', () => {
	let opened: Opened;
	beforeEach(async () => {
		opened = await openLocal('memory://');
	});
	afterEach(() => opened.close());

	const at = (time: string) => () => new Date(time);
	const rows = () => opened.db.select().from(jobRun).orderBy(asc(jobRun.id));

	it('each leave a row that says they ran, and the schedule starts the check once a day', async () => {
		const { db } = opened;
		let started = 0;
		const startCheck = (time: string) => async () => {
			started += 1;
			await check(db, at(time));
		};
		for (const time of ['2026-12-15T09:00:00Z', '2026-12-15T09:15:00Z', '2026-12-16T09:00:00Z']) {
			await tick(db, startCheck(time), at(time));
		}
		expect(started).toBe(2);
		expect((await rows()).map((r) => [r.job, r.finishedAt?.toISOString(), r.error])).toEqual([
			[TICK, '2026-12-15T09:00:00.000Z', null],
			[CHECK, '2026-12-15T09:00:00.000Z', null],
			[TICK, '2026-12-15T09:15:00.000Z', null],
			[TICK, '2026-12-16T09:00:00.000Z', null],
			[CHECK, '2026-12-16T09:00:00.000Z', null]
		]);
	});

	it('show a failure as a failure, and it does not count as having run', async () => {
		const { db } = opened;
		const broken = () => Promise.reject(new Error('no answer'));
		await expect(tick(db, broken)).rejects.toThrow('no answer');
		const [row] = await rows();
		// A fixed code: the error's own words can repeat what a query was sent.
		expect(row?.error).toBe(TICK_FAILED);
		expect(row?.finishedAt).toBeInstanceOf(Date);
		expect(await lastSuccess(db, TICK)).toBeNull();
	});

	it('start the check only for a caller who knows the secret', () => {
		expect(
			mayStartJob(
				'Bearer a test secret that is long enough to lock with',
				'a test secret that is long enough to lock with'
			)
		).toBe(true);
		// A line break saved with the setting does not lock the tick out: it sends the trimmed value.
		expect(
			mayStartJob(
				'Bearer a test secret that is long enough to lock with',
				'a test secret that is long enough to lock with\n'
			)
		).toBe(true);
		for (const [header, secret] of [
			['Bearer wrong', 'a test secret that is long enough to lock with'],
			[
				'a test secret that is long enough to lock with',
				'a test secret that is long enough to lock with'
			],
			[null, 'a test secret that is long enough to lock with'],
			['Bearer ', ''],
			// Right, but too short to be safe from guessing.
			['Bearer short', 'short'],
			// Spaces do not make a short secret long.
			['Bearer short', `  short${' '.repeat(40)}`],
			['Bearer undefined', undefined]
		] as const) {
			expect(mayStartJob(header, secret)).toBe(false);
		}
	});
});

describe('TSK-F61FD0 the schedule and the background job run the clash check', () => {
	it('starts the worker whenever the waiting line has something due, and not when it is off', async () => {
		const w = await world();
		try {
			const { db } = w;
			let started = 0;
			const start = () => {
				started += 1;
				return Promise.resolve();
			};
			// The daily start is already done, so only entries that wait can start it.
			await check(db, () => w.at(0));
			await tick(db, start, () => w.at(0.5));
			expect(started).toBe(0);
			await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
			await tick(db, start, () => w.at(1));
			expect(started).toBe(1);
			await tick(db, start, () => w.at(1), { off: true });
			expect(started).toBe(1);
			// Drained: nothing waits, so it is not started again.
			await check(db, () => w.at(1), practiceDeps());
			await tick(db, start, () => w.at(2));
			expect(started).toBe(1);
		} finally {
			await w.opened.close();
		}
	});

	it('drains the line, leaves its row, and takes nothing with the checker off', async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
			await check(w.db, () => w.at(1), { ...practiceDeps(), setting: 'off' });
			expect((await w.entries())[0]).toMatchObject({ status: 'waiting' });
			await check(w.db, () => w.at(1), practiceDeps());
			expect((await w.entries())[0]).toMatchObject({ status: 'done', changes: null });
			const runs = await w.db.select().from(jobRun);
			expect(runs.filter((r) => r.job === CHECK).every((r) => r.error === null)).toBe(true);
		} finally {
			await w.opened.close();
		}
	});
});
