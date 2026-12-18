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
import { and, asc, count, eq, gt, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Permission } from '#lib/permissions.ts';
import { MAX_DOCUMENT_BYTES } from '#lib/documents/markdown/index.ts';
import { compareText, diffBudget, type DiffBudget } from '#lib/documents/diff.ts';
import { goesOutAt, standing, type Answer, type Standing } from '#lib/rounds.ts';
import { documentIdsWith, holdersOf, permissionsOn } from '#lib/server/access/index.ts';
import {
	account,
	document,
	event,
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
import { OWNER_EDITED } from '#lib/server/editor/owner.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { isId } from '#lib/server/team/index.ts';
import { answersGiven, type AnswerShown } from './answers.ts';
import { clashesOn, waitsFor } from './clash.ts';
import { clashesShown, type ClashShown } from './conflicts.ts';
import { answersOf, gateOf, labelsOf, lastRoundOf, waitingOn, type Gate } from './index.ts';
import { fingerprints, stillFits } from './merge.ts';

/** Who changed a step after this change to it was written: it will go back when its round closes. */
type Since = 'owner' | 'other';
export type PendingStep = HistoryStep & { since?: Since };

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
	why: 'objected' | 'changed' | 'taken' | 'long' | 'settled' | 'left';
	wants: string;
	reason: string;
	steps: PendingStep[];
	more: number;
	renumbered: number;
	answers: AnswerShown[];
};

export type DocumentPending = {
	/** The document's. */
	title: string;
	gate: Gate;
	/** Whether anyone may approve here at all: without one, the gate asks nobody. */
	approvers: number;
	/** The team owner, who sets how rounds run. */
	manages: boolean;
	/** Those waiting for the reader's answer first, then by deadline, at most PENDING_SHOWN. */
	waiting: PendingChange[];
	/** All that wait, shown or not, and how many of them wait for the reader's answer. */
	count: number;
	forYou: number;
	back: BackChange[];
	/** Where waiting changes say different things about one step, the first CLASHES_SHOWN of them. */
	clashes: ClashShown[];
	/** All there are, and how many of them wait for the reader. */
	clashCount: number;
	clashesForYou: number;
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
	if (waiting.length === 0 && back.length === 0)
		return {
			title: doc.title,
			gate,
			approvers: approvers.size,
			manages,
			waiting: [],
			count: 0,
			forYou: 0,
			back: [],
			clashes: [],
			clashCount: 0,
			clashesForYou: 0,
			writes,
			archived: doc.archivedAt !== null
		};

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
	const unanswered = (w: (typeof waiting)[number]) => mine.get(w.id)?.answer === null && !late(w);
	const shown = waiting
		.filter((w) => only === undefined || w.id === only)
		.sort((a, b) => Number(unanswered(b)) - Number(unanswered(a)))
		.slice(0, PENDING_SHOWN);
	const clashes = await clashesOn(db, documentId, waiting);
	const clashing = new Set(clashes.flatMap((c) => c.sides.map((s) => s.change.id)));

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
		...clashes.flatMap((c) => c.sides.map((s) => s.change.accountId))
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
			...back.map((b) => ({ id: b.id, writtenAt: b.writtenAt }))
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
	const last = shown.some((s) => s.outAt === null) ? await lastRoundOf(db, documentId) : null;
	const nameOf = (accountId: string) => ({
		who: name(labels.get(accountId) ?? 'A member').who,
		you: accountId === viewerId
	});
	const conflicts =
		only === undefined
			? await clashesShown(db, clashes, { id: viewerId, manages, name: nameOf }, sections, budget)
			: [];

	return {
		title: doc.title,
		gate,
		approvers: approvers.size,
		manages,
		count: waiting.length,
		forYou: waiting.filter(unanswered).length,
		clashes: conflicts,
		clashCount: clashes.length,
		clashesForYou: clashes.filter((c) => waitsFor(c, viewerId, manages)).length,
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
				held: late(s) ? 'late' : s.heldAt ? 'answered' : null,
				goesOut: s.outAt ? null : goesOutAt(last, gate.everyHours, s.submittedAt),
				deadline: s.deadline,
				answers: given.get(s.id) ?? [],
				standing: standing(
					answers
						.filter((a) => a.submissionId === s.id && approvers.has(a.accountId))
						.map((a) => a.answer),
					approvers.has(s.accountId)
				),
				yours: late(s) ? undefined : yours && { answer: yours.answer, reason: yours.reason }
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
	const found = await db
		.selectDistinct({
			id: document.id,
			title: document.title,
			ownerId: organization.ownerAccountId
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
				sql`(${submission.accountId} = ${accountId} or ${organization.ownerAccountId} = ${accountId})`
			)
		)
		.orderBy(asc(document.title))
		.limit(CLASH_DOCUMENTS);
	const out: WaitingFor['settle'] = [];
	for (const { id, title, ownerId } of found) {
		if (!mayRead.has(id)) continue;
		const clashes = await clashesOn(db, id, await waitingOn(db, id));
		const yours = clashes.filter((c) => waitsFor(c, accountId, ownerId === accountId)).length;
		if (yours > 0) out.push({ id, title, clashes: yours });
	}
	return out;
}
