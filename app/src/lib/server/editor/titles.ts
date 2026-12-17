/**
 * Whether a title is free in a team. Titles are unique there, ignoring case (ADR-0014 rule 8), and a
 * title another document used to have stays that document's: links written with it still lead there
 * (rule 7), so giving it to a second document would send them to the wrong one.
 */
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { document, event } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

/** The entry a new title writes: the old one before, the new one after. */
export const RENAMED = 'document.renamed';

export const alreadyCalled = (title: string) => `There is already a document called “${title}”.`;

/** Why a document of this team cannot be called `title`, or null when it can. `id`: the document itself. */
export async function titleTaken(
	db: Db,
	organizationId: string,
	title: string,
	id?: string
): Promise<string | null> {
	const [same] = await db
		.select({ id: document.id })
		.from(document)
		.where(
			and(
				eq(document.organizationId, organizationId),
				sql`lower(${document.title}) = lower(${title})`,
				id === undefined ? undefined : ne(document.id, id)
			)
		)
		.limit(1);
	if (same) return alreadyCalled(title);
	// The last document that gave the title up is the one its links lead to.
	const [was] = await db
		.select({ id: event.documentId })
		.from(event)
		.where(
			and(
				eq(event.organizationId, organizationId),
				eq(event.type, RENAMED),
				sql`lower(${event.before}) = lower(${title})`
			)
		)
		.orderBy(desc(event.id))
		.limit(1);
	return was && was.id !== id
		? `Another document used to be called “${title}”, and links to it still use that name. Choose another title.`
		: null;
}

/**
 * The titles this team's documents gave up in a rename that begin with `prefix` (lower case), each
 * once. None of them is free for a new document, for the reason `titleTaken` gives.
 */
export async function oldTitlesStarting(
	db: Db,
	organizationId: string,
	prefix: string
): Promise<string[]> {
	const rows = await db
		.selectDistinct({ title: event.before })
		.from(event)
		.where(
			and(
				eq(event.organizationId, organizationId),
				eq(event.type, RENAMED),
				sql`starts_with(lower(${event.before}), ${prefix})`
			)
		);
	return rows.flatMap((r) => (r.title === null ? [] : [r.title]));
}
