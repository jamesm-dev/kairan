/**
 * Drafts of documents not yet created (ADR-0017): saved as a person writes on the new-document page,
 * or made by importing a file. Private like every draft: only their author lists, opens, saves or
 * discards them, only while in that team and able to create documents, and none of it writes an
 * event (ADR-0015 rule 5). Creating the document removes its draft in the same change (createDocument).
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { MAX_NAME_BYTES } from '#lib/documents/files/names.ts';
import { validateTitle } from '#lib/documents/markdown/index.ts';
import { document, newDraft } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { importFile, type ImportInput } from '#lib/server/documents/import.ts';
import {
	NOT_FOUND,
	isId,
	memberOf,
	problem,
	type Done,
	type Member
} from '#lib/server/team/index.ts';
import { createDocument, mayCreate } from './index.ts';
import { checkText } from './text.ts';
import { oldTitlesStarting } from './titles.ts';

/** How many drafts of new documents one person may keep in a team. */
export const MAX_NEW_DRAFTS = 50;
/** A title as typed, before it is checked at creation: generous, but bounded. */
const MAX_DRAFT_TITLE = 1_000;
const TOO_MANY_DRAFTS = `You have ${MAX_NEW_DRAFTS} drafts already. Create or discard some first.`;

export type NewDraftView = {
	id: string;
	title: string;
	text: string;
	/** What an import could not keep, in words. Empty when it was typed. */
	notes: string[];
	savedAt: Date;
};

export type NewDraftItem = { id: string; title: string; savedAt: Date; imported: boolean };

const encoder = new TextEncoder();
const mine = (member: Member, actorId: string, id: string) =>
	and(
		eq(newDraft.id, id),
		eq(newDraft.accountId, actorId),
		eq(newDraft.organizationId, member.organizationId)
	);
const countOf = (db: Db, member: Member, actorId: string) =>
	db.$count(
		newDraft,
		and(eq(newDraft.accountId, actorId), eq(newDraft.organizationId, member.organizationId))
	);
const notesOf = (notes: string | null) => (notes ? notes.split('\n').filter(Boolean) : []);

/**
 * Saves what is typed on the new-document page. With `id`, the author's draft is updated; an id that
 * is no longer theirs (created, discarded, another team's) starts a new draft, so nothing typed is
 * lost. A title and text both empty keep nothing: the draft, if any, is removed, and `id` is null.
 */
export async function saveNewDraft(
	db: Db,
	actorId: string,
	input: { id?: string | null; title: unknown; text: unknown },
	now: Date
): Promise<Done<{ id: string | null; savedAt: Date }>> {
	const member = await mayCreate(db, actorId);
	if (!member) return problem(NOT_FOUND);
	if (typeof input?.title !== 'string') return problem('There is no title to save.');
	if (input.title.length > MAX_DRAFT_TITLE) return problem('Use a shorter title.');
	const checked = checkText(input?.text);
	if ('problem' in checked) return checked;
	const title = input.title;
	const id = isId(input?.id) ? input.id : null;

	if (title.trim() === '' && checked.text.trim() === '') {
		if (id) await db.delete(newDraft).where(mine(member, actorId, id));
		return { ok: true, id: null, savedAt: now };
	}
	if (id) {
		const kept = await db
			.update(newDraft)
			.set({ title, text: checked.text, savedAt: now })
			.where(mine(member, actorId, id))
			.returning({ id: newDraft.id });
		if (kept.length > 0) return { ok: true, id, savedAt: now };
	}
	if ((await countOf(db, member, actorId)) >= MAX_NEW_DRAFTS) return problem(TOO_MANY_DRAFTS);
	const [made] = await db
		.insert(newDraft)
		.values({
			accountId: actorId,
			organizationId: member.organizationId,
			title,
			text: checked.text,
			notes: null,
			createdAt: now,
			savedAt: now
		})
		.returning({ id: newDraft.id });
	return { ok: true, id: made!.id, savedAt: now };
}

/** The author's draft, or null for anything else: unknown, another person's, another team's. */
export async function openNewDraft(
	db: Db,
	actorId: string,
	id: unknown
): Promise<NewDraftView | null> {
	if (!isId(id)) return null;
	const member = await mayCreate(db, actorId);
	if (!member) return null;
	const [row] = await db
		.select()
		.from(newDraft)
		.where(mine(member, actorId, id));
	if (!row) return null;
	return {
		id: row.id,
		title: row.title,
		text: row.text,
		notes: notesOf(row.notes),
		savedAt: row.savedAt
	};
}

/** The author's drafts of new documents in their team, the latest first. */
export async function listNewDrafts(db: Db, actorId: string): Promise<NewDraftItem[]> {
	const member = await mayCreate(db, actorId);
	if (!member) return [];
	const rows = await db
		.select({
			id: newDraft.id,
			title: newDraft.title,
			savedAt: newDraft.savedAt,
			notes: newDraft.notes
		})
		.from(newDraft)
		.where(and(eq(newDraft.accountId, actorId), eq(newDraft.organizationId, member.organizationId)))
		.orderBy(desc(newDraft.savedAt), desc(newDraft.id));
	return rows.map((r) => ({
		id: r.id,
		title: r.title.trim(),
		savedAt: r.savedAt,
		imported: r.notes !== null
	}));
}

/** Removes the author's draft. Already gone: ok. No event. */
export async function discardNewDraft(db: Db, actorId: string, id: unknown): Promise<Done> {
	if (!isId(id)) return problem(NOT_FOUND);
	const member = await mayCreate(db, actorId);
	if (!member) return problem(NOT_FOUND);
	await db.delete(newDraft).where(mine(member, actorId, id));
	return { ok: true };
}

/** " 3.0" at the end of a title: the number an earlier copy was given. */
const NUMBERED = /^(.*\S)\s+(\d{1,4})\.0$/;

/**
 * The title an import gets (ADR-0017 rule 8): as it is when free in the team, else with the next free
 * number, counting the existing one as 1.0: "Holiday requests 2.0", "3.0"... A title that already
 * ends in " N.0" counts on from N. The author's own drafts count as taken, and so does a title another
 * document gave up in a rename, since its links still lead there (titles.ts). The number is never cut:
 * the words before it are shortened to keep the title within the limit.
 */
export async function freeTitle(
	db: Db,
	member: Member | null,
	actorId: string,
	title: string
): Promise<string> {
	const numbered = NUMBERED.exec(title);
	const base = numbered ? numbered[1]! : title;
	const start = numbered ? Number(numbered[2]) : 1;
	const prefix = base.toLowerCase();
	const near = (column: typeof document.title | typeof newDraft.title) =>
		sql`starts_with(lower(${column}), ${prefix})`;
	// No team (a solo account, ADR-0044): only their own solo documents count, and they keep no drafts of new ones.
	const rows = member
		? [
				...(await db
					.select({ title: document.title })
					.from(document)
					.where(and(eq(document.organizationId, member.organizationId), near(document.title)))),
				...(await db
					.select({ title: newDraft.title })
					.from(newDraft)
					.where(
						and(
							eq(newDraft.accountId, actorId),
							eq(newDraft.organizationId, member.organizationId),
							near(newDraft.title)
						)
					)),
				...(await oldTitlesStarting(db, member.organizationId, prefix)).map((title) => ({ title }))
			]
		: await db
				.select({ title: document.title })
				.from(document)
				.where(
					and(
						isNull(document.organizationId),
						eq(document.ownerAccountId, actorId),
						near(document.title)
					)
				);
	const taken = new Set(rows.map((r) => r.title.trim().toLowerCase()));
	if (!taken.has(title.toLowerCase())) return title;
	let highest = start;
	for (const name of taken) {
		const found = NUMBERED.exec(name);
		if (found && found[1] === prefix) highest = Math.max(highest, Number(found[2]));
	}
	for (let n = highest + 1; n < highest + 1_000; n++) {
		const candidate = fit(base, ` ${n}.0`);
		if (!taken.has(candidate.toLowerCase())) return candidate;
	}
	return title;
}

/** `base` + `end`, the words cut (never the number) so the whole stays a valid title. */
function fit(base: string, end: string): string {
	let words = base;
	while (words.length > 0 && encoder.encode(words + end).length > MAX_NAME_BYTES) {
		words = Array.from(words).slice(0, -1).join('');
	}
	words = words.replace(/[\s.]+$/, '');
	const checked = validateTitle(words + end);
	return checked.ok ? checked.title : words + end;
}

/**
 * A file, turned into a draft of a new document (ADR-0017): its title (numbered when taken) and its
 * Markdown, with what could not be kept. The file itself is not kept. Refused in plain words.
 */
export async function importNewDraft(
	db: Db,
	actorId: string,
	file: ImportInput,
	now: Date
): Promise<Done<{ id: string; title: string; notes: string[]; solo: boolean }>> {
	const member = await mayCreate(db, actorId);
	if (!member) {
		// An account in no team keeps no draft of a new document (a draft belongs to a team): its import becomes the
		// document itself, with only that account on it, and says what it could not keep (ADR-0044, TSK-E287C9).
		if (await memberOf(db, actorId)) return problem(NOT_FOUND);
		const read = await importFile(file);
		if (!read.ok) return problem(read.problem);
		const title = await freeTitle(db, null, actorId, read.title);
		const made = await createDocument(
			db,
			actorId,
			{ title, text: read.markdown, departmentIds: [] },
			now
		);
		if (!made.ok) return made;
		return { ok: true, id: made.id, title, notes: read.notes, solo: true };
	}
	if ((await countOf(db, member, actorId)) >= MAX_NEW_DRAFTS) return problem(TOO_MANY_DRAFTS);
	const read = await importFile(file);
	if (!read.ok) return problem(read.problem);
	const title = await freeTitle(db, member, actorId, read.title);
	const [made] = await db
		.insert(newDraft)
		.values({
			accountId: actorId,
			organizationId: member.organizationId,
			title,
			text: read.markdown,
			// An import always has notes, even none: the empty string marks it as imported.
			notes: read.notes.join('\n'),
			createdAt: now,
			savedAt: now
		})
		.returning({ id: newDraft.id });
	return { ok: true, id: made!.id, title, notes: read.notes, solo: false };
}
