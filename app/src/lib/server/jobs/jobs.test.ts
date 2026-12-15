import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { jobRun } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { check, CHECK, mayStartJob, TICK, tick } from './jobs.ts';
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
		expect(row?.error).toBe('no answer');
		expect(row?.finishedAt).toBeInstanceOf(Date);
		expect(await lastSuccess(db, TICK)).toBeNull();
	});

	it('start the check only for a caller who knows the secret', () => {
		expect(mayStartJob('Bearer long-random', 'long-random')).toBe(true);
		for (const [header, secret] of [
			['Bearer wrong', 'long-random'],
			['long-random', 'long-random'],
			[null, 'long-random'],
			['Bearer ', ''],
			['Bearer undefined', undefined]
		] as const) {
			expect(mayStartJob(header, secret)).toBe(false);
		}
	});
});
