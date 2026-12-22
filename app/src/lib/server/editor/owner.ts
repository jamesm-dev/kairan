/**
 * The team owner's own edits (ADR-0018 rules 4, 6, 11 and 12): they change the official text and the
 * title of any document of their team directly, with no draft and no round. This is the one power rule 11 of ADR-0013 gives
 * them beyond reading; their ordinary drafts still need doc:edit from a role.
 *
 * Only the owner of the document's OWN team, looked up here on every call: anyone else, another team's
 * owner included, gets the same answer as for a document that does not exist.
 *
 * Each edit is one record() call: a 'document.owner_edited' entry, then 'document.renamed' for a new title
 * and one entry per changed step as for any change, all with the owner's label, the moment and the reason. Nobody else's draft is touched: it
 * keeps its text and its base version, so its author is told the document changed. Nor is any waiting
 * change: one that changes a step the owner changed goes back to its author when its round closes.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { validateTitle } from '#lib/documents/markdown/index.ts';
import { can, linkTargets } from '#lib/server/access/index.ts';
import { asChangesFromEvents } from '#lib/server/checks/changes.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { record } from '#lib/server/db/record.ts';
import { document } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ownerWait } from '#lib/server/documents/owner.ts';
import { collided } from '#lib/server/errors.ts';
import { advanceDocument, submitForAgreement } from '#lib/server/rounds/index.ts';
import { enqueueDirectCheck } from '#lib/server/rounds/pass.ts';
import {
	foreignKeyViolation,
	isId,
	memberOf,
	NOT_FOUND,
	problem,
	uniqueViolation,
	type Problem
} from '#lib/server/team/index.ts';
import type { LinkTarget } from './index.ts';
import { lockDocument, rewrite, sectionsOf, STALE, Stop } from './rewrite.ts';
import { checkText } from './text.ts';
import { RENAMED, SOLO_LABEL, soloTitleTaken, titleTaken } from './titles.ts';

/** The entry that marks an action in the record as the owner's own edit. */
export const OWNER_EDITED = 'document.owner_edited';
/** What the record says when the owner gives no reason. */
export const NO_REASON_GIVEN = 'Edited directly by the owner';
/** ... and for a change that waits for the document's owner instead (ADR-0037 rule 3). */
const NO_REASON_WAITING = 'Edited by the team owner';
const MAX_REASON = 500;
const MOVED_ON =
	'This document changed while you were editing. Saving again puts your text in place of what changed.';

export type OwnerEditor = {
	/** The official text and title now, and the version the text is. */
	text: string;
	title: string;
	version: number;
	/** Readable documents of the team, this one included, by title (for preview links and `[[`). */
	links: LinkTarget[];
};

/**
 * The actor's membership and the document, when they own the team it belongs to and it is in use; or, with `member`
 * null, when it is their own solo document (ADR-0044 rule 6), which has no team and which they alone change.
 */
async function owned(db: Db, actorId: string, documentId: unknown) {
	if (!isId(documentId) || !isId(actorId)) return null;
	const pick = {
		id: document.id,
		title: document.title,
		version: document.version,
		archivedAt: document.archivedAt
	};
	const [own] = await db
		.select(pick)
		.from(document)
		.where(
			and(
				eq(document.id, documentId),
				isNull(document.organizationId),
				eq(document.ownerAccountId, actorId)
			)
		);
	if (own) {
		// An archived document is read-only, for its owner too, until it is brought back.
		const ok = !own.archivedAt && (await can(db, actorId, own.id, 'doc:edit'));
		return ok ? { member: null, doc: own } : null;
	}
	const member = await memberOf(db, actorId);
	if (!member?.isOwner) return null;
	const [doc] = await db
		.select(pick)
		.from(document)
		.where(and(eq(document.id, documentId), eq(document.organizationId, member.organizationId)));
	return doc && !doc.archivedAt ? { member, doc } : null;
}

/** What the document's page needs to be edited in place. Null for everyone but its team's owner. */
export async function openOwnerEditor(
	db: Db,
	actorId: string,
	documentId: string
): Promise<OwnerEditor | null> {
	const found = await owned(db, actorId, documentId);
	if (!found) return null;
	const text = (await sectionsOf(db, found.doc.id)).map((s) => s.text).join('');
	return {
		text,
		title: found.doc.title,
		version: found.doc.version,
		links: await linkTargets(db, actorId, found.member?.organizationId ?? null, text)
	};
}

/**
 * Makes `text` the official text, and `title` the title, at once. `baseVersion` and `baseTitle` are what
 * the owner was editing; when either has moved on since, nothing is written and the answer carries what
 * they are now, for the owner to save over knowingly. A new title leaves the version alone: the version
 * is the text's, and nobody's draft of the text is out of date because of it. Without `title` the title
 * stays. The reason is optional, at most 500 characters.
 */
export async function ownerEdit(
	db: Db,
	actorId: string,
	documentId: string,
	input: {
		text: string;
		baseVersion: number;
		title?: string;
		baseTitle?: string;
		reason?: string;
	},
	now: Date
): Promise<
	{ ok: true; version: number; waiting?: true } | (Problem & { version?: number; title?: string })
> {
	let found = await owned(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	// A waiting change whose time was up before this edit comes before it in the record.
	if (found.member && (await advanceDocument(db, found.doc.id, now)) > 0) {
		found = await owned(db, actorId, documentId);
		if (!found) return problem(NOT_FOUND);
	}
	const { member, doc } = found;
	const typed = (typeof input?.reason === 'string' ? input.reason : '').trim();
	if (typed.length > MAX_REASON)
		return problem(`Keep the reason under ${MAX_REASON} characters, or leave it empty.`);
	const checked = checkText(input?.text);
	if ('problem' in checked) return checked;
	const movedOn = (at: typeof doc) => ({
		...problem(MOVED_ON),
		version: at.version,
		title: at.title
	});
	if (
		input.baseVersion !== doc.version ||
		(typeof input.baseTitle === 'string' && input.baseTitle !== doc.title)
	)
		return movedOn(doc);

	// Checked only when it changes: a title from before today's rules does not stop a fix to the text.
	let title = doc.title;
	if (typeof input.title === 'string' && input.title.trim() !== doc.title) {
		const titled = validateTitle(input.title);
		if (!titled.ok) return problem(titled.reasons.join(' '));
		title = titled.title;
	}
	const renamed = title !== doc.title;
	if (renamed) {
		const taken = member
			? await titleTaken(db, member.organizationId, title, doc.id)
			: await soloTitleTaken(db, actorId, title, doc.id);
		if (taken) return problem(taken);
	}

	const by = {
		organizationId: member?.organizationId ?? null,
		actorLabel: member?.label ?? SOLO_LABEL,
		reason: typed || NO_REASON_GIVEN,
		at: now
	};
	const base = await sectionsOf(db, doc.id);
	const change = rewrite(doc, base, checked.text, by);
	if (!change && !renamed) return problem('Nothing has changed.');
	// With owner sign-off on, the team owner's text waits for the document's owner unless they are it (ADR-0037
	// rule 3): no direct write to the sections. A new title is not a step and stays immediate.
	const waits = change && member ? await ownerWait(db, doc.id, actorId) : null;
	const edit = waits ? null : change;
	const entry = { ...by, documentId: doc.id, viaAgent: false };
	try {
		// A save that renames and waits for the owner is ONE record, made by submitForAgreement below.
		if (edit || (renamed && !waits))
			await record(
				db,
				[
					// A solo document's owner is no team owner: its entries say only what changed.
					...(member ? [{ ...entry, type: OWNER_EDITED }] : []),
					...(renamed ? [{ ...entry, type: RENAMED, before: doc.title, after: title }] : []),
					...(edit?.events ?? [])
				],
				async (tx) => {
					// Take the lock, then ask again: another change, or a new owner, may have got in first.
					const [locked] = await lockDocument(tx, doc.id);
					if (!locked || !(await owned(tx, actorId, doc.id))) throw new Stop(problem(NOT_FOUND));
					if (locked.version !== doc.version || locked.title !== doc.title)
						throw new Stop(problem(STALE));
					if (renamed) await tx.update(document).set({ title }).where(eq(document.id, doc.id));
					// Signed off since it was looked at: nothing reaches the sections without the owner's yes.
					if (edit && member && (await ownerWait(tx, doc.id, actorId)))
						throw new Stop(problem('Try again.'));
					await edit?.write(tx);
					// Official at once, and checked all the same (ADR-0032 rule 1).
					if (edit)
						await enqueueDirectCheck(tx, {
							documentId: doc.id,
							// Null for a solo document: it is never checked.
							organizationId: member?.organizationId ?? null,
							version: edit.version,
							changes: asChangesFromEvents(
								edit.events,
								by.reason,
								(id) => base.find((b) => b.id === id)?.text ?? null
							),
							now
						});
				}
			);
		if (edit && member) void kick();
		if (waits && change && member) {
			await submitForAgreement(
				db,
				{
					member,
					accountId: actorId,
					document: doc,
					draft: { text: checked.text, submissionId: null },
					reason: typed || NO_REASON_WAITING,
					// The team owner's edit has no round: it waits for the document's owner at once.
					signOffNow: true
				},
				async (tx) => {
					const [locked] = await lockDocument(tx, doc.id);
					if (!locked || !(await owned(tx, actorId, doc.id))) throw new Stop(problem(NOT_FOUND));
					if (locked.version !== doc.version || locked.title !== doc.title)
						throw new Stop(problem(STALE));
					// The new title is made with the waiting text, in the same transaction, or not at all.
					if (renamed) await tx.update(document).set({ title }).where(eq(document.id, doc.id));
				},
				now,
				// Named for no change (null): they are the owner's edit of the title, not of the waiting text.
				renamed
					? [
							{ ...entry, type: OWNER_EDITED, submissionId: null },
							{ ...entry, type: RENAMED, before: doc.title, after: title, submissionId: null }
						]
					: []
			);
			return { ok: true, version: doc.version, waiting: true };
		}
	} catch (error) {
		if (error instanceof Stop) {
			if (error.answer.problem !== STALE) return error.answer;
			const again = await owned(db, actorId, doc.id);
			return again ? movedOn(again.doc) : problem(NOT_FOUND);
		}
		// Someone else took the title in the meantime: the unique rule answers for the one that lost.
		if (renamed && uniqueViolation(error))
			return problem(
				(member
					? await titleTaken(db, member.organizationId, title, doc.id)
					: await soloTitleTaken(db, actorId, title, doc.id)) ?? 'Try again.'
			);
		if (uniqueViolation(error) || foreignKeyViolation(error) || collided(error))
			return problem('Try again.');
		throw error;
	}
	return { ok: true, version: change?.version ?? doc.version };
}
