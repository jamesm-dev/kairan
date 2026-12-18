/**
 * The person behind an official line (ADR-0006 rule 8): the one behind the newest entry about the step (added, edited, removed or moved),
 * if they are still in the team. One place for what the worker, the settling of found clashes and the
 * suggestions all ask.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { account, event, membership } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

/** The person in the team who goes by this label, if they are still in it and have not deleted their account. */
export async function accountOfLabel(
	db: Db,
	organizationId: string,
	label: string
): Promise<string | null> {
	const [who] = await db
		.select({ accountId: membership.accountId })
		.from(membership)
		.innerJoin(account, eq(account.id, membership.accountId))
		.where(
			and(
				eq(membership.organizationId, organizationId),
				eq(membership.label, label),
				isNull(membership.removedAt),
				isNull(account.deletedAt)
			)
		);
	return who?.accountId ?? null;
}

/**
 * `accountId` is null when that person has left the team or deleted their account. Null result: nothing is
 * known of the step. `at`: when they last wrote it.
 */
export async function lastEditorOf(
	db: Db,
	documentId: string,
	organizationId: string,
	sectionId: string
): Promise<{ accountId: string | null; at: Date } | null> {
	const [last] = await db
		.select({ label: event.actorLabel, at: event.at })
		.from(event)
		.where(
			and(
				eq(event.documentId, documentId),
				eq(event.sectionId, sectionId),
				inArray(event.type, ['section.added', 'section.edited', 'section.removed', 'section.moved'])
			)
		)
		.orderBy(desc(event.id))
		.limit(1);
	if (!last) return null;
	return { accountId: await accountOfLabel(db, organizationId, last.label), at: last.at };
}
