import { asc, eq } from 'drizzle-orm';
import { section } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

/** A document's steps in order. Alone in its file, so what only reads steps does not reach the writers. */
export const sectionsOf = (db: Db, documentId: string) =>
	db
		.select({ id: section.id, kind: section.kind, text: section.text, position: section.position })
		.from(section)
		.where(eq(section.documentId, documentId))
		.orderBy(asc(section.position), asc(section.id));

export type Section = Awaited<ReturnType<typeof sectionsOf>>[number];
