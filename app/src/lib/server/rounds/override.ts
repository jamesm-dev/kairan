/**
 * Overriding an objection (ADR-0037 rules 8, 9 and 13): a change that was sent back because more than half
 * objected is made official anyway, with a reason every reader sees, by the document's owner (or the team owner
 * standing in), the team owner, or anyone holding `doc:override` on the document. Only while its author has not
 * picked it up again or let it go, and only while its text still fits what is there now.
 *
 * Rules every function here keeps:
 * - Looks the actor up itself and asks `#lib/server/access` on every call. Someone who cannot read the document,
 *   or may not override, or names a change that is not on it, gets NOT_FOUND and nothing is written.
 * - An override is one `record()` call made holding the document's row lock, which then looks again at the
 *   change, so two answers at once take turns and the second finds nothing left to do. It writes
 *   `change.overridden` under the overrider's label, and the entries that make the change official under its
 *   author's, as a round closing writes them, all at the same moment: the notices rely on it to leave the
 *   overrider out of those told of their own decision.
 * - On a document with owner sign-off, an override by anyone but the effective owner does not make the change
 *   official: it goes back to waiting for the owner, who then approves or rejects it as any waiting change.
 * - Time is a value passed in.
 */
import { eq, and, desc, isNull } from 'drizzle-orm';
import { mayOverride, mustWaitForOwner, type EffectiveOwner } from '#lib/owners.ts';
import type { Permission } from '#lib/permissions.ts';
import { permissionsOn } from '#lib/server/access/index.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { document, submission } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ownerStanding, type OwnerStanding } from '#lib/server/documents/owner.ts';
import {
	lockDocument,
	rewrite,
	sectionsOf,
	Stop,
	type Section
} from '#lib/server/editor/rewrite.ts';
import { checkText } from '#lib/server/editor/text.ts';
import { NOT_FOUND, problem, type Done } from '#lib/server/team/index.ts';
import { CHANGE_OVERRIDDEN } from './events.ts';
import {
	advanceDocument,
	authorGone,
	changeOn,
	entry,
	labelsOf,
	MAX_REASON,
	orNull,
	putTogether,
	reader,
	stepsKept,
	stopped,
	waitingOn,
	type Waiting
} from './index.ts';
import { holdForOwner, makeOfficial } from './owner.ts';
import { clashesOn } from './clash.ts';
import { offerPass } from './pass.ts';

/** What the page can show when an override is refused. */
export const OVERRIDE_REFUSED = {
	reason: 'Say why you override the objections: everyone involved sees it.',
	notObjected: 'Only a change that was sent back because people objected can be overridden.',
	gone: 'This change cannot be overridden any more: its author has picked it up or let it go. Look at what became of it.',
	doesNotFit:
		'The step or steps this change is about have changed since, so it no longer fits. Its author can start it again from where the text is now.',
	tooLong: 'This change would make the document too long, so it cannot be made official.',
	clash:
		'Another change waiting here changes the same step. Once it is decided, you can override this one.',
	authorLeft: 'Its author has left the team, so this change cannot be made official.'
} as const;

/** The most changes of a document offered to override at once, newest first. */
export const OVERRIDABLE_SHOWN = 10;

/** Why this change cannot be overridden by anyone, or null when it can (its text apart). */
function notOverridable(change: Pick<Waiting, 'status' | 'backWhy' | 'handledAt'>): string | null {
	if (change.status !== 'back' || change.handledAt !== null) return OVERRIDE_REFUSED.gone;
	if (change.backWhy !== 'objected') return OVERRIDE_REFUSED.notObjected;
	return null;
}

/**
 * Whether this change's text still fits what the document says now, by the very test that makes it official
 * (`makeOfficial`): on the version it was written on it is its own text, else its steps are put together on
 * the text there is. Writes nothing.
 */
async function fits(
	tx: Db,
	doc: { id: string; version: number },
	change: Pick<Waiting, 'id' | 'baseVersion' | 'organizationId' | 'reason'>,
	known?: Section[]
): Promise<'ok' | 'changed' | 'long'> {
	const sections = known ?? (await sectionsOf(tx, doc.id));
	const [written] = await tx
		.select({ text: submission.text })
		.from(submission)
		.where(eq(submission.id, change.id));
	const text =
		change.baseVersion === doc.version
			? (written?.text ?? null)
			: putTogether(sections, await stepsKept(tx, change.id));
	if (text === null) return 'changed';
	const checked = checkText(text);
	if ('problem' in checked) return 'long';
	const made = orNull(() => ({
		edit: rewrite(doc, sections, checked.text, {
			organizationId: change.organizationId,
			actorLabel: 'Kairan',
			reason: change.reason,
			at: new Date(0)
		})
	}));
	return made ? 'ok' : 'changed';
}

/**
 * Whether this change, made official now, would win a clash with the changes waiting here: it was in none while
 * it was back, but would be a side of one as a waiting change (ADR-0020 rules 3 and 7).
 */
async function formsClash(tx: Db, documentId: string, held: Waiting, waiting?: Waiting[]) {
	const clashes = await clashesOn(tx, documentId, [
		...(waiting ?? (await waitingOn(tx, documentId))),
		{ ...held, status: 'waiting' }
	]);
	return clashes.some((c) => c.sides.some((s) => s.change.id === held.id));
}

/**
 * Whether this person may override on this document now, and who the change would then wait for instead, if
 * anyone: the owner, when sign-off is on and the overrider is not the one who decides for them. Null: they may not.
 * `permissions` are theirs on this document, from `permissionsOn`, asked on every request.
 */
async function mayOverrideHere(
	db: Db,
	actorId: string,
	documentId: string,
	permissions: ReadonlySet<Permission>
): Promise<{ stand: OwnerStanding; waitsFor: EffectiveOwner | null } | null> {
	if (!permissions.has('doc:read')) return null;
	const stand = await ownerStanding(db, documentId);
	if (!stand) return null;
	const may = mayOverride({
		accountId: actorId,
		teamOwnerId: stand.teamOwnerId,
		effective: stand.effective,
		holdsOverride: permissions.has('doc:override')
	});
	if (!may) return null;
	const waits =
		stand.effective !== null &&
		mustWaitForOwner(
			{ signOff: stand.signOff, ownerAccountId: stand.effective.accountId },
			actorId
		);
	return { stand, waitsFor: waits ? stand.effective : null };
}

/**
 * The changes of a document that this reader may make official over objections, newest first, at most
 * OVERRIDABLE_SHOWN: sent back by objection, not picked up or let go, text still fitting. `waitsFor` is who the
 * change would wait for after their override (sign-off, and the reader is not who decides for the owner).
 * Empty for someone who may not override. It asks nothing about reading: the caller has shown that.
 */
export async function overridableOn(
	db: Db,
	viewerId: string,
	documentId: string,
	permissions: ReadonlySet<Permission>
): Promise<{ ids: string[]; waitsFor: EffectiveOwner | null }> {
	const candidates = await db
		.select({
			id: submission.id,
			baseVersion: submission.baseVersion,
			organizationId: submission.organizationId,
			reason: submission.reason,
			accountId: submission.accountId,
			status: submission.status,
			backWhy: submission.backWhy,
			handledAt: submission.handledAt
		})
		.from(submission)
		.where(
			and(
				eq(submission.documentId, documentId),
				eq(submission.status, 'back'),
				eq(submission.backWhy, 'objected'),
				isNull(submission.handledAt)
			)
		)
		.orderBy(desc(submission.settledAt), desc(submission.id))
		.limit(OVERRIDABLE_SHOWN);
	if (candidates.length === 0) return { ids: [], waitsFor: null };
	const may = await mayOverrideHere(db, viewerId, documentId, permissions);
	if (!may) return { ids: [], waitsFor: null };
	const [doc] = await db
		.select({ id: document.id, version: document.version, archivedAt: document.archivedAt })
		.from(document)
		.where(eq(document.id, documentId));
	// An archived document is read-only until it is brought back: nothing is offered.
	if (!doc || doc.archivedAt) return { ids: [], waitsFor: null };
	const sections = await sectionsOf(db, documentId);
	const ids: string[] = [];
	const waiting = may.waitsFor === null ? await waitingOn(db, documentId) : [];
	for (const change of candidates) {
		if ((await authorGone(db, change)) !== null) continue;
		if ((await fits(db, doc, change, sections)) !== 'ok') continue;
		// An override that would be refused for a clash is not offered (one that waits for the owner is not refused).
		if (may.waitsFor === null) {
			const full = await changeOn(db, documentId, change.id);
			if (!full || (await formsClash(db, documentId, full, waiting))) continue;
		}
		ids.push(change.id);
	}
	return { ids, waitsFor: may.waitsFor };
}

/**
 * Makes a change that was sent back by objection official anyway, with a reason of 1 to 500 characters that
 * everyone involved is told and every reader sees in History (ADR-0037 rules 8 and 9). With owner sign-off on,
 * anyone but the one who decides for the owner sends it back to waiting for the owner instead.
 */
export async function overrideChange(
	db: Db,
	actorId: string,
	documentId: string,
	input: { submissionId: string; reason: string },
	now: Date
): Promise<Done> {
	const who = await reader(db, actorId, documentId);
	if (!who) return problem(NOT_FOUND);
	if (!(await mayOverrideHere(db, actorId, documentId, who.permissions))) return problem(NOT_FOUND);
	const reason = (typeof input?.reason === 'string' ? input.reason : '').trim();
	if (reason === '') return problem(OVERRIDE_REFUSED.reason);
	if (reason.length > MAX_REASON) return problem(`Keep the reason under ${MAX_REASON} characters.`);
	await advanceDocument(db, documentId, now);
	const change = await changeOn(db, documentId, input?.submissionId);
	if (!change) return problem(NOT_FOUND);
	const refused = notOverridable(change);
	if (refused) return problem(refused);

	const events: NewEvent[] = [];
	let offered = false;
	const done = await stopped(
		record(
			db,
			() => events,
			async (tx) => {
				const [doc] = await lockDocument(tx, documentId);
				const held = await changeOn(tx, documentId, change.id);
				if (!doc || !held) throw new Stop(problem(NOT_FOUND));
				// An archived document is read-only until it is brought back, as for picking a change up.
				const [row] = await tx
					.select({ archivedAt: document.archivedAt })
					.from(document)
					.where(eq(document.id, documentId));
				if (row?.archivedAt) throw new Stop(problem(NOT_FOUND));
				// Asked again now that the document is held: a permission or the owner may have changed.
				const may = await mayOverrideHere(
					tx,
					actorId,
					documentId,
					await permissionsOn(tx, actorId, documentId)
				);
				if (!may) throw new Stop(problem(NOT_FOUND));
				const stopping = notOverridable(held);
				if (stopping) throw new Stop(problem(stopping));
				if ((await authorGone(tx, held)) !== null)
					throw new Stop(problem(OVERRIDE_REFUSED.authorLeft));
				const version = { id: documentId, version: doc.version };
				const fit = await fits(tx, version, held);
				if (fit === 'changed') throw new Stop(problem(OVERRIDE_REFUSED.doesNotFit));
				if (fit === 'long') throw new Stop(problem(OVERRIDE_REFUSED.tooLong));
				const author =
					(await labelsOf(tx, held.organizationId, [held.accountId])).get(held.accountId) ??
					'A member';
				events.push(entry(held, CHANGE_OVERRIDDEN, who.member.label, now, { reason }));
				if (may.waitsFor) {
					// It is agreed over objections, and now waits for the owner's yes like any agreed change.
					await tx
						.update(submission)
						.set({ status: 'waiting', backWhy: null, settledAt: null })
						.where(eq(submission.id, held.id));
					await holdForOwner(tx, held, may.waitsFor, now, events);
				} else {
					// It was not in any clash while it was back: made official it would win one that forms now,
					// over changes that wait for their clash to be settled (ADR-0020 rules 3 and 7).
					if (await formsClash(tx, documentId, held))
						throw new Stop(problem(OVERRIDE_REFUSED.clash));
					const why = await makeOfficial(tx, version, held, author, now, now, events);
					if (why)
						throw new Stop(
							problem(why === 'long' ? OVERRIDE_REFUSED.tooLong : OVERRIDE_REFUSED.doesNotFit)
						);
					offered = await offerPass(tx, held, now);
				}
				return { ok: true as const };
			}
		)
	);
	if (offered) void kick();
	// Others waiting may now have to go back, or may have waited only for this.
	if (done.ok) await advanceDocument(db, documentId, now);
	return done;
}
