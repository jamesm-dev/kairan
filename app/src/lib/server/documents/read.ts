import { and, asc, count, eq, inArray, isNotNull, isNull, max, notInArray } from 'drizzle-orm';
import { document, event, section } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { QUIET_EVENTS } from '#lib/server/rounds/events.ts';

export type DocumentView = {
	id: string;
	title: string;
	/** Goes up by one each time a submitted draft changes the text. */
	version: number;
	/** The official Markdown: the sections' texts joined in order (ADR-0014). */
	markdown: string;
	/** How many of its blocks are steps (top-level list items). */
	steps: number;
	record: { entries: number; lastAt: Date | null };
	/** When it was archived (it is then read-only and in no list), or null while it is in use. */
	archivedAt: Date | null;
};

/** What `readDocument` returns for a page that draws its blocks selectable: the very rows the text was joined from. */
export type DocumentRead = DocumentView & { sections: { id: string; text: string }[] };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * The official text of one document, or null when there is none with this id. Does not check access:
 * never from a route. Routes go through `openDocument` (access/index.ts).
 */
export async function readDocument(db: Db, id: string): Promise<DocumentRead | null> {
	// Anything else makes Postgres raise an error instead of finding nothing.
	if (!UUID.test(id)) return null;
	// One query after another: each process holds one connection, so "at once" would only queue.
	const [found] = await db
		.select({
			id: document.id,
			title: document.title,
			version: document.version,
			archivedAt: document.archivedAt
		})
		.from(document)
		.where(eq(document.id, id));
	if (!found) return null;
	const sections = await db
		.select({ id: section.id, kind: section.kind, text: section.text })
		.from(section)
		.where(eq(section.documentId, id))
		.orderBy(asc(section.position), asc(section.id));
	const [log] = await db
		.select({ entries: count(), lastAt: max(event.at) })
		.from(event)
		.where(and(eq(event.documentId, id), notInArray(event.type, QUIET_EVENTS)));
	return {
		...found,
		sections: sections.map((s) => ({ id: s.id, text: s.text })),
		markdown: sections.map((s) => s.text).join(''),
		steps: sections.filter((s) => s.kind === 'step').length,
		record: { entries: log?.entries ?? 0, lastAt: log?.lastAt ?? null }
	};
}

export type DocumentListing = {
	id: string;
	title: string;
	steps: number;
	lastAt: Date | null;
};

/**
 * Every document in use, oldest first (archived ones are in no list). Does not check access: never from a route. The callers that may show a
 * person's documents go through `listDocumentsFor` (access/index.ts).
 */
export function listDocuments(db: Db): Promise<DocumentListing[]> {
	return listing(db);
}

/** The listing of just these documents, oldest first. Ids are trusted (they come from the access check): never from a route. */
export function listDocumentsIn(db: Db, ids: string[]): Promise<DocumentListing[]> {
	return listing(db, ids);
}

/** An archived document, in the list people bring documents back from. */
export type ArchivedListing = DocumentListing & { archivedAt: Date };

/** The listing of just these documents that are archived, oldest first. Ids are trusted: never from a route. */
export async function listArchivedIn(db: Db, ids: string[]): Promise<ArchivedListing[]> {
	const rows = await listing(db, ids, true);
	return rows.map((row) => ({ ...row, archivedAt: row.archivedAt! }));
}

async function listing(
	db: Db,
	ids?: string[],
	archived = false
): Promise<(DocumentListing & { archivedAt?: Date | null })[]> {
	if (ids && ids.length === 0) return [];
	const documents = await db
		.select({ id: document.id, title: document.title, archivedAt: document.archivedAt })
		.from(document)
		.where(
			and(
				ids ? inArray(document.id, ids) : undefined,
				archived ? isNotNull(document.archivedAt) : isNull(document.archivedAt)
			)
		)
		.orderBy(asc(document.createdAt), asc(document.id));
	const steps = await db
		.select({ documentId: section.documentId, steps: count() })
		.from(section)
		.where(
			ids
				? and(eq(section.kind, 'step'), inArray(section.documentId, ids))
				: eq(section.kind, 'step')
		)
		.groupBy(section.documentId);
	const entries = await db
		.select({ documentId: event.documentId, lastAt: max(event.at) })
		.from(event)
		.where(
			and(notInArray(event.type, QUIET_EVENTS), ids ? inArray(event.documentId, ids) : undefined)
		)
		.groupBy(event.documentId);
	return documents.map(({ archivedAt, ...d }) => ({
		...d,
		...(archived ? { archivedAt } : {}),
		steps: steps.find((s) => s.documentId === d.id)?.steps ?? 0,
		lastAt: entries.find((e) => e.documentId === d.id)?.lastAt ?? null
	}));
}
