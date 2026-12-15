import { timingSafeEqual } from 'node:crypto';
import type { Db } from '#lib/server/db/types.ts';
import { lastSuccess, runJob } from './run.ts';

/** The scheduled job: later phases close rounds that are due here (ADR-0007). */
export const TICK = 'tick';
/** The background job: later phases run the clash check here (ADR-0008). */
export const CHECK = 'check';

const DAY = 24 * 60 * 60 * 1000;

/**
 * What the schedule does. Phase 0 has no rounds to close, so it proves the path the later phases
 * need: it starts the background job, once a day, and both leave a row saying they ran.
 */
export function tick(db: Db, startCheck: () => Promise<void>, clock = () => new Date()) {
	return runJob(
		db,
		TICK,
		async () => {
			const last = await lastSuccess(db, CHECK);
			if (!last || clock().getTime() - last.getTime() >= DAY) await startCheck();
		},
		clock
	);
}

export function check(db: Db, clock = () => new Date()) {
	return runJob(db, CHECK, async () => {}, clock);
}

/**
 * The background function has a public address and will cost money per call, so it answers only to
 * Kairan itself. No secret set means nobody may call it.
 */
export function mayStartJob(authorization: string | null, secret: string | undefined): boolean {
	if (!secret || !authorization) return false;
	const given = Buffer.from(authorization);
	const wanted = Buffer.from(`Bearer ${secret}`);
	return given.length === wanted.length && timingSafeEqual(given, wanted);
}
