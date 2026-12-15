/**
 * Writing documents (ADR-0014; epic "SOP Editor With Drafts"). A document's official text is its
 * sections in order: each section one top-level Markdown block, its `text` the block's exact source,
 * so the official Markdown is the sections' texts joined with ''. A person with doc:edit keeps one
 * private draft per document (the whole Markdown); submitting it with a reason turns it into block
 * changes against the version it started from, which become official at once (no approval rounds yet).
 *
 * Rules every function here keeps:
 * - Looks the actor up itself; every id is checked against the actor's access through
 *   `#lib/server/access` (permissionsOn), never trusted. No doc:edit on a document → the same answer as
 *   a document that does not exist (null from readers, NOT_FOUND from writers), so nothing tells an
 *   outsider a document exists.
 * - A draft is private: only its own author can read, save, review, submit or discard it, and nothing
 *   (event, listing, count, error text) tells anyone else that it exists or what is in it. Saving or
 *   discarding a draft writes NO event: a draft is the author's workspace, like a session, not the
 *   document's state. Submitting is the document's change and goes through record() (ADR-0005).
 * - Every write that changes a document locks its row (`select … for update`) inside the transaction,
 *   then re-checks what it read before (as access/manage.ts does).
 * - Text over MAX_DOCUMENT_BYTES (UTF-8) or MAX_BLOCKS blocks is refused in words, before any diff.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
	MAX_BLOCKS,
	MAX_DOCUMENT_BYTES,
	diffBlocks,
	applyChanges,
	normalizeNewlines,
	splitBlocks,
	validateTitle,
	type BlockKind,
	type Change
} from '#lib/documents/markdown/index.ts';
import { linkTargets, permissionsOn } from '#lib/server/access/index.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import {
	department,
	departmentMember,
	document,
	documentDepartment,
	draft,
	rolePermission,
	section
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import {
	NOT_FOUND,
	foreignKeyViolation,
	isId,
	memberOf,
	problem,
	uniqueViolation,
	type Done,
	type Problem
} from '#lib/server/team/index.ts';

/** Where this person may make a new document: the whole team, and/or departments they are in. */
export type CreatePlaces = {
	/** True when their TEAM role holds doc:edit: the document may be open to the whole team. */
	team: boolean;
	/** Departments they are an active member of whose role holds doc:edit, by name. */
	departments: { id: string; name: string }[];
};

/** A document this person can read in their team, for `[[` suggestions and for resolving links. */
export type LinkTarget = { id: string; title: string };

export type EditorView = {
	document: { id: string; title: string; version: number };
	/** The official Markdown now (sections joined). */
	official: string;
	/** This person's own draft, or null when they have none. */
	draft: { text: string; baseVersion: number; savedAt: Date } | null;
	/** True when the draft started from an older version than the official one now. */
	stale: boolean;
	/** Readable documents of the team, this one included, by title (for preview links and `[[`). */
	links: LinkTarget[];
};

/** One change shown before submitting. `layoutOnly`: only blank lines or trailing spaces differ. */
export type ReviewChange = Change & { layoutOnly?: boolean };

export type Review = {
	baseVersion: number;
	/** When the draft was last saved (ISO). The review form sends it back, so a later save is noticed. */
	savedAt: string;
	/** Every change the draft makes, in the order diffBlocks gives them. Empty when the draft matches. */
	changes: ReviewChange[];
	/** True when the official text moved on since the draft started: submitting is refused until saved again. */
	stale: boolean;
};

const STALE = 'This document changed since you started. Look at the changes again.';
const DRAFT_MOVED = 'Your draft changed since you looked at the changes. Look at them again.';
const NO_REASON = 'Say why you are making this change.';
const NO_CHANGE = 'Nothing has changed.';
const NO_DRAFT = 'You have no draft of this document to submit.';
const TOO_BIG = `This document is too long. Keep it under ${MAX_DOCUMENT_BYTES / 1000} kilobytes.`;
const TOO_MANY = `This document has too many parts. Keep it under ${MAX_BLOCKS} blocks.`;
const encoder = new TextEncoder();

/** Thrown inside a write to leave it, writing nothing, with this answer. */
class Stop extends Error {
	constructor(readonly answer: Problem) {
		super('stop');
	}
}

/** Text a person typed, normalised, or the words that refuse it (too big, too many blocks). */
function checkText(raw: unknown): { text: string } | Problem {
	if (typeof raw !== 'string') return problem('There is no text to save.');
	const text = normalizeNewlines(raw);
	if (encoder.encode(text).length > MAX_DOCUMENT_BYTES) return problem(TOO_BIG);
	if (splitBlocks(text).length > MAX_BLOCKS) return problem(TOO_MANY);
	return { text };
}

/** Takes the document's row lock and gives its version as it is now. */
const lockDocument = (tx: Db, documentId: string) =>
	tx
		.select({ version: document.version })
		.from(document)
		.where(eq(document.id, documentId))
		.for('update');

/** The actor's team, and the document when it is in that team and they hold doc:edit on it. */
async function editable(db: Db, actorId: string, documentId: unknown) {
	const member = await memberOf(db, actorId);
	if (!member || !isId(documentId)) return null;
	const [doc] = await db
		.select({ id: document.id, title: document.title, version: document.version })
		.from(document)
		.where(and(eq(document.id, documentId), eq(document.organizationId, member.organizationId)));
	if (!doc) return null;
	if (!(await permissionsOn(db, actorId, doc.id)).has('doc:edit')) return null;
	return { member, doc };
}

const sectionsOf = (db: Db, documentId: string) =>
	db
		.select({ id: section.id, kind: section.kind, text: section.text, position: section.position })
		.from(section)
		.where(eq(section.documentId, documentId))
		.orderBy(asc(section.position), asc(section.id));

const draftOf = async (db: Db, documentId: string, accountId: string) =>
	(
		await db
			.select()
			.from(draft)
			.where(and(eq(draft.documentId, documentId), eq(draft.accountId, accountId)))
	)[0] ?? null;

/** Where the actor may create documents. Both empty when they are in no team or hold no doc:edit anywhere. */
export async function createPlaces(db: Db, actorId: string): Promise<CreatePlaces> {
	const member = await memberOf(db, actorId);
	if (!member) return { team: false, departments: [] };
	const [teamRole] = await db
		.select({ permission: rolePermission.permission })
		.from(rolePermission)
		.where(
			and(eq(rolePermission.roleId, member.roleId), eq(rolePermission.permission, 'doc:edit'))
		);
	const departments = await db
		.selectDistinct({ id: department.id, name: department.name })
		.from(departmentMember)
		.innerJoin(
			department,
			and(
				eq(department.id, departmentMember.departmentId),
				eq(department.organizationId, member.organizationId)
			)
		)
		.innerJoin(
			rolePermission,
			and(eq(rolePermission.roleId, department.roleId), eq(rolePermission.permission, 'doc:edit'))
		)
		.where(eq(departmentMember.accountId, actorId))
		.orderBy(asc(department.name), asc(department.id));
	return { team: teamRole !== undefined, departments };
}

/**
 * A new document in the actor's team. `departmentId` null → whole team (needs CreatePlaces.team), else one
 * of CreatePlaces.departments (it is placed there). Title through validateTitle, unique in the team
 * ignoring case ("There is already a document called “X”."). Text may be empty. Sections = splitBlocks
 * of the normalised text. Version 1. One record() call: entry 'document.created' (after: the title),
 * with documentId and organizationId, actorLabel the actor's member label; then one 'section.added' per
 * block (sectionId, the block's text as `after`) and, when placed in a department, 'document.placed'
 * (before '', after the department's name). All in the same record() call.
 */
export async function createDocument(
	db: Db,
	actorId: string,
	input: { title: string; text: string; departmentId: string | null },
	now: Date
): Promise<Done<{ id: string }>> {
	const member = await memberOf(db, actorId);
	if (!member) return problem(NOT_FOUND);
	const places = await createPlaces(db, actorId);
	const departmentId = input?.departmentId ?? null;
	if (departmentId === null) {
		if (!places.team) return problem('You cannot make a document for the whole team.');
	} else if (!places.departments.some((d) => d.id === departmentId)) {
		return problem(NOT_FOUND);
	}
	const titled = validateTitle(typeof input?.title === 'string' ? input.title : '');
	if (!titled.ok) return problem(titled.reasons.join(' '));
	const checked = checkText(input?.text ?? '');
	if ('problem' in checked) return checked;
	const taken = `There is already a document called \u201c${titled.title}\u201d.`;
	const [same] = await db
		.select({ id: document.id })
		.from(document)
		.where(
			and(
				eq(document.organizationId, member.organizationId),
				sql`lower(${document.title}) = lower(${titled.title})`
			)
		);
	if (same) return problem(taken);

	const id = randomUUID();
	const blocks = splitBlocks(checked.text).map((b) => ({ ...b, id: randomUUID() }));
	const placed = departmentId ? places.departments.find((d) => d.id === departmentId)!.name : null;
	const entry = (type: string, rest: Partial<NewEvent>): NewEvent => ({
		documentId: id,
		organizationId: member.organizationId,
		type,
		actorLabel: member.label,
		viaAgent: false,
		at: now,
		...rest
	});
	try {
		await record(
			db,
			[
				entry('document.created', { after: titled.title }),
				...blocks.map((b) => entry('section.added', { sectionId: b.id, after: b.text })),
				...(placed === null ? [] : [entry('document.placed', { before: '', after: placed })])
			],
			async (tx) => {
				await tx.insert(document).values({
					id,
					title: titled.title,
					organizationId: member.organizationId,
					createdAt: now,
					version: 1
				});
				if (departmentId)
					await tx.insert(documentDepartment).values({ documentId: id, departmentId });
				if (blocks.length > 0)
					await tx.insert(section).values(
						blocks.map((b, position) => ({
							id: b.id,
							documentId: id,
							position,
							kind: b.kind,
							text: b.text
						}))
					);
			}
		);
	} catch (error) {
		// Two people making the same title at once: the unique rule answers for the one that lost.
		if (uniqueViolation(error)) return problem(taken);
		if (foreignKeyViolation(error)) return problem('Try again.');
		throw error;
	}
	return { ok: true, id };
}

/** The documents of the actor's team they can read, for the preview's `[[links]]` before a document exists. */
export async function readableLinks(db: Db, actorId: string): Promise<LinkTarget[]> {
	const member = await memberOf(db, actorId);
	return member ? linkTargets(db, actorId, member.organizationId) : [];
}

/** The editor page's data. Null unless the actor holds doc:edit on the document (same null for all else). */
export async function openEditor(
	db: Db,
	actorId: string,
	documentId: string
): Promise<EditorView | null> {
	const found = await editable(db, actorId, documentId);
	if (!found) return null;
	const { member, doc } = found;
	const official = (await sectionsOf(db, doc.id)).map((s) => s.text).join('');
	const mine = await draftOf(db, doc.id, actorId);
	return {
		document: { id: doc.id, title: doc.title, version: doc.version },
		official,
		draft: mine ? { text: mine.text, baseVersion: mine.baseVersion, savedAt: mine.savedAt } : null,
		stale: mine !== null && mine.baseVersion !== doc.version,
		links: await linkTargets(db, actorId, member.organizationId)
	};
}

/**
 * Saves the actor's draft (insert or replace). `baseVersion` is the version the editor was opened on;
 * a NEW draft takes it as its base, an existing draft keeps its own base unless `rebase` is true (the
 * person looked at the newer version and saved again), then its base becomes the current version.
 * Refused: no doc:edit (NOT_FOUND), too big. No event.
 */
export async function saveDraft(
	db: Db,
	actorId: string,
	documentId: string,
	input: { text: string; baseVersion: number; rebase?: boolean },
	now: Date
): Promise<Done> {
	const found = await editable(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	const checked = checkText(input?.text);
	if ('problem' in checked) return checked;
	const { doc } = found;
	if (
		!Number.isInteger(input.baseVersion) ||
		input.baseVersion < 1 ||
		input.baseVersion > doc.version
	)
		return problem('Open the document again, then save.');
	await db.transaction(async (tx) => {
		// Under the lock, so two saves (or a save and a submit) take turns.
		const [now1] = await lockDocument(tx, doc.id);
		const mine = await draftOf(tx, doc.id, actorId);
		const baseVersion =
			mine && !input.rebase
				? mine.baseVersion
				: mine
					? (now1?.version ?? doc.version)
					: input.baseVersion;
		await tx
			.insert(draft)
			.values({
				documentId: doc.id,
				accountId: actorId,
				baseVersion,
				text: checked.text,
				savedAt: now
			})
			.onConflictDoUpdate({
				target: [draft.documentId, draft.accountId],
				set: { baseVersion, text: checked.text, savedAt: now }
			});
	});
	return { ok: true };
}

/** Deletes the actor's draft. Nothing to delete: ok. No event. */
export async function discardDraft(db: Db, actorId: string, documentId: string): Promise<Done> {
	const found = await editable(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	await db
		.delete(draft)
		.where(and(eq(draft.documentId, found.doc.id), eq(draft.accountId, actorId)));
	return { ok: true };
}

/**
 * What submitting the actor's draft would change, against the draft's OWN base version's sections when
 * that is still current; when stale, against the current sections with `stale: true`. Null when there is
 * no draft or no doc:edit.
 */
export async function reviewDraft(
	db: Db,
	actorId: string,
	documentId: string
): Promise<Review | null> {
	const found = await editable(db, actorId, documentId);
	if (!found) return null;
	const mine = await draftOf(db, found.doc.id, actorId);
	if (!mine) return null;
	const base = await sectionsOf(db, found.doc.id);
	return {
		baseVersion: mine.baseVersion,
		savedAt: mine.savedAt.toISOString(),
		changes: diffBlocks(base, mine.text),
		stale: mine.baseVersion !== found.doc.version
	};
}

/** True when `savedAt` (an ISO string the review form carried) is the moment this draft was last saved. */
function sameSave(savedAt: unknown, saved: Date): boolean {
	if (typeof savedAt !== 'string') return false;
	const at = new Date(savedAt).getTime();
	return Number.isFinite(at) && at === saved.getTime();
}

/** The draft's blocks in order, each as the official section it keeps (id) or a new one (null). */
function arrange(base: { id: string; text: string }[], changes: Change[]) {
	const removed = new Set<string>();
	const edited = new Map<string, string>();
	const moved = new Set<string>();
	for (const c of changes) {
		if (c.type === 'remove') removed.add(c.id);
		else if (c.type === 'edit') edited.set(c.id, c.after);
		else if (c.type === 'move') moved.add(c.id);
	}
	const kept = base.filter((b) => !removed.has(b.id));
	const placed = new Map<number, { id: string | null; text: string }>();
	for (const c of changes) {
		if (c.type === 'add') placed.set(c.position, { id: null, text: c.text });
		if (c.type === 'move') {
			const b = kept.find((k) => k.id === c.id);
			if (b) placed.set(c.to, { id: b.id, text: edited.get(b.id) ?? b.text });
		}
	}
	const rest = kept
		.filter((b) => !moved.has(b.id))
		.map((b) => ({ id: b.id, text: edited.get(b.id) ?? b.text }));
	const out: { id: string | null; text: string }[] = [];
	let r = 0;
	for (let p = 0; p < rest.length + placed.size; p++) out.push(placed.get(p) ?? rest[r++]!);
	return out;
}

/**
 * Makes the actor's draft the official text. Needs a reason (trimmed, 1–500 characters: "Say why you
 * are making this change."), a draft, and `baseVersion` equal to both the draft's base and the
 * document's current version ("This document changed since you started. Look at the changes again."), and
 * `savedAt` (ISO string) equal to when the draft was last saved, else it changed since it was reviewed
 * ("Your draft changed since you looked at the changes. Look at them again.").
 * No changes (or only layoutOnly ones) → "Nothing has changed." In ONE record() call, under the document
 * row lock: apply the changes to `section` (edit → text and kind updated in place, same id; add → new id;
 * remove → deleted; then every position rewritten 0..n-1 to the draft's order), bump document.version,
 * delete the draft. Entries, all carrying documentId, organizationId, the reason and actorLabel: one per
 * change, 'section.edited' (before/after text), 'section.added' (after), 'section.removed' (before),
 * 'section.moved' (before/after: positions as text), each with its sectionId.
 */
export async function submitDraft(
	db: Db,
	actorId: string,
	documentId: string,
	input: { reason: string; baseVersion: number; savedAt: string },
	now: Date
): Promise<Done<{ version: number }> | Problem> {
	const found = await editable(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	const { member, doc } = found;
	const reason = (typeof input?.reason === 'string' ? input.reason : '').trim();
	if (reason === '' || reason.length > 500) return problem(NO_REASON);
	const mine = await draftOf(db, doc.id, actorId);
	if (!mine) return problem(NO_DRAFT);
	if (input.baseVersion !== mine.baseVersion || input.baseVersion !== doc.version)
		return problem(STALE);
	if (!sameSave(input.savedAt, mine.savedAt)) return problem(DRAFT_MOVED);
	const checked = checkText(mine.text);
	if ('problem' in checked) return checked;

	const base = await sectionsOf(db, doc.id);
	const changes = diffBlocks(base, checked.text);
	if (changes.every((c) => c.type === 'edit' && c.layoutOnly)) return problem(NO_CHANGE);

	const target = splitBlocks(checked.text);
	const order = arrange(base, changes);
	if (
		order.length !== target.length ||
		order.some((o, i) => o.text !== target[i]!.text) ||
		applyChanges(base, changes).join('') !== checked.text
	)
		throw new Error('The changes do not give back the draft.');
	const added = new Map<number, string>(); // draft position -> new section id
	order.forEach((o, i) => {
		if (o.id === null) added.set(i, randomUUID());
	});

	const note = (
		type: string,
		sectionId: string,
		before: string | null,
		after: string | null
	): NewEvent => ({
		documentId: doc.id,
		organizationId: member.organizationId,
		sectionId,
		type,
		actorLabel: member.label,
		viaAgent: false,
		at: now,
		before,
		after,
		reason
	});
	const events = changes.map((c) =>
		c.type === 'edit'
			? note('section.edited', c.id, c.before, c.after)
			: c.type === 'add'
				? note('section.added', added.get(c.position)!, null, c.text)
				: c.type === 'remove'
					? note('section.removed', c.id, c.before, null)
					: note('section.moved', c.id, String(c.from), String(c.to))
	);

	const version = doc.version + 1;
	try {
		await record(db, events, async (tx) => {
			// Take the lock, then read again what was read before: another change may have got in first.
			const [now1] = await lockDocument(tx, doc.id);
			const again = await draftOf(tx, doc.id, actorId);
			if (!now1 || now1.version !== doc.version || !again || again.baseVersion !== mine.baseVersion)
				throw new Stop(problem(STALE));
			// Saved again (another tab) since it was reviewed: the person has not seen this text.
			if (again.text !== mine.text || !sameSave(input.savedAt, again.savedAt))
				throw new Stop(problem(DRAFT_MOVED));
			const current = await sectionsOf(tx, doc.id);
			if (
				current.length !== base.length ||
				current.some((s, i) => s.id !== base[i]!.id || s.text !== base[i]!.text)
			)
				throw new Stop(problem(STALE));

			for (const c of changes)
				if (c.type === 'remove') await tx.delete(section).where(eq(section.id, c.id));
			const before = new Map(base.map((b) => [b.id, b]));
			for (let position = 0; position < order.length; position++) {
				const o = order[position]!;
				const kind: BlockKind = target[position]!.kind;
				if (o.id === null) {
					await tx.insert(section).values({
						id: added.get(position)!,
						documentId: doc.id,
						position,
						kind,
						text: o.text
					});
					continue;
				}
				const was = before.get(o.id)!;
				if (was.position !== position || was.text !== o.text || was.kind !== kind)
					await tx
						.update(section)
						.set({ position, kind, text: o.text })
						.where(eq(section.id, o.id));
			}
			await tx.update(document).set({ version }).where(eq(document.id, doc.id));
			await tx.delete(draft).where(and(eq(draft.documentId, doc.id), eq(draft.accountId, actorId)));
		});
	} catch (error) {
		if (error instanceof Stop) return error.answer;
		if (uniqueViolation(error) || foreignKeyViolation(error)) return problem('Try again.');
		throw error;
	}
	return { ok: true, version };
}
