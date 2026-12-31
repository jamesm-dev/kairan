/**
 * Keeping approved text honest over time (ADR-0038 rules 5 to 8). Every section has a last-reviewed time;
 * the scheduled job asks one person per section that is past its document's window; the asked person, or
 * anyone who may edit the document, confirms it; and the document's creator, owner or team owner sets the
 * window. Nothing here uses the AI.
 *
 * Rules every function here keeps:
 * - Whoever reads or acts is looked up on every call and asked of `#lib/server/access`. Someone who may not
 *   read the document, or may not do this, gets NOT_FOUND, as for one that does not exist, and nothing is written.
 * - Each change is one `record()` call made holding the document's row lock.
 * - Time is a value passed in. An ask stays open while the section's reviewed time is not after the time it
 *   was asked, so a confirmation stamps the section strictly after its newest ask (one millisecond after it, when the
 *   clocks are equal) and always closes it.
 */
import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import {
	FRESH_WINDOWS,
	isDue,
	isFreshWindow,
	maySetWindow,
	whoToAsk,
	windowWords
} from '#lib/freshness.ts';
import { effectiveOwner } from '#lib/owners.ts';
import { permissionsOn } from '#lib/server/access/index.ts';
import { asKairan } from '#lib/server/agents/acting.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import {
	account,
	document,
	freshnessAsk,
	membership,
	organization,
	section
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { lastEditorOf } from '#lib/server/documents/last-editor.ts';
import { lockDocument, Stop } from '#lib/server/editor/rewrite.ts';
import { standingOn } from '#lib/server/rounds/clash.ts';
import {
	DOCUMENT_FRESHNESS,
	SECTION_CONFIRMED,
	SECTION_FRESHNESS_ASKED
} from '#lib/server/rounds/events.ts';
import { reader } from '#lib/server/rounds/index.ts';
import { isId, memberOf, NOT_FOUND, problem, type Done } from '#lib/server/team/index.ts';

/** How many sections one run of the job asks about, and how many documents they may be in: well inside Netlify's 30 seconds. */
export const MAX_ASKED_SECTIONS = 100;
export const MAX_ASKED_DOCUMENTS = 25;
/** The longest note a confirmation takes, and the most sections one confirmation names. */
export const MAX_NOTE = 500;
export const MAX_CONFIRMED = 200;
/** The most sections the Fresh page lists. */
const LISTED = 200;

/** Thrown inside a write that finds nothing to change: it writes nothing and the answer is ok. */
class Unchanged extends Error {}

const KAIRAN = 'Kairan';
const DAY_MS = 24 * 60 * 60 * 1000;
const PICK = 'Pick one of the times in the list.';

/** The sections of a document that are past its window at `now` and have no open ask: the SQL form of `isDue`. */
const lapsed = (now: Date) =>
	and(
		sql`${document.archivedAt} is null`,
		sql`${section.reviewedAt} <= ${now.toISOString()}::timestamptz - (${document.freshDays} * interval '1 day')`,
		sql`not exists (select 1 from ${freshnessAsk} where ${freshnessAsk.sectionId} = ${section.id} and ${freshnessAsk.askedAt} >= ${section.reviewedAt})`
	);

/** What a document says about who decides on it, from the database on each call. */
async function standing(db: Db, documentId: string) {
	const [row] = await db
		.select({
			id: document.id,
			title: document.title,
			organizationId: document.organizationId,
			ownerAccountId: document.ownerAccountId,
			signOff: document.signOff,
			freshDays: document.freshDays,
			archivedAt: document.archivedAt,
			teamOwnerId: organization.ownerAccountId
		})
		.from(document)
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(eq(document.id, documentId));
	if (!row?.organizationId) return null;
	const ownerCanRead =
		row.ownerAccountId !== null &&
		(await permissionsOn(db, row.ownerAccountId, documentId)).has('doc:read');
	return {
		...row,
		organizationId: row.organizationId,
		effective: effectiveOwner(
			{ ownerAccountId: row.ownerAccountId, signOff: row.signOff },
			ownerCanRead,
			row.teamOwnerId
		)
	};
}

/**
 * The scheduled job's part (ADR-0038 rule 7): for each document of a team, asks one person about each
 * section past its window that nobody has been asked about since it was last reviewed. The person is the
 * last editor while they can still edit, else the document's effective owner, else the team owner. One
 * `record()` per document per run, with one quiet entry per section and the asks written beside it. At
 * most MAX_ASKED_SECTIONS sections in at most MAX_ASKED_DOCUMENTS documents per run, the longest-lapsed
 * first; the rest wait for the next run. A document that fails does not stop the others; the first
 * failure is thrown at the end. Returns how many sections were asked about.
 */
export async function askDue(
	db: Db,
	now: Date,
	cap: { sections?: number; documents?: number } = {}
): Promise<number> {
	const maxSections = cap.sections ?? MAX_ASKED_SECTIONS;
	const maxDocuments = cap.documents ?? MAX_ASKED_DOCUMENTS;
	const due = await db
		.select({ id: section.id, documentId: section.documentId })
		.from(section)
		.innerJoin(document, eq(document.id, section.documentId))
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(
			and(
				// A team whose owner has gone has nobody to ask last: it must not stall the others.
				sql`exists (select 1 from ${membership} inner join ${account} on ${account.id} = ${membership.accountId} where ${membership.accountId} = ${organization.ownerAccountId} and ${membership.organizationId} = ${organization.id} and ${membership.removedAt} is null and ${account.deletedAt} is null)`,
				lapsed(now)
			)
		)
		.orderBy(asc(section.reviewedAt), asc(section.id))
		.limit(maxSections);
	const byDocument = new Map<string, string[]>();
	for (const s of due)
		byDocument.set(s.documentId, [...(byDocument.get(s.documentId) ?? []), s.id]);

	let asked = 0;
	let first: { reason: unknown } | null = null;
	for (const [documentId, sectionIds] of [...byDocument].slice(0, maxDocuments)) {
		try {
			asked += await askAbout(db, documentId, sectionIds, now);
		} catch (reason) {
			first ??= { reason };
		}
	}
	if (first) throw first.reason;
	return asked;
}

/** Asks about these sections of one document, in one record(); the number asked. */
async function askAbout(
	db: Db,
	documentId: string,
	sectionIds: string[],
	now: Date
): Promise<number> {
	const doc = await standing(db, documentId);
	if (!doc) return 0;
	const editing = new Map<string, boolean>();
	const canEdit = async (accountId: string) => {
		if (!editing.has(accountId))
			editing.set(accountId, (await permissionsOn(db, accountId, documentId)).has('doc:edit'));
		return editing.get(accountId)!;
	};
	const labels = new Map<string, string | null>();
	const labelOf = async (accountId: string) => {
		if (!labels.has(accountId))
			labels.set(accountId, (await memberOf(db, accountId))?.label ?? null);
		return labels.get(accountId)!;
	};
	const asking: { sectionId: string; accountId: string; label: string }[] = [];
	for (const sectionId of sectionIds) {
		const last = await lastEditorOf(db, documentId, doc.organizationId, sectionId, {
			wordsOnly: true
		});
		const lastEditorId = last?.accountId ?? null;
		const who = whoToAsk({
			lastEditorId,
			lastEditorCanEdit: lastEditorId !== null && (await canEdit(lastEditorId)),
			effective: doc.effective,
			teamOwnerId: doc.teamOwnerId
		});
		const label = await labelOf(who);
		// Somebody who is no longer in the team cannot be asked; the next run tries again.
		if (label !== null) asking.push({ sectionId, accountId: who, label });
	}
	if (asking.length === 0) return 0;

	let written: typeof asking = [];
	try {
		await asKairan(() =>
			record(
				db,
				() =>
					written.map((a): NewEvent => ({
						documentId,
						organizationId: doc.organizationId,
						sectionId: a.sectionId,
						type: SECTION_FRESHNESS_ASKED,
						actorLabel: KAIRAN,
						viaAgent: false,
						at: now,
						after: a.label
					})),
				async (tx) => {
					await lockDocument(tx, documentId);
					// Another run may have asked since: only what is still due and unasked is asked now.
					const still = new Set(
						(
							await tx
								.select({ id: section.id })
								.from(section)
								.innerJoin(document, eq(document.id, section.documentId))
								.where(
									and(
										eq(section.documentId, documentId),
										inArray(section.id, sectionIds),
										lapsed(now)
									)
								)
						).map((s) => s.id)
					);
					written = asking.filter((a) => still.has(a.sectionId));
					if (written.length === 0) throw new Stop(problem('Nothing left to ask.'));
					await tx.insert(freshnessAsk).values(
						written.map((a) => ({
							documentId,
							organizationId: doc.organizationId,
							sectionId: a.sectionId,
							accountId: a.accountId,
							askedAt: now
						}))
					);
				}
			)
		);
	} catch (error) {
		if (error instanceof Stop) return 0;
		throw error;
	}
	return written.length;
}

/**
 * Sets how long a section of the document stays fresh (ADR-0038 rule 6). The creator (while they can read it),
 * the document's effective owner and the team owner may; anyone else gets NOT_FOUND and nothing is written.
 * The new window is one of FRESH_WINDOWS, in days. One entry says the old window and the new.
 */
export async function setFreshness(
	db: Db,
	actorId: string,
	documentId: string,
	days: unknown,
	now: Date
): Promise<Done> {
	const seen = await reader(db, actorId, documentId);
	if (!seen) return problem(NOT_FOUND);
	const doc = await standing(db, documentId);
	if (!doc) return problem(NOT_FOUND);
	const who = await standingOn(db, documentId, actorId);
	if (
		!maySetWindow({
			accountId: actorId,
			creatorId: who.creator ? actorId : null,
			canRead: true,
			effective: doc.effective,
			teamOwnerId: doc.teamOwnerId
		})
	)
		return problem(NOT_FOUND);
	if (!isFreshWindow(days)) return problem(PICK);
	if (doc.archivedAt) return problem(NOT_FOUND);
	if (days === doc.freshDays) return { ok: true };
	// The window is read again holding the lock, so two saves at once record what each really changed.
	let was = doc.freshDays;
	try {
		await record(
			db,
			() => [
				{
					documentId,
					organizationId: doc.organizationId,
					type: DOCUMENT_FRESHNESS,
					actorLabel: seen.member.label,
					viaAgent: false,
					at: now,
					before: windowWords(was),
					after: windowWords(days)
				}
			],
			async (tx) => {
				await lockDocument(tx, documentId);
				const [held] = await tx
					.select({ freshDays: document.freshDays, archivedAt: document.archivedAt })
					.from(document)
					.where(eq(document.id, documentId));
				if (!held || held.archivedAt) throw new Stop(problem(NOT_FOUND));
				if (held.freshDays === days) throw new Unchanged();
				was = held.freshDays;
				await tx.update(document).set({ freshDays: days }).where(eq(document.id, documentId));
			}
		);
	} catch (error) {
		if (error instanceof Unchanged) return { ok: true };
		if (error instanceof Stop) return error.answer;
		throw error;
	}
	return { ok: true };
}

/**
 * The open asks of a document: for each section, the newest ask while the section's review is not after it.
 * Driven from the document's sections and the (section_id, asked_at) index; only open asks come back.
 */
async function openAsks(db: Db, documentId: string) {
	const rows = await db
		.select({
			sectionId: freshnessAsk.sectionId,
			accountId: freshnessAsk.accountId,
			askedAt: freshnessAsk.askedAt,
			label: membership.label
		})
		.from(section)
		.innerJoin(
			freshnessAsk,
			and(eq(freshnessAsk.sectionId, section.id), gte(freshnessAsk.askedAt, section.reviewedAt))
		)
		.innerJoin(
			membership,
			and(
				eq(membership.accountId, freshnessAsk.accountId),
				eq(membership.organizationId, freshnessAsk.organizationId)
			)
		)
		.where(eq(section.documentId, documentId))
		.orderBy(asc(freshnessAsk.askedAt), asc(freshnessAsk.id));
	const open = new Map<string, (typeof rows)[number]>();
	for (const r of rows) open.set(r.sectionId, r);
	return open;
}

export type FreshSection = {
	id: string;
	/** The step's own Markdown, trimmed: shown as plain text. */
	text: string;
	reviewedAt: Date;
	/** Whole days since it was last reviewed. */
	days: number;
	due: boolean;
	/** The person asked about it and when, while the ask is open. */
	asked: { label: string; at: Date; you: boolean } | null;
	/** The reader may confirm it: they are the asked person, or hold doc:edit. */
	mayConfirm: boolean;
};

export type FreshPage = {
	id: string;
	title: string;
	freshDays: number;
	windows: readonly number[];
	/** The reader may change the window. */
	maySetWindow: boolean;
	/** The reader holds doc:edit, so they may open their draft to update a section. */
	mayEdit: boolean;
	sections: FreshSection[];
};

/**
 * What the Fresh page shows: the sections past their window or asked about, the longest unreviewed first.
 * Null when the reader may not read the document, or it has no team.
 */
export async function asksFor(
	db: Db,
	actorId: string,
	documentId: string,
	now: Date
): Promise<FreshPage | null> {
	const seen = await reader(db, actorId, documentId);
	if (!seen) return null;
	const doc = await standing(db, documentId);
	// Nothing to confirm or set on an archived document: it is not offered at all.
	if (!doc || doc.archivedAt) return null;
	const who = await standingOn(db, documentId, actorId);
	const mayEdit = seen.permissions.has('doc:edit');
	const open = await openAsks(db, documentId);
	const rows = await db
		.select({ id: section.id, text: section.text, reviewedAt: section.reviewedAt })
		.from(section)
		.where(eq(section.documentId, documentId))
		.orderBy(asc(section.reviewedAt), asc(section.position));
	const sections: FreshSection[] = [];
	for (const r of rows) {
		const due = isDue(r.reviewedAt, doc.freshDays, now);
		const ask = open.get(r.id);
		if (!due && !ask) continue;
		sections.push({
			id: r.id,
			text: r.text.trim().slice(0, 300),
			reviewedAt: r.reviewedAt,
			days: Math.max(0, Math.floor((now.getTime() - r.reviewedAt.getTime()) / DAY_MS)),
			due,
			asked: ask ? { label: ask.label, at: ask.askedAt, you: ask.accountId === actorId } : null,
			mayConfirm: mayEdit || ask?.accountId === actorId
		});
		if (sections.length >= LISTED) break;
	}
	return {
		id: documentId,
		title: doc.title,
		freshDays: doc.freshDays,
		windows: FRESH_WINDOWS,
		maySetWindow: maySetWindow({
			accountId: actorId,
			creatorId: who.creator ? actorId : null,
			canRead: true,
			effective: doc.effective,
			teamOwnerId: doc.teamOwnerId
		}),
		mayEdit,
		sections
	};
}

/**
 * Says that these sections are still right as they stand (ADR-0038 rule 8): they count as reviewed at `now`,
 * and any open ask about them closes. The asked person may, while they can still read the document, and so
 * may anyone holding doc:edit on it; for any other section the answer is NOT_FOUND and nothing is written.
 * `note` is optional, at most MAX_NOTE characters, and goes in each entry. The section's reviewed time is `now`, or
 * one millisecond after the newest ask when that is not earlier than `now`, so the ask always closes.
 */
export async function confirmSections(
	db: Db,
	actorId: string,
	documentId: string,
	input: { sectionIds: unknown; note?: unknown },
	now: Date
): Promise<Done> {
	const seen = await reader(db, actorId, documentId);
	if (!seen) return problem(NOT_FOUND);
	const doc = await standing(db, documentId);
	if (!doc || doc.archivedAt) return problem(NOT_FOUND);
	const ids = Array.isArray(input?.sectionIds) ? input.sectionIds : [];
	const sectionIds = [...new Set(ids)];
	if (sectionIds.length === 0 || sectionIds.length > MAX_CONFIRMED || !sectionIds.every(isId))
		return problem(NOT_FOUND);
	const note = typeof input.note === 'string' ? input.note.trim() : '';
	if (note.length > MAX_NOTE) return problem(`Keep the note to ${MAX_NOTE} characters or fewer.`);

	const mine = seen.permissions.has('doc:edit') ? null : await openAsks(db, documentId);
	if (mine && !sectionIds.every((id) => mine.get(id)?.accountId === actorId))
		return problem(NOT_FOUND);

	try {
		await record(
			db,
			() =>
				sectionIds.map((sectionId): NewEvent => ({
					documentId,
					organizationId: doc.organizationId,
					sectionId,
					type: SECTION_CONFIRMED,
					actorLabel: seen.member.label,
					viaAgent: false,
					at: now,
					reason: note === '' ? null : note
				})),
			async (tx) => {
				await lockDocument(tx, documentId);
				const [held] = await tx
					.select({ archivedAt: document.archivedAt })
					.from(document)
					.where(eq(document.id, documentId));
				if (!held || held.archivedAt) throw new Stop(problem(NOT_FOUND));
				const found = await tx
					.select({ id: section.id })
					.from(section)
					.where(and(eq(section.documentId, documentId), inArray(section.id, sectionIds)));
				if (found.length !== sectionIds.length) throw new Stop(problem(NOT_FOUND));
				// Strictly after the newest ask, so a confirmation within the same millisecond still closes it.
				const newest = await tx
					.select({
						sectionId: freshnessAsk.sectionId,
						at: sql`max(${freshnessAsk.askedAt})`.mapWith(freshnessAsk.askedAt)
					})
					.from(freshnessAsk)
					.where(inArray(freshnessAsk.sectionId, sectionIds))
					.groupBy(freshnessAsk.sectionId);
				const askedAt = new Map(newest.map((n) => [n.sectionId, n.at.getTime()]));
				for (const id of sectionIds) {
					const asked = askedAt.get(id);
					const reviewedAt =
						asked !== undefined && asked >= now.getTime() ? new Date(asked + 1) : now;
					await tx.update(section).set({ reviewedAt }).where(eq(section.id, id));
				}
			}
		);
	} catch (error) {
		if (error instanceof Stop) return error.answer;
		throw error;
	}
	return { ok: true };
}
