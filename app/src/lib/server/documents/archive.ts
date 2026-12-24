/**
 * Archiving a document and bringing it back (epic "Accounts And Document Access", TSK-20EB87). Someone
 * holding doc:read and doc:delete on the document does either; nobody else does, the team owner included unless a
 * role of theirs holds it. An archived document keeps its text, its record and its places: it only
 * leaves every list, and every way of changing it is closed until it is brought back. It still opens
 * at its address for the people who could read it.
 *
 * Each is one record() call with one entry, carrying the actor's label, the moment passed in and the
 * reason if one was given. Refused: no entry, no change, and the same answer for a document that does
 * not exist, is not the actor's team's, or one they do not hold both doc:read and doc:delete on.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { permissionsOn } from '#lib/server/access/index.ts';
import { record } from '#lib/server/db/record.ts';
import { document, documentLink, submission } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { Stop } from '#lib/server/editor/rewrite.ts';
import { SOLO_LABEL } from '#lib/server/editor/titles.ts';
import { LINK_OFF } from '#lib/server/links/index.ts';
import { advanceDocument } from '#lib/server/rounds/index.ts';
import { isId, memberOf, NOT_FOUND, problem, type Done } from '#lib/server/team/index.ts';

export const ARCHIVED = 'document.archived';
export const RESTORED = 'document.restored';
const MAX_REASON = 500;
export const WAITING =
	'A change to this document is waiting for approval. Let it be agreed to, or sent back, before archiving.';
const ALREADY_ARCHIVED = 'This document is already archived.';
const NOT_ARCHIVED = 'This document is not archived.';

/**
 * The actor's membership and the document, when it is in their team and they hold doc:read and doc:delete on it.
 * `member` is null for their own solo document (ADR-0044), which has no team.
 */
async function held(db: Db, actorId: string, documentId: unknown) {
	if (!isId(documentId)) return null;
	const [row] = await db
		.select({
			id: document.id,
			archivedAt: document.archivedAt,
			organizationId: document.organizationId,
			ownerAccountId: document.ownerAccountId
		})
		.from(document)
		.where(eq(document.id, documentId));
	if (!row) return null;
	const doc = { id: row.id, archivedAt: row.archivedAt };
	const solo = row.organizationId === null && row.ownerAccountId === actorId;
	const member = solo ? null : await memberOf(db, actorId);
	if (!solo && (!member || member.organizationId !== row.organizationId)) return null;
	// The rule the Archived list uses (documentIdsWith): read and delete both.
	const perms = await permissionsOn(db, actorId, doc.id);
	if (!perms.has('doc:read') || !perms.has('doc:delete')) return null;
	return { member, doc };
}

/** The reason, trimmed: null when none was given, a problem when it is too long. */
function reasonOf(value: unknown): { reason: string | null } | { problem: string } {
	const typed = (typeof value === 'string' ? value : '').trim();
	if (typed.length > MAX_REASON)
		return { problem: `Keep the reason under ${MAX_REASON} characters, or leave it empty.` };
	return { reason: typed || null };
}

const waiting = (db: Db, documentId: string) =>
	db.$count(
		submission,
		and(eq(submission.documentId, documentId), eq(submission.status, 'waiting'))
	);

async function change(
	db: Db,
	actorId: string,
	documentId: string,
	input: { reason?: string } | undefined,
	now: Date,
	archive: boolean
): Promise<Done> {
	let found = await held(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	const typed = reasonOf(input?.reason);
	if ('problem' in typed) return problem(typed.problem);
	if (archive) {
		// A change whose time was up before this comes first: it may leave nothing waiting.
		if (found.member && (await advanceDocument(db, found.doc.id, now)) > 0) {
			found = await held(db, actorId, documentId);
			if (!found) return problem(NOT_FOUND);
		}
		if (found.doc.archivedAt) return problem(ALREADY_ARCHIVED);
		if ((await waiting(db, found.doc.id)) > 0) return problem(WAITING);
	} else if (!found.doc.archivedAt) return problem(NOT_ARCHIVED);

	const { member, doc } = found;
	// Set inside the transaction, read by the entries written with it.
	let linkStopped = false;
	try {
		await record(
			db,
			() => [
				{
					documentId: doc.id,
					organizationId: member?.organizationId ?? null,
					type: archive ? ARCHIVED : RESTORED,
					actorLabel: member?.label ?? SOLO_LABEL,
					viaAgent: false,
					at: now,
					reason: typed.reason
				},
				...(linkStopped
					? [
							{
								documentId: doc.id,
								organizationId: null,
								type: LINK_OFF,
								actorLabel: SOLO_LABEL,
								viaAgent: false,
								at: now,
								reason: 'The document was archived.'
							}
						]
					: [])
			],
			async (tx) => {
				// Under the document's row lock, ask again: another person may have got in first.
				await tx
					.select({ id: document.id })
					.from(document)
					.where(eq(document.id, doc.id))
					.for('update');
				const again = await held(tx, actorId, doc.id);
				if (!again) throw new Stop(problem(NOT_FOUND));
				if (archive) {
					if (again.doc.archivedAt) throw new Stop(problem(ALREADY_ARCHIVED));
					if ((await waiting(tx, doc.id)) > 0) throw new Stop(problem(WAITING));
				} else if (!again.doc.archivedAt) throw new Stop(problem(NOT_ARCHIVED));
				await tx
					.update(document)
					.set({ archivedAt: archive ? now : null })
					.where(eq(document.id, doc.id));
				// A solo document's public link stops with the archive (ADR-0049 rule 7): bringing the document
				// back does not open it to the public again, its owner turns a new link on if they want one.
				if (archive) {
					const stopped = await tx
						.update(documentLink)
						.set({ stoppedAt: now })
						.where(and(eq(documentLink.documentId, doc.id), isNull(documentLink.stoppedAt)))
						.returning({ id: documentLink.id });
					linkStopped = stopped.length > 0;
				}
			}
		);
	} catch (error) {
		if (error instanceof Stop) return error.answer;
		throw error;
	}
	return { ok: true };
}

/** Takes the document out of every list and closes it to changes. The reason is optional, at most 500 characters. */
export function archiveDocument(
	db: Db,
	actorId: string,
	documentId: string,
	input: { reason?: string } | undefined,
	now: Date
): Promise<Done> {
	return change(db, actorId, documentId, input, now, true);
}

/** Brings an archived document back, with the same text and record, into every list. */
export function restoreDocument(
	db: Db,
	actorId: string,
	documentId: string,
	input: { reason?: string } | undefined,
	now: Date
): Promise<Done> {
	return change(db, actorId, documentId, input, now, false);
}
