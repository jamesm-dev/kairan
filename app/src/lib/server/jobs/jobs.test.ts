import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { freshnessAsk, jobRun, notice } from '#lib/server/db/schema.ts';
import { MailRefused, mailerFor, type Mailer } from '#lib/server/email/mailer.ts';
import { listOutbox } from '#lib/server/email/outbox.ts';
import { setFreshness } from '#lib/server/freshness/index.ts';
import { setRounds } from '#lib/server/rounds/index.ts';
import { shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { DAY_3, practiceDeps, world } from '#lib/server/checks/world.fixture.ts';
import { check } from './check.ts';
import { CHECK, mayStartJob, startLaptopTick, TICK, TICK_FAILED, tick } from './jobs.ts';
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

	it('TSK-82CBE9 asks one person about each section past its freshness window, once', async () => {
		const { db } = opened;
		const { shop } = shops(() => db);
		const s = await shop([], { gated: false });
		expect(await setFreshness(db, s.owner, s.id, 1, T0)).toEqual({ ok: true });
		const run = (time: string) => tick(db, () => Promise.resolve(), at(time));
		// Created about four days before T0, so every step is past a one-day window.
		await run('2026-12-16T10:00:00Z');
		const asked = await db.select().from(freshnessAsk).where(eq(freshnessAsk.documentId, s.id));
		expect(asked).toHaveLength(3);
		expect(new Set(asked.map((a) => a.accountId))).toEqual(new Set([s.owner]));
		await run('2026-12-16T10:01:00Z');
		await run('2026-12-20T10:00:00Z');
		expect(
			await db.select().from(freshnessAsk).where(eq(freshnessAsk.documentId, s.id))
		).toHaveLength(3);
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

describe('TSK-6B9F1C the schedule sends the emails, apart from everything else', () => {
	let opened: Opened;
	beforeEach(async () => {
		opened = await openLocal('memory://');
	});
	afterEach(() => opened.close());
	const db = () => opened.db;
	const { shop, submit } = shops(db);
	/** Ana's change is asked of the owner at about now, so there is one email to send in 16 minutes. */
	const waiting = async () => {
		const s = await shop(['Editor']);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		const sent = new Date();
		await submit(
			s,
			s.people[0]!,
			TEXT.replace('Count the till', 'Count the till twice'),
			'Why.',
			sent
		);
		return new Date(sent.getTime() + 16 * 60_000);
	};
	const noCheck = () => Promise.resolve();

	it('writes the emails to the outbox on a computer', async () => {
		const later = await waiting();
		await tick(db(), noCheck, () => later, { mailer: mailerFor(db(), { hosted: false }) });
		expect(await listOutbox(db())).toHaveLength(1);
		// Not when nothing is to be sent (published without a key).
		await tick(db(), noCheck, () => later, { mailer: mailerFor(db(), { hosted: true }) });
		expect(await listOutbox(db())).toHaveLength(1);
	});

	it('a refusing mailer is said once and is not a failed run, and marks nothing', async () => {
		const later = await waiting();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		// As the email service does when its key is refused or its domain is not verified (ADR-0043).
		const refusing: Mailer = { name: 'resend', send: () => Promise.reject(new MailRefused()) };
		await tick(db(), noCheck, () => later, { mailer: refusing });
		expect(warn).toHaveBeenCalledOnce();
		warn.mockRestore();
		expect((await db().select().from(notice)).every((n) => n.emailedAt === null)).toBe(true);
		expect((await db().select().from(jobRun)).every((r) => r.error === null)).toBe(true);
	});

	it('a failing email does not stop the checks, and the run is shown as failed', async () => {
		const later = await waiting();
		const broken: Mailer = { name: 'outbox', send: () => Promise.reject(new Error('down')) };
		let started = 0;
		await expect(
			tick(
				db(),
				() => {
					started += 1;
					return Promise.resolve();
				},
				() => later,
				{ mailer: broken }
			)
		).rejects.toThrow('Some emails could not be sent');
		expect(started).toBe(1);
		expect((await db().select().from(jobRun))[0]?.error).toBe(TICK_FAILED);
		// Given back: the next run sends it.
		await tick(db(), noCheck, () => later, { mailer: mailerFor(db(), { hosted: false }) });
		expect(await listOutbox(db())).toHaveLength(1);
	});

	it('the timer on a computer runs the same job', async () => {
		const later = await waiting();
		const stop = startLaptopTick({
			db: () => Promise.resolve(db()),
			clock: () => later,
			everyMs: 5
		});
		try {
			await vi.waitFor(async () => expect(await listOutbox(db())).toHaveLength(1), {
				timeout: 5000
			});
		} finally {
			stop();
		}
	});
	it('starting the timer again (a reload) stops the old one: never two', async () => {
		let first = 0;
		let second = 0;
		const count = (n: () => void) => () => {
			n();
			return Promise.resolve(db());
		};
		const a = startLaptopTick({ db: count(() => (first += 1)), everyMs: 5 });
		const b = startLaptopTick({ db: count(() => (second += 1)), everyMs: 5 });
		try {
			await vi.waitFor(() => expect(second).toBeGreaterThan(1), { timeout: 5000 });
			const stopped = first;
			await new Promise((r) => setTimeout(r, 60));
			expect(first).toBe(stopped);
		} finally {
			a();
			b();
		}
	});
});
