/**
 * What waits on a document, for Pending beside it (ADR-0018; epic "Document Activity Panel"), and what
 * waits for one person across their documents, for their Dashboard. It only reads, and only for someone
 * who can read the document; anyone else gets null, whatever the reason.
 *
 * A private draft never shows here: only what was submitted. A change that went back shows to its author
 * alone.
 *
 * As in History, what a page costs is bounded, whatever was written: at most PENDING_SHOWN changes, of
 * each the first STEPS_SHOWN steps, of each step STEP_CHARACTERS a side, all compared on one budget. A
 * change cut short by that is read whole on a page of its own (`only`), as nobody should agree to what
 * they were not shown: one change is never longer than a document may be.
 */
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { mayDecideForOwner, type TieBreaker } from '#lib/owners.ts';
import type { Permission } from '#lib/permissions.ts';
import { MAX_DOCUMENT_BYTES } from '#lib/documents/markdown/index.ts';
import { compareText, diffBudget, type DiffBudget } from '#lib/documents/diff.ts';
import { goesOutAt, standing, type Answer, type Standing } from '#lib/rounds.ts';
import { documentIdsWith, holdersOf, permissionsOn } from '#lib/server/access/index.ts';
import {
	account,
	document,
	event,
	foundClash,
	foundClashSide,
	membership,
	organization,
	submission,
	submissionAnswer,
	submissionStep
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import {
	listed,
	STEP_CHARACTERS,
	STEPS_SHOWN,
	stepsInWords,
	words,
	type HistoryStep
} from '#lib/server/documents/history.ts';
import { ownerStanding } from '#lib/server/documents/owner.ts';
import { OWNER_EDITED } from '#lib/server/editor/owner.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { isId, memberOf } from '#lib/server/team/index.ts';
import { answersGiven, type AnswerShown } from './answers.ts';
import {
	breakerOf,
	clashesOn,
	needsReason,
	NO_STANDING,
	settledByOf,
	standingOn,
	waitsFor
} from './clash.ts';
import { CLASHES_SHOWN, clashesShown, foundClashesShown, type ClashShown } from './conflicts.ts';
import { foundViews, standingOfFound } from './found.ts';
import { overridableOn } from './override.ts';
import { answersOf, gateOf, labelsOf, lastRoundOf, waitingOn, type Gate } from './index.ts';
import { fingerprints, stillFits } from './merge.ts';

/** Who changed a step after this change to it was written: it will go back when its round closes. */
type Since = 'owner' | 'other';
export type PendingStep = HistoryStep & { since?: Since };

/** Who a change waits for after it was agreed, and since when: shown to every reader (ADR-0037 rule 3). */
export type OwnerWait = {
	who: string;
	/** The reader is the one it waits for. */
	you: boolean;
	since: Date;
	/** The document's owner is gone, so the team owner decides (ADR-0037 rule 6). */
	standingIn: boolean;
	/** The reader may approve or reject it: only the one it waits for. */
	mayDecide: boolean;
};

export type PendingChange = {
	id: string;
	/** Sent back with an answer, so nobody answers a text they were not shown. */
	revision: number;
	who: string;
	/** The reader wrote it: they can revise it or take it back. */
	you: boolean;
	/** "change 2 steps and add 1 step", after "wants to". */
	wants: string;
	reason: string;
	at: Date;
	/** Set once its author revised it. */
	revised: { at: Date; reason: string } | null;
	steps: PendingStep[];
	more: number;
	/** How many other steps it only gives another number. */
	renumbered: number;
	/** A step it changes is not what it was, shown or not. */
	since: Since | null;
	/** Another waiting change says something else about a step of it: neither counts until that is settled. */
	clashes: boolean;
	/** Agreed to (or needing no round) and waiting for the owner's yes. Null when it waits for nobody. */
	ownerWait: OwnerWait | null;
	/** Agreed to already, and only its clash keeps it from being official. `late`: its time to answer is up. */
	held: 'answered' | 'late' | null;
	/** When it goes out, while it waits for its round; then until when people answer. One of the two. */
	goesOut: Date | null;
	deadline: Date | null;
	/** Empty until it goes out. */
	answers: AnswerShown[];
	standing: Standing;
	/** The reader was asked: what they said so far. Undefined for everyone else. */
	yours: { answer: Answer | null; reason: string | null } | undefined;
};

/** A change of the reader's own that went back to them, until they pick it up or let it go. */
export type BackChange = {
	id: string;
	at: Date;
	why: 'objected' | 'changed' | 'taken' | 'long' | 'settled' | 'left' | 'rejected';
	wants: string;
	reason: string;
	steps: PendingStep[];
	more: number;
	renumbered: number;
	answers: AnswerShown[];
};

/**
 * A change sent back by objection that the reader may make official anyway (ADR-0037 rule 8): not picked up or
 * let go by its author, its text still fitting. Pending shows what it would change and who objected.
 */
export type OverridableChange = {
	id: string;
	/** Its author. */
	who: string;
	you: boolean;
	/** "change 2 steps and add 1 step", after "wants to". */
	wants: string;
	reason: string;
	/** When it was sent back. */
	at: Date;
	steps: PendingStep[];
	more: number;
	renumbered: number;
	/** What each person answered, objections first. */
	answers: AnswerShown[];
	/** On a document with owner sign-off the reader's override waits for this person's yes. Null: it is official at once. */
	waitsFor: { who: string; you: boolean; standingIn: boolean } | null;
};

export type DocumentPending = {
	/** The document's. */
	title: string;
	gate: Gate;
	/** Its owner, or the team owner standing in for one who is gone, and whether sign-off is on. Null: no owner is named. */
	owner: { who: string; you: boolean; signOff: boolean; standingIn: boolean } | null;
	/** Whether anyone may approve here at all: without one, the gate asks nobody. */
	approvers: number;
	/** The team owner, who sets how rounds run. */
	manages: boolean;
	/** Those waiting for the reader's answer or, as the owner, their decision first, at most PENDING_SHOWN. */
	waiting: PendingChange[];
	/** All that wait, shown or not, and how many of them wait for the reader's answer. */
	count: number;
	forYou: number;
	back: BackChange[];
	/** Changes sent back by objection that the reader may make official anyway, newest first. */
	overridable: OverridableChange[];
	/** Where waiting changes say different things about one step, the first CLASHES_SHOWN of them. */
	clashes: ClashShown[];
	/** All there are, and how many of them wait for the reader. */
	clashCount: number;
	clashesForYou: number;
	/**
	 * Who settles ties among these clashes, if it is the reader: the team owner, the document's owner, or the
	 * creator when there is neither. Only worked out while a clash is open: null otherwise.
	 */
	tieBreaker: TieBreaker | null;
	/** Who settles a clash the sides cannot, for every reader: the document's owner (with the team owner), the team owner, or the creator when there is neither. */
	settledBy: TieBreaker;
	/** The reader breaks ties as the document's owner or the creator, so every one needs a reason everyone sees (ADR-0006 rule 9, ADR-0037 rule 11). */
	reasonRequired: boolean;
	/** The reader may write here, so also a version that combines others. */
	writes: boolean;
	/** The document is archived: its changes cannot be opened as drafts again. */
	archived: boolean;
};

export const PENDING_SHOWN = 20;
const BACK_SHOWN = 10;
/** Steps looked at to say whether a change still fits; a page of the longest changes stays under it. */
const MOST_STEPS = 5_000;
const VERBS = { edited: 'change', added: 'add', removed: 'remove', moved: 'move' };

type Read = {
	steps: PendingStep[];
	more: number;
	wants: string;
	since: Since | null;
};

/** The steps of these changes, the first few of each compared, with what happened to them since. */
async function stepsShown(
	db: Db,
	documentId: string,
	changes: { id: string; writtenAt: Date }[],
	current: Map<string, string[]>,
	budget: DiffBudget,
	whole: boolean
): Promise<Map<string, Read>> {
	const out = new Map<string, Read>();
	if (changes.length === 0) return out;
	const ids = changes.map((c) => c.id);
	const kinds = await db
		.select({ id: submissionStep.submissionId, kind: submissionStep.kind, n: count() })
		.from(submissionStep)
		.where(inArray(submissionStep.submissionId, ids))
		.groupBy(submissionStep.submissionId, submissionStep.kind);
	const named = await db
		.select({
			id: submissionStep.submissionId,
			sectionId: submissionStep.sectionId,
			words: submissionStep.words
		})
		.from(submissionStep)
		.where(inArray(submissionStep.submissionId, ids))
		.orderBy(asc(submissionStep.submissionId), asc(submissionStep.place))
		.limit(MOST_STEPS);
	const moved = named.filter((s) => !stillFits(current, s));
	const by = await changedBy(db, documentId, changes, moved);
	const characters = whole ? MAX_DOCUMENT_BYTES : STEP_CHARACTERS;
	const rows = await db
		.select({
			id: submissionStep.submissionId,
			kind: submissionStep.kind,
			sectionId: submissionStep.sectionId,
			before: sql<string | null>`left(${submissionStep.before}, ${characters})`,
			after: sql<string | null>`left(${submissionStep.after}, ${characters})`,
			partial: sql<boolean>`coalesce(length(left(${submissionStep.before}, ${characters + 1})) > ${characters}, false) or coalesce(length(left(${submissionStep.after}, ${characters + 1})) > ${characters}, false)`,
			from: submissionStep.from,
			to: submissionStep.to
		})
		.from(submissionStep)
		.where(
			and(
				inArray(submissionStep.submissionId, ids),
				whole ? undefined : lt(submissionStep.place, STEPS_SHOWN)
			)
		)
		.orderBy(asc(submissionStep.place));

	for (const { id } of changes) {
		const counts = { edited: 0, added: 0, removed: 0, moved: 0 };
		for (const k of kinds) if (k.id === id) counts[k.kind] = k.n;
		const total = counts.edited + counts.added + counts.removed + counts.moved;
		const shown = rows.filter((r) => r.id === id);
		const sinces = moved.filter((m) => m.id === id).map((m) => by(id, m.sectionId));
		out.set(id, {
			steps: shown.map((r): PendingStep => {
				const since = moved.some((m) => m.id === id && m.sectionId === r.sectionId)
					? by(id, r.sectionId)
					: undefined;
				return {
					kind: r.kind,
					lines:
						r.kind === 'moved'
							? compareText(r.before, r.before, budget)
							: compareText(r.before, r.after, budget),
					...(r.kind === 'moved' ? { from: (r.from ?? 0) + 1, to: (r.to ?? 0) + 1 } : {}),
					...(r.partial ? { partial: true } : {}),
					...(since ? { since } : {})
				};
			}),
			more: total - shown.length,
			wants: listed(stepsInWords(counts, VERBS)) || 'change its layout',
			since: sinces.includes('owner') ? 'owner' : (sinces[0] ?? null)
		});
	}
	return out;
}

/** Who changed each of these steps after the change to it was written: the team owner directly, or anyone else. */
async function changedBy(
	db: Db,
	documentId: string,
	changes: { id: string; writtenAt: Date }[],
	moved: { id: string; sectionId: string }[]
): Promise<(changeId: string, sectionId: string) => Since> {
	if (moved.length === 0) return () => 'other';
	const writtenAt = new Map(changes.map((c) => [c.id, c.writtenAt]));
	const since = new Date(Math.min(...moved.map((m) => writtenAt.get(m.id)!.getTime())));
	const ofDocument = and(eq(event.documentId, documentId), gte(event.at, since));
	const marks = await db
		.select({ at: event.at, who: event.actorLabel })
		.from(event)
		.where(and(ofDocument, eq(event.type, OWNER_EDITED)))
		.limit(MOST_STEPS);
	if (marks.length === 0) return () => 'other';
	const edits = await db
		.select({
			sectionId: event.sectionId,
			at: event.at,
			who: event.actorLabel,
			numbered: sql<boolean>`${event.type} = 'section.edited' and ${words(event.before)} = ${words(event.after)}`
		})
		.from(event)
		.where(
			and(
				ofDocument,
				inArray(event.sectionId, [...new Set(moved.map((m) => m.sectionId))]),
				inArray(event.type, ['section.removed', 'section.edited'])
			)
		)
		.limit(MOST_STEPS);
	return (changeId, sectionId) => {
		const since = edits.filter(
			(e) => e.sectionId === sectionId && e.at >= writtenAt.get(changeId)!
		);
		// Numbers follow from other steps: who changed only one counts only when nobody changed the words.
		const reworded = since.filter((e) => !e.numbered);
		return (reworded.length > 0 ? reworded : since).some((e) =>
			marks.some((m) => m.at.getTime() === e.at.getTime() && m.who === e.who)
		)
			? 'owner'
			: 'other';
	};
}

/**
 * Everything that waits on the document, as this person may see it: the changes with their answers so
 * far, and their own that went back to them. `budget`: what the page may spend on comparing, shared with
 * its History. `only`: one change, with every step of it in full. Call `catchUp` first, so nothing shown
 * as waiting is past its time, unless a clash holds it.
 */
export async function documentPending(
	db: Db,
	viewerId: string,
	documentId: string,
	{
		budget = diffBudget(),
		only,
		now = new Date(),
		known
	}: {
		budget?: DiffBudget;
		only?: string;
		now?: Date;
		/** What `openDocument` already worked out, whole, for this same person and document: not asked twice. */
		known?: ReadonlySet<Permission>;
	} = {}
): Promise<DocumentPending | null> {
	const permissions = known ?? (await permissionsOn(db, viewerId, documentId));
	if (!permissions.has('doc:read')) return null;
	const [doc] = await db
		.select({
			title: document.title,
			archivedAt: document.archivedAt,
			organizationId: document.organizationId,
			ownerId: organization.ownerAccountId
		})
		.from(document)
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(eq(document.id, documentId));
	if (!doc?.organizationId) return null;
	const manages = doc.ownerId === viewerId;
	const gate = await gateOf(db, documentId);
	const approvers = await holdersOf(db, documentId, 'doc:approve');
	const waiting = await waitingOn(db, documentId);
	const back = await db
		.select({
			id: submission.id,
			at: submission.settledAt,
			why: submission.backWhy,
			reason: submission.reason,
			writtenAt: submission.submittedAt,
			renumbered: submission.renumbered
		})
		.from(submission)
		.where(
			and(
				eq(submission.documentId, documentId),
				eq(submission.accountId, viewerId),
				eq(submission.status, 'back'),
				isNull(submission.handledAt),
				only === undefined ? undefined : isId(only) ? eq(submission.id, only) : sql`false`
			)
		)
		.orderBy(sql`${submission.settledAt} desc`)
		.limit(BACK_SHOWN);
	const writes = permissions.has('doc:edit');
	// Changes that went back by objection, for someone who may override them (their own included, if they may).
	const over = await overridableOn(db, viewerId, documentId, permissions);
	const overShown = (
		over.ids.length === 0
			? []
			: await db
					.select({
						id: submission.id,
						accountId: submission.accountId,
						at: submission.settledAt,
						reason: submission.reason,
						writtenAt: submission.submittedAt,
						renumbered: submission.renumbered
					})
					.from(submission)
					.where(inArray(submission.id, over.ids))
					.orderBy(sql`${submission.settledAt} desc`)
	).filter((o) => only === undefined || o.id === only);
	// Clashes the checker found are asked for first: two official lines can clash with nothing waiting.
	const clashes = await clashesOn(db, documentId, waiting);
	const found = await foundViews(db, documentId, waiting, clashes);
	if (waiting.length === 0 && back.length === 0 && found.length === 0 && overShown.length === 0)
		return {
			title: doc.title,
			gate,
			// Nothing waits, so nothing to say about who decides: the owner's own page loads its own data.
			owner: null,
			approvers: approvers.size,
			manages,
			waiting: [],
			count: 0,
			forYou: 0,
			back: [],
			overridable: [],
			clashes: [],
			clashCount: 0,
			clashesForYou: 0,
			tieBreaker: null,
			settledBy: 'owner',
			reasonRequired: false,
			writes,
			archived: doc.archivedAt !== null
		};

	// Worked out only now: a document with nothing pending pays nothing for it.
	const stand = await ownerStanding(db, documentId);
	const answers = await answersOf(
		db,
		waiting.map((w) => w.id)
	);
	const mine = new Map(
		approvers.has(viewerId)
			? answers.filter((a) => a.accountId === viewerId).map((a) => [a.submissionId, a])
			: []
	);
	// One that a clash holds past its time takes no answers any more.
	const late = (w: { heldAt: Date | null; deadline: Date | null }) =>
		w.heldAt !== null && w.deadline !== null && w.deadline <= now;
	// One that waits for the owner is agreed already: it takes no answers either.
	const closed = (w: (typeof waiting)[number]) => w.ownerDueAt !== null || late(w);
	const unanswered = (w: (typeof waiting)[number]) => mine.get(w.id)?.answer === null && !closed(w);
	// The reader decides what waits for the owner, when they are the one it waits for: it waits for them too.
	const mayDecide = mayDecideForOwner(stand?.effective ?? null, viewerId);
	const forYouNow = (w: (typeof waiting)[number]) =>
		unanswered(w) || (mayDecide && w.ownerDueAt !== null);
	const shown = waiting
		.filter((w) => only === undefined || w.id === only)
		.sort((a, b) => Number(forYouNow(b)) - Number(forYouNow(a)))
		.slice(0, PENDING_SHOWN);
	const clashing = new Set([
		...clashes.flatMap((c) => c.sides.map((s) => s.change.id)),
		...found.flatMap((v) => [v.change?.id, v.other?.id].filter((id): id is string => !!id))
	]);
	// Whoever settles ties: the team owner, the document's owner, or the creator when neither can (ADR-0006 rule 9).
	const readerStanding =
		clashes.length + found.length === 0 ? null : await standingOn(db, documentId, viewerId);
	const breaker = readerStanding ? breakerOf(readerStanding) : null;
	const breaks = breaker !== null;

	const emails = manages
		? new Map(
				(
					await db
						.select({ label: membership.label, email: account.email })
						.from(membership)
						.innerJoin(account, eq(account.id, membership.accountId))
						.where(
							and(eq(membership.organizationId, doc.organizationId), isNull(membership.removedAt))
						)
				).map((m) => [m.label, m.email])
			)
		: new Map<string, string>();
	const labels = await labelsOf(db, doc.organizationId, [
		viewerId,
		...shown.map((s) => s.accountId),
		...overShown.map((o) => o.accountId),
		...(stand?.effective ? [stand.effective.accountId] : []),
		...clashes.flatMap((c) => c.sides.map((s) => s.change.accountId)),
		...found.flatMap((v) => v.sides.flatMap((s) => (s.accountId ? [s.accountId] : [])))
	]);
	const myLabel = labels.get(viewerId);
	const name = (label: string) => ({ who: emails.get(label) ?? label, you: label === myLabel });

	const sections = await sectionsOf(db, documentId);
	const current = new Map(sections.map((s) => [s.id, fingerprints(s.text)]));
	const steps = await stepsShown(
		db,
		documentId,
		[
			...shown.map((s) => ({ id: s.id, writtenAt: s.revisedAt ?? s.submittedAt })),
			...back.map((b) => ({ id: b.id, writtenAt: b.writtenAt })),
			...overShown.map((o) => ({ id: o.id, writtenAt: o.writtenAt }))
		],
		current,
		budget,
		only !== undefined
	);
	const given = await answersGiven(
		db,
		doc.organizationId,
		shown.map((s) => s.id),
		name,
		(accountId) => approvers.has(accountId)
	);
	const givenBack = await answersGiven(
		db,
		doc.organizationId,
		back.map((b) => b.id),
		name
	);
	const givenOver = await answersGiven(
		db,
		doc.organizationId,
		overShown.map((o) => o.id),
		name
	);
	const last = shown.some((s) => s.outAt === null) ? await lastRoundOf(db, documentId) : null;
	const nameOf = (accountId: string) => ({
		who: name(labels.get(accountId) ?? 'A member').who,
		you: accountId === viewerId
	});
	const conflicts =
		only === undefined
			? [
					...(await clashesShown(
						db,
						clashes,
						{ id: viewerId, manages: breaks, name: nameOf },
						sections,
						budget
					)),
					...(await foundClashesShown(
						db,
						found,
						{
							id: viewerId,
							breaks,
							reasonRequired: needsReason(breaker),
							standing: readerStanding ?? NO_STANDING,
							name: nameOf
						},
						sections,
						budget
					))
				]
					.sort((a, b) => Number(b.forYou) - Number(a.forYou))
					.slice(0, CLASHES_SHOWN)
			: [];

	const ownerOf = stand?.effective ? nameOf(stand.effective.accountId) : null;

	return {
		title: doc.title,
		gate,
		owner:
			stand?.effective && ownerOf
				? {
						who: ownerOf.who,
						you: ownerOf.you,
						signOff: stand.signOff,
						standingIn: stand.effective.standingIn
					}
				: null,
		approvers: approvers.size,
		manages,
		count: waiting.length,
		forYou: waiting.filter(forYouNow).length,
		clashes: conflicts,
		clashCount: clashes.length + found.length,
		clashesForYou:
			clashes.filter((c) => waitsFor(c, viewerId, breaks)).length +
			found.filter((v) => standingOfFound(v, viewerId, breaks).forYou).length,
		tieBreaker: breaker,
		settledBy: readerStanding ? settledByOf(readerStanding) : 'owner',
		reasonRequired: needsReason(breaker),
		writes,
		archived: doc.archivedAt !== null,
		waiting: shown.map((s): PendingChange => {
			const read = steps.get(s.id)!;
			const yours = mine.get(s.id);
			return {
				id: s.id,
				revision: s.revision,
				...nameOf(s.accountId),
				wants: read.wants,
				reason: s.reason,
				at: s.submittedAt,
				revised: s.revisedAt ? { at: s.revisedAt, reason: s.revisionReason ?? '' } : null,
				steps: read.steps,
				more: read.more,
				renumbered: s.renumbered,
				since: read.since,
				clashes: clashing.has(s.id),
				ownerWait:
					s.ownerDueAt !== null && stand?.effective && ownerOf
						? {
								who: ownerOf.who,
								you: ownerOf.you,
								since: s.ownerDueAt,
								standingIn: stand.effective.standingIn,
								mayDecide
							}
						: null,
				held: late(s) ? 'late' : s.heldAt ? 'answered' : null,
				goesOut: s.outAt || s.ownerDueAt ? null : goesOutAt(last, gate.everyHours, s.submittedAt),
				deadline: s.deadline,
				answers: given.get(s.id) ?? [],
				standing: standing(
					answers
						.filter((a) => a.submissionId === s.id && approvers.has(a.accountId))
						.map((a) => a.answer),
					approvers.has(s.accountId)
				),
				yours: closed(s) ? undefined : yours && { answer: yours.answer, reason: yours.reason }
			};
		}),
		overridable: overShown.map((o): OverridableChange => {
			const read = steps.get(o.id)!;
			const decides = over.waitsFor ? nameOf(over.waitsFor.accountId) : null;
			return {
				id: o.id,
				...nameOf(o.accountId),
				wants: read.wants,
				reason: o.reason,
				at: o.at ?? o.writtenAt,
				steps: read.steps,
				more: read.more,
				renumbered: o.renumbered,
				answers: givenOver.get(o.id) ?? [],
				waitsFor:
					over.waitsFor && decides ? { ...decides, standingIn: over.waitsFor.standingIn } : null
			};
		}),
		back: back.map((b): BackChange => {
			const read = steps.get(b.id)!;
			return {
				id: b.id,
				at: b.at ?? b.writtenAt,
				why: b.why ?? 'taken',
				wants: read.wants,
				reason: b.reason,
				steps: read.steps,
				more: read.more,
				renumbered: b.renumbered,
				answers: b.why === 'objected' ? (givenBack.get(b.id) ?? []) : []
			};
		})
	};
}

/**
 * What waits for one person: documents with changes to answer, soonest first, with clashes that wait for
 * them, and with changes of their own that went back.
 */
export type WaitingFor = {
	answer: { id: string; title: string; changes: number; deadline: Date }[];
	settle: { id: string; title: string; clashes: number }[];
	back: { id: string; title: string; changes: number }[];
};

/** For the Dashboard: only documents they can read now, and only what they may still answer. */
export async function waitingFor(db: Db, accountId: string, now: Date): Promise<WaitingFor> {
	const mayApprove = await documentIdsWith(db, accountId, 'doc:approve');
	const mayRead = await documentIdsWith(db, accountId, 'doc:read');
	const asked = await db
		.select({
			id: document.id,
			title: document.title,
			changes: count(),
			deadline: sql<Date>`min(${submission.deadline})`.mapWith(submission.deadline)
		})
		.from(submissionAnswer)
		.innerJoin(submission, eq(submission.id, submissionAnswer.submissionId))
		.innerJoin(document, eq(document.id, submission.documentId))
		.where(
			and(
				eq(submissionAnswer.accountId, accountId),
				isNull(submissionAnswer.answer),
				isNull(document.archivedAt),
				eq(submission.status, 'waiting'),
				// One that waits for the owner is agreed already: it shows as a decision, not an answer.
				isNull(submission.ownerDueAt),
				gt(submission.deadline, now)
			)
		)
		.groupBy(document.id, document.title)
		.orderBy(sql`min(${submission.deadline})`, asc(document.title));
	const back = await db
		.select({ id: document.id, title: document.title, changes: count() })
		.from(submission)
		.innerJoin(document, eq(document.id, submission.documentId))
		.where(
			and(
				eq(submission.accountId, accountId),
				eq(submission.status, 'back'),
				isNull(submission.handledAt),
				isNull(document.archivedAt)
			)
		)
		.groupBy(document.id, document.title)
		.orderBy(asc(document.title));
	return {
		answer: asked.filter((d) => mayApprove.has(d.id)),
		settle: await clashesFor(db, accountId, mayRead),
		back: back.filter((d) => mayRead.has(d.id))
	};
}

/** Documents looked at for clashes that wait for one person: far more than anyone has open at once. */
const CLASH_DOCUMENTS = 30;

/** Documents with a clash this person is in, or, for a team's owner, one nobody else can settle any more. */
async function clashesFor(
	db: Db,
	accountId: string,
	mayRead: Set<string>
): Promise<WaitingFor['settle']> {
	const member = await memberOf(db, accountId);
	// Whether the team's owner still belongs to it is the same for every document: asked once.
	const ownerPresent = member ? await ownerIsPresent(db, member.organizationId) : true;
	// With no owner left, the creator breaks ties, and these are the documents they made.
	const mayCreate = !!member && !member.isOwner && !ownerPresent;
	const made = mayCreate
		? sql`exists (select 1 from ${event} e where e.document_id = ${document.id} and e.type = 'document.created' and e.actor_label = ${member.label})`
		: sql`false`;
	const found = await db
		.selectDistinct({
			id: document.id,
			title: document.title,
			ownerId: organization.ownerAccountId,
			namedId: document.ownerAccountId
		})
		.from(submission)
		.innerJoin(document, eq(document.id, submission.documentId))
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(
			and(
				eq(submission.status, 'waiting'),
				isNull(document.archivedAt),
				// Only where two people change the same step, so nothing else is looked at further.
				sql`exists (select 1 from ${submissionStep} a join ${submission} o on o.document_id = ${submission.documentId} and o.status = 'waiting' and o.account_id <> ${submission.accountId} join ${submissionStep} b on b.submission_id = o.id and b.section_id = a.section_id and b.kind in ('edited', 'removed') where a.submission_id = ${submission.id} and a.kind in ('edited', 'removed'))`,
				sql`(${submission.accountId} = ${accountId} or ${organization.ownerAccountId} = ${accountId} or ${document.ownerAccountId} = ${accountId} or (${made} and ${document.organizationId} = ${member?.organizationId ?? null}))`
			)
		)
		.orderBy(asc(document.title))
		.limit(CLASH_DOCUMENTS);
	const creators = mayCreate
		? await createdBy(
				db,
				found.map((d) => d.id)
			)
		: new Map<string, string>();
	const byDocument = new Map<string, { id: string; title: string; clashes: number }>();
	const add = (id: string, title: string, n: number) => {
		if (n > 0) byDocument.set(id, { id, title, clashes: (byDocument.get(id)?.clashes ?? 0) + n });
	};
	for (const { id, title, ownerId, namedId } of found) {
		if (!mayRead.has(id)) continue;
		// The team owner, the document's owner, or, with neither to ask, the creator of a document with no owner.
		const breaks =
			ownerId === accountId ||
			namedId === accountId ||
			(mayCreate && creators.get(id) === member.label && !(await ownerActsOn(db, id, namedId)));
		const clashes = await clashesOn(db, id, await waitingOn(db, id));
		add(id, title, clashes.filter((c) => waitsFor(c, accountId, breaks)).length);
	}
	if (member) await addFound(db, accountId, member, ownerPresent, mayRead, add);
	return [...byDocument.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/** Whether the document's named owner can act: a member who can still read it. None named: no. */
async function ownerActsOn(db: Db, documentId: string, namedId: string | null): Promise<boolean> {
	return namedId !== null && (await permissionsOn(db, namedId, documentId)).has('doc:read');
}

/** Whether the team's owner still belongs to it: their account is not deleted and they were not removed. */
async function ownerIsPresent(db: Db, organizationId: string): Promise<boolean> {
	const [present] = await db
		.select({ id: membership.id })
		.from(organization)
		.innerJoin(
			membership,
			and(
				eq(membership.accountId, organization.ownerAccountId),
				eq(membership.organizationId, organization.id),
				isNull(membership.removedAt)
			)
		)
		.innerJoin(account, eq(account.id, membership.accountId))
		.where(and(eq(organization.id, organizationId), isNull(account.deletedAt)))
		.limit(1);
	return !!present;
}

/** Who made each of these documents, by label: the actor of its first 'document.created' entry. */
async function createdBy(db: Db, documentIds: string[]): Promise<Map<string, string>> {
	if (documentIds.length === 0) return new Map();
	const rows = await db
		.select({ id: event.documentId, label: event.actorLabel })
		.from(event)
		.where(and(eq(event.type, 'document.created'), inArray(event.documentId, documentIds)))
		.orderBy(desc(event.id));
	// Oldest last, so the first entry of a document wins.
	return new Map(rows.flatMap((e) => (e.id ? [[e.id, e.label] as const] : [])));
}

/** Most documents with a clash the checker found that are looked at for one person. */
const FOUND_CANDIDATES = 100;

/**
 * Clashes the checker found that wait for this person, by document: those where they have a side or may be
 * the last editor of a line, and, for the one who breaks ties, those where everyone still in the team has
 * answered. Candidates are chosen from the stored rows without looking at any document (a superset: each
 * document is judged on read), and the cap applies to documents that have one for them.
 */
async function addFound(
	db: Db,
	accountId: string,
	member: { organizationId: string; isOwner: boolean; label: string },
	ownerPresent: boolean,
	mayRead: Set<string>,
	add: (id: string, title: string, n: number) => void
): Promise<void> {
	const orgId = member.organizationId;
	// Waits for them: their own side, not yet answered. One they answered is not a candidate for them.
	const mine = sql`exists (select 1 from ${foundClashSide} s where s.clash_id = ${foundClash.id} and s.account_id = ${accountId} and s.answer is null)`;
	const done = sql`exists (select 1 from ${foundClashSide} s where s.clash_id = ${foundClash.id} and s.account_id = ${accountId} and s.answer is not null)`;
	// A line's new last editor has no row until someone answers: anyone who wrote either step may be that.
	const wrote = sql`exists (select 1 from ${event} e where e.document_id = ${foundClash.documentId} and e.section_id in (${foundClash.sectionId}, ${foundClash.otherSectionId}) and e.type in ('section.added', 'section.edited', 'section.removed', 'section.moved') and e.actor_label = ${member.label})`;
	// Someone who left the team (or deleted their account) is not waited for, whatever their row says.
	const answered = sql`not exists (select 1 from ${foundClashSide} s join ${membership} m on m.account_id = s.account_id and m.organization_id = ${orgId} and m.removed_at is null join ${account} a on a.id = s.account_id and a.deleted_at is null where s.clash_id = ${foundClash.id} and s.answer is null)`;
	// The creator breaks ties only where the team has no owner: documents they made, as the first entry says.
	const made = sql`exists (select 1 from ${event} e where e.document_id = ${document.id} and e.type = 'document.created' and e.actor_label = ${member.label})`;
	const named = sql`(${answered} and ${document.ownerAccountId} = ${accountId})`;
	const breaks = member.isOwner
		? answered
		: ownerPresent
			? named
			: sql`(${named} or (${answered} and ${made}))`;
	const change = alias(submission, 'change_side');
	const other = alias(submission, 'other_side');
	const candidates = await db
		.selectDistinct({ id: document.id, title: document.title, namedId: document.ownerAccountId })
		.from(foundClash)
		.innerJoin(document, eq(document.id, foundClash.documentId))
		.leftJoin(change, eq(change.id, foundClash.submissionId))
		.leftJoin(other, eq(other.id, foundClash.otherSubmissionId))
		.where(
			and(
				eq(foundClash.status, 'open'),
				eq(document.organizationId, orgId),
				isNull(document.archivedAt),
				// Over already, on the commonest grounds: a side that waits no more, or was revised.
				or(
					isNull(foundClash.submissionId),
					eq(change.status, 'agreed'),
					and(eq(change.status, 'waiting'), eq(change.revision, foundClash.revision))
				),
				or(
					isNull(foundClash.otherSubmissionId),
					eq(other.status, 'agreed'),
					eq(other.status, 'waiting')
				),
				sql`(${mine} or (${wrote} and not ${done}) or ${breaks})`
			)
		)
		.orderBy(asc(document.title))
		.limit(FOUND_CANDIDATES);
	const mayBreak = !member.isOwner && !ownerPresent;
	const creators = mayBreak
		? await createdBy(
				db,
				candidates.map((c) => c.id)
			)
		: new Map<string, string>();
	let documents = 0;
	for (const { id, title, namedId } of candidates) {
		if (documents >= CLASH_DOCUMENTS) break;
		if (!mayRead.has(id)) continue;
		const tie =
			member.isOwner ||
			namedId === accountId ||
			(mayBreak && creators.get(id) === member.label && !(await ownerActsOn(db, id, namedId)));
		const views = await foundViews(db, id, await waitingOn(db, id));
		const n = views.filter((v) => standingOfFound(v, accountId, tie).forYou).length;
		if (n > 0) documents++;
		add(id, title, n);
	}
}
