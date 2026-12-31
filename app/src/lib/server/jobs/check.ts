import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import { drainAll, type Deps } from '#lib/server/checks/worker.ts';
import { jobRun } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { CHECK } from './jobs.ts';
import { runJob } from './run.ts';

/**
 * How long an unfinished drain counts as alive. Longer than the longest drain (ten minutes of budget and
 * the call in flight), so a drain that crashed stops blocking the next ones.
 */
export const DRAIN_WINDOW_MS = 20 * 60 * 1000;

/** The only thing stored when a drain throws: the error may carry the checker's or a document's words. */
export const CHECK_FAILED = 'check_failed';

/**
 * The background job: drains the clash check's waiting line. It leaves its row, as every job does.
 * Without `deps` that is all it does. While an older drain is alive it does nothing: the oldest unfinished
 * row inside the window wins. The line is safe either way (entries are taken with `skip locked`), but two
 * drains would only compete. This reads job rows, not a session lock, so it holds behind a pooled
 * connection.
 */
export function check(db: Db, clock = () => new Date(), deps?: Deps) {
	return runJob(
		db,
		CHECK,
		async (id) => {
			if (!deps) return;
			const [older] = await db
				.select({ id: jobRun.id })
				.from(jobRun)
				.where(
					and(
						eq(jobRun.job, CHECK),
						isNull(jobRun.finishedAt),
						gt(jobRun.startedAt, new Date(clock().getTime() - DRAIN_WINDOW_MS)),
						lt(jobRun.id, id)
					)
				)
				.limit(1);
			if (older) return;
			await drainAll(db, deps, clock);
		},
		clock,
		CHECK_FAILED
	);
}
