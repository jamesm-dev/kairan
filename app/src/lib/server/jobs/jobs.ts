import { timingSafeEqual } from 'node:crypto';
import { DEFAULT_CEILINGS, hasDueNotHeld, type Ceilings } from '#lib/server/checks/costs.ts';
import type { Db } from '#lib/server/db/types.ts';
import { askDue } from '#lib/server/freshness/index.ts';
import { emailRun } from '#lib/server/email/sweep.ts';
import { mailerFor, type Mailer } from '#lib/server/email/mailer.ts';
import { removeOldRequests } from '#lib/server/access-requests/retention.ts';
import { dailySweep } from '#lib/server/notices/daily.ts';
import { advanceAll } from '#lib/server/rounds/index.ts';
import { lastSuccess, runJob } from './run.ts';

/** The scheduled job: sends rounds out and closes the ones that are due (ADR-0007). */
export const TICK = 'tick';
/** The background job: it drains the waiting line, which is where the clash check runs (ADR-0008, ADR-0023). */
export const CHECK = 'check';
/** What a failed tick stores: the error itself can repeat what a query was sent, which can be what somebody wrote. */
export const TICK_FAILED = 'tick_failed';
/** The shortest job secret that opens the background job: a short one could be guessed. */
export const MIN_JOB_SECRET = 32;

const DAY = 24 * 60 * 60 * 1000;

/**
 * What the schedule does: everything due on documents with waiting changes, so a deadline closes with
 * nobody on the site, and asks one person about each section past its freshness window (ADR-0038). Then it starts the background job whenever the waiting line has something due, so a
 * lost start delays a check and never drops it (ADR-0023 rule 3), and otherwise once a day, so the job
 * shows up in /health. `off`: the checker is set off, so nothing in the line can be taken and only the
 * daily start remains. Entries a monthly limit holds are not due for this (`ceilings`, ADR-0040): they would start
 * the job every minute for the rest of the month. Both leave a row saying they ran. After them come the emails for what nobody picked
 * up, the reminders before a deadline, and the daily summary (ADR-0024). Each part fails apart from the
 * others: a document that cannot be brought up to date, a failed email or a refused one never stops the
 * checks or the rounds, and the run then counts as failed. A mailer that refuses (no email service yet) is
 * not a failure: it is said in one fixed line and nothing is marked. `mailer` is null when nothing is sent.
 */
export function tick(
	db: Db,
	startCheck: () => Promise<void>,
	clock = () => new Date(),
	{
		off = false,
		mailer = null,
		base = '',
		ceilings = DEFAULT_CEILINGS,
		teamKeys = true
	}: {
		off?: boolean;
		mailer?: Mailer | null;
		base?: string;
		ceilings?: Ceilings;
		/** Whether the settings let a team's own key run its checks (`usesTeamKey`), passed in by the caller. */
		teamKeys?: boolean;
	} = {}
) {
	return runJob(
		db,
		TICK,
		async () => {
			const parts: [string, () => Promise<unknown>][] = [
				['rounds', () => advanceAll(db, clock())],
				// Before the emails, so the people asked are told in the same run (ADR-0038 rule 7).
				['fresh', () => askDue(db, clock())],
				[
					'check',
					async () => {
						const last = await lastSuccess(db, CHECK);
						if (
							!last ||
							clock().getTime() - last.getTime() >= DAY ||
							(!off && (await hasDueNotHeld(db, clock(), ceilings, undefined, teamKeys)))
						)
							await startCheck();
					}
				],
				[
					'email',
					async () => {
						if (!mailer) return;
						// One email for a person, whatever the reason: the notices and the reminders together.
						const sent = await emailRun(db, clock(), mailer, { base });
						if (sent.refused)
							console.warn(
								'Email: the email service refused to send (not set up, a refused key, an unverified domain or a spent quota), so nothing was sent.'
							);
						if (sent.failed > 0)
							throw new Error('Some emails could not be sent. They will be tried again.');
					}
				],
				// Requests for access are kept 180 days after they were answered or their link ended (ADR-0044 rule 2).
				['requests', () => removeOldRequests(db, clock())],
				[
					'daily',
					async () => {
						await dailySweep(db, clock());
					}
				]
			];
			// One after another (one connection), and each whatever happened to the one before.
			let first: { reason: unknown } | null = null;
			for (const [name, part] of parts) {
				const [result] = await Promise.allSettled([part()]);
				if (result?.status !== 'rejected') continue;
				// Each failed part by its fixed name: the error itself can carry what somebody wrote.
				console.error(`The scheduled run's ${name} part failed.`);
				first ??= { reason: result.reason };
			}
			if (first) throw first.reason;
		},
		clock,
		TICK_FAILED
	);
}

const TIMER = Symbol.for('kairan.laptop.tick');
const timers = globalThis as unknown as Record<symbol, (() => void) | undefined>;

/**
 * The timer on a computer: the same run as the schedule, every minute, in the dev server and a preview and
 * never in a test. The emails go to the outbox. The check is not started from here: the laptop's worker
 * drains its own line every few seconds. The dev server loads this module again on a change, so the stop
 * function is kept on `globalThis` and called before a new timer starts: never two. Returns what stops it.
 */
export function startLaptopTick(a: {
	db: () => Promise<Db>;
	clock?: () => Date;
	everyMs?: number;
}): () => void {
	timers[TIMER]?.();
	let running = false;
	const run = async () => {
		if (running) return;
		running = true;
		try {
			const db = await a.db();
			await tick(db, () => Promise.resolve(), a.clock, {
				mailer: mailerFor(db, { hosted: false })
			});
		} catch {
			// One fixed line: the error could carry what somebody wrote.
			console.error('The scheduled run failed on this computer; it will try again in a minute.');
		} finally {
			running = false;
		}
	};
	const timer = setInterval(() => void run(), a.everyMs ?? 60_000);
	timer.unref();
	const stop = () => {
		clearInterval(timer);
		if (timers[TIMER] === stop) timers[TIMER] = undefined;
	};
	timers[TIMER] = stop;
	return stop;
}

/**
 * The background function has a public address and will cost money per call, so it answers only to
 * Kairan itself. No secret set, or one shorter than 32 characters, means nobody may call it.
 */
export function mayStartJob(authorization: string | null, secret: string | undefined): boolean {
	// Trimmed as the tick trims what it sends, so a stray space or line break in the setting cannot lock it out.
	const kept = secret?.trim();
	if (!kept || kept.length < MIN_JOB_SECRET || !authorization) return false;
	const given = Buffer.from(authorization);
	const wanted = Buffer.from(`Bearer ${kept}`);
	return given.length === wanted.length && timingSafeEqual(given, wanted);
}
