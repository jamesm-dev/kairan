/**
 * How long a request for access is kept (ADR-0044 rule 2): 180 days after it was declined, after its link was
 * used, or after its link ran out. A waiting request is kept until it is answered. Run by the scheduled job; it
 * imports only the tables, because the Netlify functions are packaged from it. It logs and returns a count only,
 * never an address.
 */
import { and, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { accessRequest } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

export const KEEP_DAYS = 180;

/** Removes the requests whose time is up and says how many went. */
export async function removeOldRequests(db: Db, now: Date): Promise<number> {
	const cut = new Date(now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000);
	const gone = await db
		.delete(accessRequest)
		.where(
			or(
				and(eq(accessRequest.status, 'declined'), lte(accessRequest.decidedAt, cut)),
				and(isNotNull(accessRequest.usedAt), lte(accessRequest.usedAt, cut)),
				and(
					eq(accessRequest.status, 'approved'),
					isNull(accessRequest.usedAt),
					lte(accessRequest.linkExpiresAt, cut)
				)
			)
		)
		.returning({ id: accessRequest.id });
	return gone.length;
}
