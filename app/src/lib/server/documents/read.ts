import { asc, count, eq, max } from 'drizzle-orm';
import { document, event, section } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

export type DocumentView = {
	id: string;
	title: string;
	sections: { id: string; kind: 'heading' | 'step'; text: string }[];
	record: { entries: number; lastAt: Date | null };
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The official text of one document, or null when there is none with this id. */
export async function readDocument(db: Db, id: string): Promise<DocumentView | null> {
	// Anything else makes Postgres raise an error instead of finding nothing.
	if (!UUID.test(id)) return null;
	// One query after another: each process holds one connection, so "at once" would only queue.
	const [found] = await db
		.select({ id: document.id, title: document.title })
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
		.where(eq(event.documentId, id));
	return {
		...found,
		sections,
		record: { entries: log?.entries ?? 0, lastAt: log?.lastAt ?? null }
	};
}

/** The oldest document. Phase 0 has no accounts, so this is the one page there is to show. */
export async function firstDocumentId(db: Db): Promise<string | null> {
	const [row] = await db
		.select({ id: document.id })
		.from(document)
		.orderBy(asc(document.createdAt), asc(document.id))
		.limit(1);
	return row?.id ?? null;
}

export type DocumentListing = {
	id: string;
	title: string;
	steps: number;
	lastAt: Date | null;
};

/**
 * Every document, oldest first, for the signed-in person's lists. Until per-document access exists
 * (TSK-D158DB) every signed-in person sees every document: today that is only the example.
 */
export async function listDocuments(db: Db): Promise<DocumentListing[]> {
	const documents = await db
		.select({ id: document.id, title: document.title })
		.from(document)
		.orderBy(asc(document.createdAt), asc(document.id));
	const steps = await db
		.select({ documentId: section.documentId, steps: count() })
		.from(section)
		.where(eq(section.kind, 'step'))
		.groupBy(section.documentId);
	const entries = await db
		.select({ documentId: event.documentId, lastAt: max(event.at) })
		.from(event)
		.groupBy(event.documentId);
	return documents.map((d) => ({
		...d,
		steps: steps.find((s) => s.documentId === d.id)?.steps ?? 0,
		lastAt: entries.find((e) => e.documentId === d.id)?.lastAt ?? null
	}));
}
