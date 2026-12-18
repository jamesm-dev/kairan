import { and, desc, eq, isNull, isNotNull } from 'drizzle-orm';
import { jobRun } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

/**
 * Runs a background job and leaves a row that says so. The row is written before the work starts,
 * so a job that dies half-way is visible as one that never finished.
 */
export async function runJob(
	db: Db,
	job: string,
	work: (id: number) => Promise<void>,
	clock: () => Date = () => new Date(),
	/** A fixed code stored in place of the error's own words, for jobs whose errors may carry private text. */
	fixedError?: string
): Promise<void> {
	const [row] = await db
		.insert(jobRun)
		.values({ job, startedAt: clock() })
		.returning({ id: jobRun.id });
	if (!row) throw new Error(`Job ${job} could not record its start.`);
	const finish = (error: string | null) =>
		db.update(jobRun).set({ finishedAt: clock(), error }).where(eq(jobRun.id, row.id));
	try {
		await work(row.id);
	} catch (error) {
		await finish(fixedError ?? (error instanceof Error ? error.message : String(error)));
		throw error;
	}
	await finish(null);
}

/** When this job last finished without an error, or null if it never has. */
export async function lastSuccess(db: Db, job: string): Promise<Date | null> {
	const [row] = await db
		.select({ at: jobRun.finishedAt })
		.from(jobRun)
		.where(and(eq(jobRun.job, job), isNull(jobRun.error), isNotNull(jobRun.finishedAt)))
		.orderBy(desc(jobRun.startedAt))
		.limit(1);
	return row?.at ?? null;
}
