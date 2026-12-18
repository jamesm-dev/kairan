import { timingSafeEqual } from 'node:crypto';
import { hasDue } from '#lib/server/checks/line.ts';
import type { Db } from '#lib/server/db/types.ts';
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
 * nobody on the site. Then it starts the background job whenever the waiting line has something due, so a
 * lost start delays a check and never drops it (ADR-0023 rule 3), and otherwise once a day, so the job
 * shows up in /health. `off`: the checker is set off, so nothing in the line can be taken and only the
 * daily start remains. Both leave a row saying they ran. A document that cannot be brought up to date does
 * not stop the rest: the run goes on, and then counts as failed.
 */
export function tick(
	db: Db,
	startCheck: () => Promise<void>,
	clock = () => new Date(),
	{ off = false }: { off?: boolean } = {}
) {
	return runJob(
		db,
		TICK,
		async () => {
			const rounds = await Promise.allSettled([advanceAll(db, clock())]);
			const last = await lastSuccess(db, CHECK);
			if (
				!last ||
				clock().getTime() - last.getTime() >= DAY ||
				(!off && (await hasDue(db, clock())))
			)
				await startCheck();
			if (rounds[0].status === 'rejected') throw rounds[0].reason;
		},
		clock,
		TICK_FAILED
	);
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
