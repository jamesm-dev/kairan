/**
 * The team owner's own edits (ADR-0018 rules 4, 6 and 11): they change the official text of any document
 * of their team directly, with no draft and no round. This is the one power rule 11 of ADR-0013 gives
 * them beyond reading; their ordinary drafts still need doc:edit from a role.
 *
 * Only the owner of the document's OWN team, looked up here on every call: anyone else, another team's
 * owner included, gets the same answer as for a document that does not exist.
 *
 * Each edit is one record() call: a 'document.owner_edited' entry, then one entry per changed step as for
 * any change, all with the owner's label, the moment and the reason. Nobody else's draft is touched: it
 * keeps its text and its base version, so its author is told the document changed.
 */
import { and, eq } from 'drizzle-orm';
import { linkTargets } from '#lib/server/access/index.ts';
import { record } from '#lib/server/db/record.ts';
import { document } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import {
	foreignKeyViolation,
	isId,
	memberOf,
	NOT_FOUND,
	problem,
	uniqueViolation,
	type Problem
} from '#lib/server/team/index.ts';
import { checkText, type LinkTarget } from './index.ts';
import { lockDocument, rewrite, sectionsOf, STALE, Stop } from './rewrite.ts';

/** The entry that marks an action in the record as the owner's own edit. */
export const OWNER_EDITED = 'document.owner_edited';
/** What the record says when the owner gives no reason. */
export const NO_REASON_GIVEN = 'Edited directly by the owner';
const MAX_REASON = 500;
const MOVED_ON =
	'This document changed while you were editing. Saving again puts your text in place of what changed.';

export type OwnerEditor = {
	/** The official text now, and the version it is. */
	text: string;
	version: number;
	/** Readable documents of the team, this one included, by title (for preview links and `[[`). */
	links: LinkTarget[];
};

/** The actor's membership and the document, when they own the team the document belongs to. */
async function owned(db: Db, actorId: string, documentId: unknown) {
	const member = await memberOf(db, actorId);
	if (!member?.isOwner || !isId(documentId)) return null;
	const [doc] = await db
		.select({ id: document.id, version: document.version })
		.from(document)
		.where(and(eq(document.id, documentId), eq(document.organizationId, member.organizationId)));
	return doc ? { member, doc } : null;
}

/** What the document's page needs to be edited in place. Null for everyone but its team's owner. */
export async function openOwnerEditor(
	db: Db,
	actorId: string,
	documentId: string
): Promise<OwnerEditor | null> {
	const found = await owned(db, actorId, documentId);
	if (!found) return null;
	return {
		text: (await sectionsOf(db, found.doc.id)).map((s) => s.text).join(''),
		version: found.doc.version,
		links: await linkTargets(db, actorId, found.member.organizationId)
	};
}

/**
 * Makes `text` the official text at once. `baseVersion` is the version the owner was editing; when the
 * document has moved on since, nothing is written and the answer carries the version it is at now, for
 * the owner to save over knowingly. The reason is optional, at most 500 characters.
 */
export async function ownerEdit(
	db: Db,
	actorId: string,
	documentId: string,
	input: { text: string; baseVersion: number; reason?: string },
	now: Date
): Promise<{ ok: true; version: number } | (Problem & { version?: number })> {
	const found = await owned(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	const { member, doc } = found;
	const typed = (typeof input?.reason === 'string' ? input.reason : '').trim();
	if (typed.length > MAX_REASON)
		return problem(`Keep the reason under ${MAX_REASON} characters, or leave it empty.`);
	const checked = checkText(input?.text);
	if ('problem' in checked) return checked;
	if (input.baseVersion !== doc.version) return { ...problem(MOVED_ON), version: doc.version };

	const by = {
		organizationId: member.organizationId,
		actorLabel: member.label,
		reason: typed || NO_REASON_GIVEN,
		at: now
	};
	const change = rewrite(doc, await sectionsOf(db, doc.id), checked.text, by);
	if (!change) return problem('Nothing has changed.');
	try {
		await record(
			db,
			[{ ...by, documentId: doc.id, type: OWNER_EDITED, viaAgent: false }, ...change.events],
			async (tx) => {
				// Take the lock, then ask again: another change, or a new owner, may have got in first.
				const [locked] = await lockDocument(tx, doc.id);
				if (!locked || !(await owned(tx, actorId, doc.id))) throw new Stop(problem(NOT_FOUND));
				if (locked.version !== doc.version) throw new Stop(problem(STALE));
				await change.write(tx);
			}
		);
	} catch (error) {
		if (error instanceof Stop) {
			if (error.answer.problem !== STALE) return error.answer;
			const again = await owned(db, actorId, doc.id);
			return again ? { ...problem(MOVED_ON), version: again.doc.version } : problem(NOT_FOUND);
		}
		if (uniqueViolation(error) || foreignKeyViolation(error)) return problem('Try again.');
		throw error;
	}
	return { ok: true, version: change.version };
}
