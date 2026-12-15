/**
 * Downloading one document as Markdown, HTML, PDF or Word (ADR-0014 rules 1, 10, 11, 13; ADR-0015). Who
 * may read it is decided by the access module, the same as for the page: this file asks and never
 * decides. The route turns every null into the same 404 as a missing document.
 */
import { and, eq, like, max, or } from 'drizzle-orm';
import { frontmatter } from '#lib/documents/files/frontmatter.ts';
import { fileStem } from '#lib/documents/files/names.ts';
import { extractLinks, rewriteLinks } from '#lib/documents/markdown/index.ts';
import { can, linkTargets } from '#lib/server/access/index.ts';
import { department, document, documentDepartment, event } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { readDocument } from '#lib/server/documents/read.ts';
import { buildDocx } from './docx.ts';
import { buildHtml, type Look } from './html.ts';
import { buildPdf } from './pdf.ts';

export type { Look };
export type Format = 'md' | 'html' | 'pdf' | 'docx';

/** The `format` a page asks for, and what each is: the file extension and its Content-Type. */
export const FORMATS: Record<Format, { extension: string; type: string }> = {
	md: { extension: '.md', type: 'text/markdown; charset=utf-8' },
	html: { extension: '.html', type: 'text/html; charset=utf-8' },
	pdf: { extension: '.pdf', type: 'application/pdf' },
	docx: {
		extension: '.docx',
		type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
	}
};

export const LOOKS: readonly Look[] = ['kairan', 'plain'];

export function parseFormat(value: unknown): Format | null {
	return typeof value === 'string' && Object.hasOwn(FORMATS, value) ? (value as Format) : null;
}

/** The look a page asks for. Missing or unknown is the house style (ADR-0015). */
export function parseLook(value: unknown): Look {
	return value === 'plain' ? 'plain' : 'kairan';
}

export type Download = { body: string | Uint8Array; type: string; name: string };

/**
 * The file for one document, or null when this person may not read it, there is no such document, or
 * `format` is not one of the four: all alike, so a download says no more than the page does. `look`
 * does not change Markdown. Only the official text goes in, never a draft.
 */
export async function downloadDocument(
	db: Db,
	accountId: string,
	documentId: string,
	format: string | null,
	look: string | null,
	origin: string
): Promise<Download | null> {
	const kind = parseFormat(format);
	if (!kind) return null;
	if (!(await can(db, accountId, documentId, 'doc:read'))) return null;
	const view = await readDocument(db, documentId);
	if (!view) return null;
	const [row] = await db
		.select({ organizationId: document.organizationId, createdAt: document.createdAt })
		.from(document)
		.where(eq(document.id, documentId));
	if (!row?.organizationId) return null;

	// Only documents this person can read are linked, the same as on the page.
	const targets = await linkTargets(db, accountId, row.organizationId);
	const byTitle = new Map(targets.map((t) => [t.title.toLowerCase(), t]));
	const found = (title: string) => byTitle.get(title.trim().toLowerCase());
	const site = origin.replace(/\/+$/, '');
	const resolveLink = (title: string) => {
		const target = found(title);
		return target ? { href: `${site}/documents/${target.id}`, title: target.title } : null;
	};
	const name = fileStem(view.title) + FORMATS[kind].extension;
	const shared = { title: view.title, markdown: view.markdown, origin: site, resolveLink };
	const chosen = parseLook(look);

	switch (kind) {
		case 'md': {
			const departments = await db
				.select({ name: department.name })
				.from(documentDepartment)
				.innerJoin(
					department,
					and(
						eq(department.id, documentDepartment.departmentId),
						eq(department.organizationId, row.organizationId)
					)
				)
				.where(eq(documentDepartment.documentId, documentId));
			// When the official text last changed: its last section event, else when it was made.
			const [last] = await db
				.select({ at: max(event.at) })
				.from(event)
				.where(
					and(
						eq(event.documentId, documentId),
						or(eq(event.type, 'document.created'), like(event.type, 'section.%'))
					)
				);
			const links = new Map<string, string | null>();
			for (const link of extractLinks(view.markdown)) {
				links.set(link.title, found(link.title)?.title ?? null);
			}
			const head = frontmatter({
				title: view.title,
				departments: departments.map((d) => d.name).sort((a, b) => a.localeCompare(b, 'en')),
				updated: (last?.at ?? row.createdAt).toISOString(),
				url: `${site}/documents/${documentId}`
			});
			return { body: head + rewriteLinks(view.markdown, links), type: FORMATS.md.type, name };
		}
		case 'html':
			return {
				body: buildHtml({ ...shared, look: chosen }),
				type: FORMATS.html.type,
				name
			};
		case 'pdf':
			return { body: await buildPdf({ ...shared, look: chosen }), type: FORMATS.pdf.type, name };
		case 'docx':
			return { body: await buildDocx({ ...shared, look: chosen }), type: FORMATS.docx.type, name };
	}
}
