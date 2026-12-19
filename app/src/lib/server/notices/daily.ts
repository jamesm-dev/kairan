/**
 * The daily summary (TSK-FAADCB). A person who moved a kind to the daily summary has those notices written
 * with `live` false, so no signal went out for them. At the first run at or after 08:00 UTC each day, what
 * they have collected up to that hour is marked summarised, and the person gets one signal, so an open page
 * or an assistant sees them. Bookkeeping, outside `record()`. A run with nothing to mark does nothing, so a
 * second run the same day is quiet and nothing here needs a clock of its own.
 *
 * Packaged into the Netlify functions: nothing here may import `$app/*` or the in-process database.
 */
import { and, eq, isNull, lt } from 'drizzle-orm';
import { notice } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { publish } from '#lib/server/live/signals.ts';

/** The hour (UTC) the summary goes out. */
export const DAILY_HOUR_UTC = 8;

/** The latest 08:00 UTC that is not after `now`. */
export function latestSummaryTime(now: Date): Date {
	const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), DAILY_HOUR_UTC);
	return new Date(today <= now.getTime() ? today : today - 24 * 60 * 60 * 1000);
}

/** Marks what was collected before the latest 08:00 UTC and tells each person once. Returns who was told. */
export async function dailySweep(db: Db, now: Date): Promise<string[]> {
	const marked = await db
		.update(notice)
		.set({ summarisedAt: now })
		.where(
			and(
				eq(notice.live, false),
				isNull(notice.summarisedAt),
				lt(notice.createdAt, latestSummaryTime(now))
			)
		)
		.returning({ accountId: notice.accountId });
	const people = [...new Set(marked.map((m) => m.accountId))];
	// After the update has committed (it is one statement): the signal carries no words.
	publish(people);
	return people;
}
