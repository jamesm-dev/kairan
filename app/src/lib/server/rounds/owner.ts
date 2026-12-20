/**
 * The owner's sign-off on a change (ADR-0037 rules 3 to 7): what waits for the owner, how it comes to
 * wait, and how the owner answers. A change that waits stays `waiting` with `ownerDueAt` set, as one held by a
 * clash stays `waiting` with `heldAt`: nothing about it reaches `section` until the owner says yes.
 *
 * `makeOfficial` and `holdForOwner` are the two ends of agreement, shared by everything that settles a
 * change: `settle` (a round closing, or a clash settled after its deadline), a change submitted with no round
 * to wait for, and the owner's own yes. No path writes to `section` without going through one of them.
 *
 * Rules every function here keeps:
 * - Looks the actor up itself and asks `#lib/server/access` on every call. Someone who cannot read the
 *   document, or names a change that is not on it, gets NOT_FOUND. Only the EFFECTIVE owner decides (the named
 *   owner while they are a member who can read it, else the team owner): anyone else is refused in words.
 * - Every answer is one `record()` call made holding the document's row lock, which then looks again at what it
 *   decided on, so two answers at once take turns and the second finds nothing left to do.
 * - Time is a value passed in.
 */
import { and, eq } from 'drizzle-orm';
import { mayDecideForOwner, type EffectiveOwner } from '#lib/owners.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { event, submission } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ownerStanding } from '#lib/server/documents/owner.ts';
import {
	lockDocument,
	pinnedOnly,
	rewrite,
	sectionsOf,
	Stop,
	type Rewrite,
	type Section
} from '#lib/server/editor/rewrite.ts';
import { checkText } from '#lib/server/editor/text.ts';
import { NOT_FOUND, problem, type Done } from '#lib/server/team/index.ts';
import {
	advanceDocument,
	authorGone,
	changeOn,
	entry,
	forget,
	KAIRAN,
	labelsOf,
	MAX_REASON,
	nameAddedSteps,
	orNull,
	putTogether,
	reader,
	REVISED,
	stepsKept,
	stopped,
	waitingOn,
	type Waiting
} from './index.ts';
import { clashesOn } from './clash.ts';
import { heldByFound } from './held.ts';
import {
	CHANGE_AGREED,
	CHANGE_BACK,
	CHANGE_OWNER_APPROVED,
	CHANGE_OWNER_ASKED,
	CHANGE_OWNER_REJECTED,
	LINE_REOPENED
} from './events.ts';
import { LEFT, letGoOfAll } from './leaving.ts';
import { offerPass } from './pass.ts';

const NOT_WAITING_FOR_OWNER =
	'This change is not waiting for the owner any more. Look at what became of it.';
/** A yes is for a change nothing else clashes with: the owner settles the clash first (ADR-0020 rule 3, ADR-0032 rule 8). */
const SETTLE_FIRST =
	'Something else in the document clashes with this change. Settle that clash first, then decide.';
const NOT_THE_OWNER = 'Only the owner of this document decides what waits for the owner.';

/** Why a change goes back to its author, as `submission.backWhy` and the entry's `after` say. */
export type BackWhy = NonNullable<Waiting['backWhy']>;

/**
 * Sends a change back to its author with its entry. `at` is when it happened (a round's deadline, when that
 * is noticed later), `now` when it was settled.
 */
export async function sendBack(
	tx: Db,
	change: Waiting,
	why: BackWhy,
	author: string,
	at: Date,
	now: Date,
	events: NewEvent[]
): Promise<void> {
	await tx
		.update(submission)
		.set({ status: 'back', backWhy: why, settledAt: now })
		.where(eq(submission.id, change.id));
	events.push(
		entry(change, CHANGE_BACK, author, at, {
			reason: change.reason,
			before: now.toISOString(),
			after: why
		})
	);
}

/**
 * What a change makes of the text as it is now, written nowhere: its text when the document has not moved since it was
 * written, else its steps put together on the text there is now; through `checkText`; then `rewrite` for the entries
 * and the write. 'changed': its steps no longer fit (ADR-0018 rule 9). 'long': it would make the document too long.
 * A reopen of a line pairs its words to that line (ADR-0038 rule 3), but only while the change still is exactly one
 * edit of that line, in the steps it keeps and in the pairing itself: a revision that makes more is paired as any
 * other. `edit` is null when nothing but blank space changes. Everything that asks whether a change still fits (here
 * and the override) asks this, so they cannot disagree. It writes nothing: without the document's lock its answer is a
 * snapshot, so whoever acts on it calls it again holding the lock, and writes `edit` only then, inside `record()`.
 */
export async function officialEdit(
	tx: Db,
	doc: { id: string; version: number },
	change: Pick<Waiting, 'id' | 'baseVersion' | 'organizationId' | 'reason'>,
	sections: Section[],
	by: { author: string; at: Date }
): Promise<{ edit: Rewrite | null } | 'changed' | 'long'> {
	const [written] = await tx
		.select({ text: submission.text })
		.from(submission)
		.where(eq(submission.id, change.id));
	const kept = await stepsKept(tx, change.id);
	// On the version it was written on it is the very text its author submitted; else its steps are made
	// on the text there is now, or it goes back when they no longer fit it.
	const text =
		change.baseVersion === doc.version ? (written?.text ?? null) : putTogether(sections, kept);
	if (text === null) return 'changed';
	const checked = checkText(text);
	if ('problem' in checked) return 'long';

	const [reopened] = await tx
		.select({ sectionId: event.sectionId })
		.from(event)
		.where(
			and(
				eq(event.documentId, doc.id),
				eq(event.submissionId, change.id),
				eq(event.type, LINE_REOPENED)
			)
		)
		.limit(1);
	const line = reopened?.sectionId ?? null;
	const pin =
		line &&
		kept.some((k) => k.kind === 'edited' && k.sectionId === line) &&
		pinnedOnly(sections, checked.text, line)
			? line
			: null;
	const made = orNull(() => ({
		edit: rewrite(
			doc,
			sections,
			checked.text,
			{
				organizationId: change.organizationId,
				actorLabel: by.author,
				reason: change.reason,
				at: by.at
			},
			pin
		)
	}));
	return made ?? 'changed';
}

/**
 * Makes a change official: what it makes of the text as it is now (`officialEdit`) is written to the sections, with
 * its entries, and it is `agreed`. Returns null when it is done, or why it cannot be done: 'changed' or 'long';
 * then nothing is written and the caller sends it back. Call it holding the document's lock, inside the
 * `record()` call whose `events` it adds to. `author` is the author's label; `at` is when it became official.
 */
export async function makeOfficial(
	tx: Db,
	doc: { id: string; version: number },
	change: Waiting,
	author: string,
	at: Date,
	now: Date,
	events: NewEvent[]
): Promise<'changed' | 'long' | null> {
	const made = await officialEdit(tx, doc, change, await sectionsOf(tx, doc.id), { author, at });
	if (made === 'changed' || made === 'long') return made;
	events.push(
		entry(change, CHANGE_AGREED, author, at, { reason: change.reason, before: now.toISOString() })
	);
	if (made.edit) {
		events.push(...made.edit.events.map((e) => ({ ...e, submissionId: change.id })));
		await made.edit.write(tx);
		await nameAddedSteps(tx, change.id, made.edit.events);
	}
	await tx
		.update(submission)
		.set({ status: 'agreed', settledAt: now })
		.where(eq(submission.id, change.id));
	await forget(tx, change.id);
	return null;
}

/**
 * Agreed, or needing no round, and now waiting for the owner: it stays `waiting`, `ownerDueAt` says since when
 * (`at`), and a quiet entry by Kairan names who decides (ADR-0037 rule 3). It no longer waits on a clash.
 * Call it holding the document's lock, inside the `record()` call whose `events` it adds to.
 */
export async function holdForOwner(
	tx: Db,
	change: Pick<Waiting, 'id' | 'documentId' | 'organizationId'>,
	owner: EffectiveOwner,
	at: Date,
	events: NewEvent[]
): Promise<void> {
	await tx
		.update(submission)
		.set({ ownerDueAt: at, heldAt: null })
		.where(eq(submission.id, change.id));
	const label = (await labelsOf(tx, change.organizationId, [owner.accountId])).get(owner.accountId);
	events.push(entry(change, CHANGE_OWNER_ASKED, KAIRAN, at, { after: label ?? 'The owner' }));
}

type Answer = { submissionId: string; revision: number; reason?: string };

/**
 * The owner's answer to a change that waits for them. `revision` is the one they were shown: a change revised
 * since is refused, so nobody decides on a text they have not seen.
 */
async function decide(
	db: Db,
	actorId: string,
	documentId: string,
	input: Answer,
	now: Date,
	yes: boolean
): Promise<Done> {
	const who = await reader(db, actorId, documentId);
	if (!who) return problem(NOT_FOUND);
	const typed = (typeof input?.reason === 'string' ? input.reason : '').trim();
	if (!yes && typed === '') return problem('Say why you turn this change down.');
	if (typed.length > MAX_REASON) return problem(`Keep the reason under ${MAX_REASON} characters.`);
	const reason = typed === '' ? null : typed;
	await advanceDocument(db, documentId, now);
	const stand = await ownerStanding(db, documentId);
	if (!mayDecideForOwner(stand?.effective ?? null, actorId)) return problem(NOT_THE_OWNER);
	const change = await changeOn(db, documentId, input?.submissionId);
	if (!change) return problem(NOT_FOUND);

	const events: NewEvent[] = [];
	let offered = false;
	const done = await stopped(
		record(
			db,
			() => events,
			async (tx) => {
				const [doc] = await lockDocument(tx, documentId);
				const held = await changeOn(tx, documentId, change.id);
				if (!doc || !held || held.status !== 'waiting' || held.ownerDueAt === null)
					throw new Stop(problem(NOT_WAITING_FOR_OWNER));
				if (held.revision !== input.revision) throw new Stop(problem(REVISED));
				// Asked again now that the document is held: the owner may have changed, or lost access.
				const now2 = await ownerStanding(tx, documentId);
				if (!mayDecideForOwner(now2?.effective ?? null, actorId))
					throw new Stop(problem(NOT_THE_OWNER));
				const author =
					(await labelsOf(tx, held.organizationId, [held.accountId])).get(held.accountId) ??
					'A member';
				const departed = await authorGone(tx, held);
				if (departed) {
					// Its author left the team: leaving sends a change back, and this one goes back too (ADR-0026).
					await sendBack(tx, held, LEFT, author, now, now, events);
					if (departed === 'deleted') await letGoOfAll(tx, held.accountId, now);
				} else if (yes) {
					// Saying yes to one side of an open clash would send the other back as changed, not settled.
					const waiting = await waitingOn(tx, documentId);
					const same = await clashesOn(tx, documentId, waiting);
					if (
						same.some((c) => c.sides.some((s) => s.change.id === held.id)) ||
						(await heldByFound(tx, documentId, waiting, same)).has(held.id)
					)
						throw new Stop(problem(SETTLE_FIRST));
					events.push(entry(held, CHANGE_OWNER_APPROVED, who.member.label, now, { reason }));
					const why = await makeOfficial(
						tx,
						{ id: documentId, version: doc.version },
						held,
						author,
						now,
						now,
						events
					);
					if (why) await sendBack(tx, held, why, author, now, now, events);
				} else {
					events.push(entry(held, CHANGE_OWNER_REJECTED, who.member.label, now, { reason }));
					await sendBack(tx, held, 'rejected', author, now, now, events);
				}
				offered = await offerPass(tx, held, now);
				return { ok: true as const };
			}
		)
	);
	if (offered) void kick();
	// Another change may have waited only for a clash with this one.
	if (done.ok) await advanceDocument(db, documentId, now);
	return done;
}

/**
 * The document's owner (or the team owner standing in for one who is gone) says yes to a change that waits
 * for them, with an optional reason of at most 500 characters. It becomes official exactly as it would have,
 * or goes back as `changed` when its text no longer fits (ADR-0018 rule 9).
 */
export const ownerApprove = (
	db: Db,
	actorId: string,
	documentId: string,
	input: Answer,
	now: Date
): Promise<Done> => decide(db, actorId, documentId, input, now, true);

/** ... or turns it down, with a reason of 1 to 500 characters: it goes back to its author as `rejected`. */
export const ownerReject = (
	db: Db,
	actorId: string,
	documentId: string,
	input: Answer,
	now: Date
): Promise<Done> => decide(db, actorId, documentId, input, now, false);
