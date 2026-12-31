/**
 * A department, or the whole team, as a zip that opens as an Obsidian vault (ADR-0014 rules 4, 12).
 * Which documents go in is decided by the access module (`readableDocumentIds`): this file narrows that
 * list to the scope and never widens it. Archived documents are in no such list, and only official text
 * exists here, never a draft. Every file is the document's `.md` download, with its links written as the
 * file names of this zip, and plain text where the target is not in it.
 */
import { and, asc, eq, inArray, like, max, or, sql } from 'drizzle-orm';
import JSZip from 'jszip';
import { fileStem } from '#lib/documents/files/names.ts';
import { vaultLayout, type VaultDocument } from '#lib/documents/files/vault.ts';
import { extractLinks, linkFinder, type LinkTarget } from '#lib/documents/markdown/index.ts';
import { linkTargets, readableDocumentIds, readableOnlyByShare } from '#lib/server/access/index.ts';
import {
	department,
	departmentMember,
	document,
	documentDepartment,
	event,
	section
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { memberOf, type Member } from '#lib/server/team/index.ts';
import { markdownFile, type Download } from './index.ts';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * What one vault may hold: documents, raw text, and the finished zip. A Netlify function answers with at
 * most about 6 MB, and a binary answer may be sent as base64, a third bigger: 4 MiB stays under it either way.
 */
export type VaultLimits = { documents: number; textBytes: number; zipBytes: number };
export const VAULT_LIMITS: VaultLimits = {
	documents: 2000,
	textBytes: 16 * 1024 * 1024,
	zipBytes: 4 * 1024 * 1024
};
export const TOO_BIG_WORDS =
	'This is too big to download at once. Download one department at a time.';
/** A vault that would be too big: its own answer, not the 404. */
export type TooBig = { tooBig: true; words: string };
const tooBig = (): TooBig => ({ tooBig: true, words: TOO_BIG_WORDS });
export const isTooBig = (result: Download | TooBig | null): result is TooBig =>
	!!result && 'tooBig' in result;

/** Titles looked up for old names at a time, under the access module's cap of 500 per call. */
const TITLES_PER_LOOKUP = 400;

export type VaultChoices = {
	teamName: string;
	/** The departments this person may download on their own: the owner's every one, else their own. */
	departments: { id: string; name: string }[];
};

/** What a person may download as a vault, or null when they belong to no team. */
export async function vaultChoices(
	db: Db,
	accountId: string,
	known?: Member | null
): Promise<VaultChoices | null> {
	const member = known === undefined ? await memberOf(db, accountId) : known;
	if (!member) return null;
	const all = await db
		.select({ id: department.id, name: department.name })
		.from(department)
		.where(eq(department.organizationId, member.organizationId))
		.orderBy(asc(department.name), asc(department.id));
	if (member.isOwner) return { teamName: member.teamName, departments: all };
	const mine = await db
		.select({ id: departmentMember.departmentId })
		.from(departmentMember)
		.where(eq(departmentMember.accountId, accountId));
	const ids = new Set(mine.map((m) => m.id));
	return { teamName: member.teamName, departments: all.filter((d) => ids.has(d.id)) };
}

/**
 * The vault zip for the whole team (`departmentId` null) or one department, holding only what this
 * person can read. Null, for the route's one 404, when they belong to no team, the department is not
 * of their team or not one they may see, or the id is not an id at all. A `TooBig` when the vault
 * would pass `limits`: that is not a secret, so it has its own words.
 */
export async function downloadVault(
	db: Db,
	accountId: string,
	departmentId: string | null,
	origin: string,
	limits: VaultLimits = VAULT_LIMITS
): Promise<Download | TooBig | null> {
	const member = await memberOf(db, accountId);
	if (!member) return null;
	let scopeName = member.teamName;
	if (departmentId !== null) {
		if (!UUID.test(departmentId)) return null;
		const choices = await vaultChoices(db, accountId, member);
		const chosen = choices?.departments.find(
			(d) => d.id.toLowerCase() === departmentId.toLowerCase()
		);
		if (!chosen) return null;
		scopeName = chosen.name;
	}
	const site = origin.replace(/\/+$/, '');

	// The access module says what is readable; the rest only narrows it to this team and scope.
	const readable = new Set(await readableDocumentIds(db, accountId));
	const rows =
		readable.size === 0
			? []
			: (
					await db
						.select({ id: document.id, title: document.title, createdAt: document.createdAt })
						.from(document)
						.where(eq(document.organizationId, member.organizationId))
				).filter((r) => readable.has(r.id));
	const placed =
		rows.length === 0
			? []
			: await db
					.select({
						documentId: documentDepartment.documentId,
						id: department.id,
						name: department.name
					})
					.from(documentDepartment)
					.innerJoin(
						department,
						and(
							eq(department.id, documentDepartment.departmentId),
							eq(department.organizationId, member.organizationId)
						)
					)
					.innerJoin(document, eq(document.id, documentDepartment.documentId))
					.where(eq(document.organizationId, member.organizationId));
	const inDepartments = new Map<string, { id: string; name: string }[]>();
	for (const p of placed) {
		const list = inDepartments.get(p.documentId) ?? [];
		list.push({ id: p.id, name: p.name });
		inDepartments.set(p.documentId, list);
	}
	const kept =
		departmentId === null
			? rows
			: rows.filter((r) =>
					inDepartments.get(r.id)?.some((d) => d.id.toLowerCase() === departmentId.toLowerCase())
				);
	if (kept.length > limits.documents) return tooBig();
	const keptIds = kept.map((r) => r.id);

	// Before any text is loaded: how much there is.
	if (keptIds.length > 0) {
		const [size] = await db
			.select({
				documents: sql<string>`count(distinct ${section.documentId})`,
				bytes: sql<string>`coalesce(sum(octet_length(${section.text})), 0)`
			})
			.from(section)
			.where(inArray(section.documentId, keptIds));
		if (
			Number(size?.documents ?? 0) > limits.documents ||
			Number(size?.bytes ?? 0) > limits.textBytes
		)
			return tooBig();
	}

	// Documents reached only through a direct share go in `Shared`: the access module says which.
	const byShare = await readableOnlyByShare(db, accountId);

	const texts = new Map<string, string[]>();
	const updated = new Map<string, Date>();
	if (keptIds.length > 0) {
		const sections = await db
			.select({ documentId: section.documentId, text: section.text })
			.from(section)
			.where(inArray(section.documentId, keptIds))
			.orderBy(asc(section.position), asc(section.id));
		for (const s of sections) {
			const list = texts.get(s.documentId) ?? [];
			list.push(s.text);
			texts.set(s.documentId, list);
		}
		// When the official text last changed: its last section event, else when it was made.
		const last = await db
			.select({ documentId: event.documentId, at: max(event.at) })
			.from(event)
			.where(
				and(
					inArray(event.documentId, keptIds),
					or(eq(event.type, 'document.created'), like(event.type, 'section.%'))
				)
			)
			.groupBy(event.documentId);
		for (const l of last) if (l.documentId && l.at) updated.set(l.documentId, l.at);
	}

	const docs: VaultDocument[] = kept.map((r) => ({
		id: r.id,
		title: r.title,
		departments: (inDepartments.get(r.id) ?? []).map((d) => d.name),
		sharedOnly: byShare.has(r.id)
	}));
	const layout = vaultLayout(docs, departmentId === null ? 'team' : 'department');
	const entryOf = new Map(layout.map((e) => [e.id, e]));

	// A link names a document by its title now or one it had (ADR-0014 rule 7), as the single download
	// does. Each document's links are read on their own, since a code block left open at the end of one
	// would swallow the next one's links, and the old names are looked up a few hundred titles at a time,
	// one link to a line, which a title cannot break.
	const titles = new Map<string, string>();
	for (const r of kept)
		for (const l of extractLinks((texts.get(r.id) ?? []).join('')))
			if (!titles.has(l.title.toLowerCase())) titles.set(l.title.toLowerCase(), l.title);
	const names = [...titles.values()];
	const targets = new Map<string, LinkTarget>();
	for (let i = 0; i === 0 || i < names.length; i += TITLES_PER_LOOKUP) {
		const asked = names.slice(i, i + TITLES_PER_LOOKUP).map((t) => `[[${t}]]`);
		for (const t of await linkTargets(db, accountId, member.organizationId, asked.join('\n'))) {
			if (!entryOf.has(t.id)) continue;
			const known = targets.get(t.id);
			if (known) known.was = [...new Set([...(known.was ?? []), ...(t.was ?? [])])];
			else targets.set(t.id, { ...t, ...(t.was ? { was: [...t.was] } : {}) });
		}
	}
	const found = linkFinder([...targets.values()]);

	const zip = new JSZip();
	for (const r of kept) {
		const entry = entryOf.get(r.id)!;
		const at = updated.get(r.id) ?? r.createdAt;
		const file = markdownFile(
			{
				title: r.title,
				markdown: (texts.get(r.id) ?? []).join(''),
				departments: (inDepartments.get(r.id) ?? []).map((d) => d.name),
				updated: at.toISOString(),
				url: `${site}/documents/${r.id}`
			},
			(title) => {
				const target = found(title);
				return target ? (entryOf.get(target.id)?.stem ?? null) : null;
			}
		);
		zip.file(entry.path, file, { date: at, createFolders: false });
	}
	const body = await zip.generateAsync({
		type: 'uint8array',
		compression: 'DEFLATE',
		compressionOptions: { level: 6 }
	});
	if (body.length > limits.zipBytes) return tooBig();
	return { body, type: 'application/zip', name: `${fileStem(scopeName)}.zip` };
}
