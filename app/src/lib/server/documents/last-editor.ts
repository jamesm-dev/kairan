/**
 * The person behind an official line (ADR-0006 rule 8): the one behind the newest entry about the step (added, edited, removed or moved),
 * if they are still in the team. One place for what the worker, the settling of found clashes and the
 * suggestions all ask.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { account, event, membership } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { wordsOf } from '#lib/server/editor/rewrite.ts';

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

const WORDS_LOOKED_AT = 50;

/**
 * `accountId` is null when that person has left the team or deleted their account. Null result: nothing is
 * known of the step. `at`: when they last wrote it.
 * `wordsOnly`: only an entry that added the step, removed it or changed its words counts, not a move or an
 * edit of a list number or of blank space at the end (the freshness check asks about words, ADR-0038 rule 5).
 * Of the newest WORDS_LOOKED_AT entries; none of them counts: null.
 */
export async function lastEditorOf(
	db: Db,
	documentId: string,
	organizationId: string,
	sectionId: string,
	{ wordsOnly = false }: { wordsOnly?: boolean } = {}
): Promise<{ accountId: string | null; at: Date } | null> {
	const rows = await db
		.select({
			label: event.actorLabel,
			at: event.at,
			type: event.type,
			before: event.before,
			after: event.after
		})
		.from(event)
		.where(
			and(
				eq(event.documentId, documentId),
				eq(event.sectionId, sectionId),
				inArray(event.type, ['section.added', 'section.edited', 'section.removed', 'section.moved'])
			)
		)
		.orderBy(desc(event.id))
		.limit(wordsOnly ? WORDS_LOOKED_AT : 1);
	const last = wordsOnly
		? rows.find(
				(r) =>
					r.type !== 'section.moved' &&
					(r.type !== 'section.edited' || wordsOf(r.before ?? '') !== wordsOf(r.after ?? ''))
			)
		: rows[0];
	if (!last) return null;
	return { accountId: await accountOfLabel(db, organizationId, last.label), at: last.at };
}
