/**
 * Agreeing to a change before it counts (ADR-0018, ADR-0019; epic "Approval Rounds"). Where the team
 * owner has switched the approval gate on, a submitted draft becomes a waiting change: it goes out to
 * everyone who may approve on the document, they agree or object until its deadline, and it then becomes
 * official or goes back to its author. The rules themselves are pure, in `lib/rounds.ts`.
 *
 * Rules every function here keeps:
 * - Looks the actor up itself and asks `#lib/server/access` on every call. Someone who cannot read the
 *   document, or names a change that is not on it, gets NOT_FOUND, as for one that does not exist.
 * - Every change is one `record()` call made holding the document's row lock, which then looks again at
 *   what it decided on. So two closers at once, or an answer and a deadline, take turns, and the second
 *   finds nothing left to do.
 * - Time is a value passed in. `advanceDocument` makes a document what it should be at that time. The
 *   schedule calls it, and so does everything that reads or writes the document (ADR-0007).
 */
import { asKairan } from '#lib/server/agents/acting.ts';
import { and, asc, desc, eq, inArray, isNotNull, isNull, max, or, sql } from 'drizzle-orm';
import {
	ANSWER_WITHIN,
	answerWithinWords,
	deadlineOf,
	goesOutAt,
	outcome,
	ROUND_EVERY,
	roundEveryWords,
	type Answer
} from '#lib/rounds.ts';
import { holdersOf, permissionsOn } from '#lib/server/access/index.ts';
import { pairAdded } from '#lib/server/checks/added.ts';
import { asChanges } from '#lib/server/checks/changes.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { enqueueCheck } from '#lib/server/checks/line.ts';
import { diffBlocks } from '#lib/documents/markdown/index.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import {
	account,
	department,
	document,
	documentDepartment,
	draft,
	event,
	foundClash,
	membership,
	organization,
	submission,
	submissionAnswer,
	submissionStep,
	suggestion
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ownerWait } from '#lib/server/documents/owner.ts';
import { collided, loggable } from '#lib/server/errors.ts';
import { arrange, lockDocument, pinnedOnly, sectionsOf, Stop } from '#lib/server/editor/rewrite.ts';
import {
	isId,
	memberOf,
	NOT_FOUND,
	NOT_OWNER,
	ownerOf,
	problem,
	type Done,
	type Member
} from '#lib/server/team/index.ts';
import { clashesOn } from './clash.ts';
import { heldByFound } from './held.ts';
import { LEFT, letGoOfAll } from './leaving.ts';
import { mergeSteps, stepsOf, type Step } from './merge.ts';
import { LINE_REOPENED } from './events.ts';
import { holdForOwner, makeOfficial, sendBack } from './owner.ts';
import { offerPass } from './pass.ts';

export { offerPass };

/** Who the record names for what happens by itself: a round going out. */
export const KAIRAN = 'Kairan';
export const MAX_REASON = 500;
export const NO_LONGER_WAITING = 'This change is not waiting any more. Look at what became of it.';
export const REVISED =
	'This change was revised since you looked at it. Read it again, then answer.';
const HAS_DRAFT =
	'You have a draft of this document already. Submit it or discard it first, then come back to this change.';
/** How many changes of one person a document holds: waiting, or back with them and not picked up yet. */
export const MAX_OPEN_CHANGES = 20;
const TOO_MANY_OPEN = `You have ${MAX_OPEN_CHANGES} changes on this document that wait for an answer or came back to you. Take one back and let it go, or wait until one is settled, then submit this.`;
/** Most documents one run of the schedule looks at; the rest wait for the next, or for a reader. */
const MOST_DOCUMENTS = 500;

/** A waiting change without its text, which is read only to make it. */
export type Waiting = Omit<typeof submission.$inferSelect, 'text'>;
const WITHOUT_TEXT = {
	id: submission.id,
	documentId: submission.documentId,
	organizationId: submission.organizationId,
	accountId: submission.accountId,
	status: submission.status,
	baseVersion: submission.baseVersion,
	reason: submission.reason,
	submittedAt: submission.submittedAt,
	revision: submission.revision,
	revisedAt: submission.revisedAt,
	revisionReason: submission.revisionReason,
	renumbered: submission.renumbered,
	outAt: submission.outAt,
	deadline: submission.deadline,
	heldAt: submission.heldAt,
	ownerDueAt: submission.ownerDueAt,
	settledAt: submission.settledAt,
	backWhy: submission.backWhy,
	handledAt: submission.handledAt
};

/** Whether a document's changes wait for agreement, and how its rounds run. */
export type Gate = { gated: boolean; everyHours: number; answerHours: number };

/** A document in departments is gated when any of them is; one in none, when its team's open documents are. */
export async function gateOf(db: Db, documentId: string): Promise<Gate> {
	const [doc] = await db
		.select({
			everyHours: document.roundEveryHours,
			answerHours: document.answerHours,
			open: organization.gated
		})
		.from(document)
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(eq(document.id, documentId));
	if (!doc) return { gated: false, everyHours: 24, answerHours: 48 };
	const placed = await db
		.select({ gated: department.gated })
		.from(documentDepartment)
		.innerJoin(department, eq(department.id, documentDepartment.departmentId))
		.where(eq(documentDepartment.documentId, documentId));
	return {
		gated: placed.length > 0 ? placed.some((d) => d.gated) : doc.open,
		everyHours: doc.everyHours,
		answerHours: doc.answerHours
	};
}

/** The label each of these people has in the team, also once they have left it. */
export async function labelsOf(
	db: Db,
	organizationId: string,
	accountIds: string[]
): Promise<Map<string, string>> {
	if (accountIds.length === 0) return new Map();
	const rows = await db
		.select({ accountId: membership.accountId, label: membership.label })
		.from(membership)
		.where(
			and(
				eq(membership.organizationId, organizationId),
				inArray(membership.accountId, [...new Set(accountIds)])
			)
		)
		.orderBy(asc(membership.joinedAt));
	return new Map(rows.map((r) => [r.accountId, r.label]));
}

/** An entry about a waiting change, with everything that ties it to the document and the change. */
export const entry = (
	change: Pick<Waiting, 'id' | 'documentId' | 'organizationId'>,
	type: string,
	actorLabel: string,
	at: Date,
	rest: Partial<NewEvent> = {}
): NewEvent => ({
	documentId: change.documentId,
	organizationId: change.organizationId,
	submissionId: change.id,
	type,
	actorLabel,
	viaAgent: false,
	at,
	...rest
});

/** The changes waiting on a document, in the order they are settled. */
export const waitingOn = (db: Db, documentId: string): Promise<Waiting[]> =>
	db
		.select(WITHOUT_TEXT)
		.from(submission)
		.where(and(eq(submission.documentId, documentId), eq(submission.status, 'waiting')))
		.orderBy(
			sql`${submission.deadline} asc nulls last`,
			asc(submission.submittedAt),
			submission.id
		);

export const answersOf = (db: Db, submissionIds: string[]) =>
	submissionIds.length === 0
		? Promise.resolve([])
		: db
				.select()
				.from(submissionAnswer)
				.where(inArray(submissionAnswer.submissionId, submissionIds))
				.orderBy(asc(submissionAnswer.accountId));

/** How many changes of this person the document holds that wait, or went back and were not picked up. */
async function openOf(db: Db, documentId: string, accountId: string): Promise<number> {
	return db.$count(
		submission,
		and(
			eq(submission.documentId, documentId),
			eq(submission.accountId, accountId),
			or(
				eq(submission.status, 'waiting'),
				and(eq(submission.status, 'back'), isNull(submission.handledAt))
			)
		)
	);
}

/** When a round last went out on this document. */
export async function lastRoundOf(db: Db, documentId: string): Promise<Date | null> {
	const [row] = await db
		.select({ at: max(submission.outAt) })
		.from(submission)
		.where(and(eq(submission.documentId, documentId), isNotNull(submission.outAt)));
	return row?.at ?? null;
}

type Due =
	| { what: 'settle'; change: Waiting; result: 'agreed' | 'back'; approvers: Set<string> }
	/** Agreed to, but another waiting change says something else about one of its steps. */
	| { what: 'hold'; change: Waiting }
	| { what: 'send'; changes: Waiting[]; approvers: Set<string>; gate: Gate };

/** The next thing that should have happened on this document by `now`, or null when nothing is due. */
async function nextDue(db: Db, documentId: string, now: Date): Promise<Due | null> {
	const waiting = await waitingOn(db, documentId);
	if (waiting.length === 0) return null;
	const approvers = await holdersOf(db, documentId, 'doc:approve');
	// One that waits for the owner is agreed already: its round is over, and the owner answers it.
	const out = waiting.filter((w) => w.deadline !== null && w.ownerDueAt === null);
	const answers = await answersOf(
		db,
		out.map((w) => w.id)
	);
	let clashing: Set<string> | null = null;
	let sameStep: Awaited<ReturnType<typeof clashesOn>> | null = null;
	for (const change of out) {
		// Someone who can no longer approve here stops counting (ADR-0006 rule 5).
		const counted = answers.filter(
			(a) => a.submissionId === change.id && approvers.has(a.accountId)
		);
		// Nobody asked is left, but others may approve by now: they are asked, so a change is never official
		// without anyone who could have objected (ADR-0019 rule 11).
		if (counted.length === 0 && [...approvers].some((id) => id !== change.accountId))
			return { what: 'send', changes: [change], approvers, gate: await gateOf(db, documentId) };
		const result = outcome(
			{
				deadline: change.deadline!,
				answers: counted.map((a) => a.answer),
				authorCounts: approvers.has(change.accountId)
			},
			now
		);
		if (result === 'agreed') {
			// Silence agrees to a change, and never settles a clash (ADR-0006 rule 6).
			// Nor does a clash the checker found, while it is open (ADR-0020 rule 3).
			sameStep ??= await clashesOn(db, documentId, waiting);
			clashing ??= new Set([
				...sameStep.flatMap((c) => c.sides.map((s) => s.change.id)),
				...(await heldByFound(db, documentId, waiting, sameStep))
			]);
			if (clashing.has(change.id)) {
				if (change.heldAt === null) return { what: 'hold', change };
				continue;
			}
		}
		if (result !== 'open') return { what: 'settle', change, result, approvers };
	}
	const held = waiting.filter((w) => w.deadline === null && w.ownerDueAt === null);
	if (held.length === 0) return null;
	const gate = await gateOf(db, documentId);
	const last = await lastRoundOf(db, documentId);
	const due = held.filter(
		(w) => goesOutAt(last, gate.everyHours, w.submittedAt).getTime() <= now.getTime()
	);
	return due.length > 0 ? { what: 'send', changes: due, approvers, gate } : null;
}

/** Nothing was left to do once the lock was held: someone else did it. */
const NOTHING = new Stop(problem('Nothing is due.'));
/** The same answer a second time: no change, and the record keeps only changes. */
const SAME = new Stop(problem('That is your answer already.'));

/**
 * Makes the document what it should be at `now`: changes whose round is due go out, and changes whose
 * deadline has passed, or that everyone has answered, become official or go back. Doing it twice, or
 * from two places at once, changes nothing more. How many things it did.
 */
export function advanceDocument(db: Db, documentId: string, now: Date): Promise<number> {
	// Rounds closing are Kairan's doing, though they run inside a person's request, under their label.
	return asKairan(() => advance(db, documentId, now));
}

async function advance(db: Db, documentId: string, now: Date): Promise<number> {
	if (!isId(documentId)) return 0;
	for (let done = 0; ; done++) {
		if (!(await nextDue(db, documentId, now))) return done;
		const events: NewEvent[] = [];
		let offered = false;
		try {
			await record(
				db,
				() => events,
				async (tx) => {
					const [doc] = await lockDocument(tx, documentId);
					const due = doc ? await nextDue(tx, documentId, now) : null;
					if (!doc || !due) throw NOTHING;
					if (due.what === 'send') await send(tx, due, now, events);
					else if (due.what === 'hold') await hold(tx, due.change, now, events);
					else {
						await settle(tx, { id: documentId, version: doc.version }, due, now, events);
						offered = await offerPass(tx, due.change, now);
					}
				}
			);
			if (offered) void kick();
		} catch (error) {
			if (error === NOTHING) return done;
			throw error;
		}
	}
}

/**
 * `advanceDocument` for a page that only reads: if it cannot be done, the reader still gets the document
 * as it is, and the schedule tries again. Someone who cannot read the document makes nothing happen on it.
 */
export async function catchUp(
	db: Db,
	readerId: string | undefined,
	documentId: string,
	now: Date
): Promise<void> {
	try {
		// Asked first, as nearly always nothing is due.
		if (!readerId || !isId(documentId) || !(await nextDue(db, documentId, now))) return;
		if (!(await permissionsOn(db, readerId, documentId)).has('doc:read')) return;
		await advanceDocument(db, documentId, now);
	} catch (error) {
		console.error(
			'A document could not be brought up to date before it was read:',
			loggable(error)
		);
	}
}

/**
 * catchUp for every document of the reader's team with a waiting change, so a team's zip holds what is
 * official now, as a single download does. Each one still checks that the reader may read it.
 */
export async function catchUpTeam(db: Db, readerId: string | undefined, now: Date): Promise<void> {
	const member = readerId ? await memberOf(db, readerId) : null;
	if (!member) return;
	const documents = await db
		.select({ id: submission.documentId })
		.from(submission)
		.where(
			and(eq(submission.status, 'waiting'), eq(submission.organizationId, member.organizationId))
		)
		.groupBy(submission.documentId)
		.limit(MOST_DOCUMENTS);
	for (const { id } of documents) await catchUp(db, readerId, id, now);
}

/**
 * Everything due by `now`, on every document with a waiting change. A document that fails waits; the rest
 * go on, and at the end it throws. What went wrong is only logged, as `loggable` words it: the error
 * itself can repeat what somebody wrote.
 */
export async function advanceAll(db: Db, now: Date): Promise<number> {
	const documents = await db
		.select({ id: submission.documentId })
		.from(submission)
		// One that waits for the owner keeps its old deadline and needs no round: it must not crowd out the rest.
		.where(and(eq(submission.status, 'waiting'), isNull(submission.ownerDueAt)))
		.groupBy(submission.documentId)
		.orderBy(sql`min(${submission.deadline}) asc nulls last`)
		.limit(MOST_DOCUMENTS);
	let done = 0;
	let failed = 0;
	for (const { id } of documents) {
		try {
			done += await advanceDocument(db, id, now);
		} catch (error) {
			failed++;
			console.error(`Document ${id} could not be brought up to date:`, loggable(error));
		}
	}
	if (failed > 0) throw new Error(`Documents that could not be brought up to date: ${failed}.`);
	return done;
}

/** Asks everyone who may approve here, the author left out, afresh. Nobody to ask: due at once. */
async function ask(
	tx: Db,
	change: Pick<Waiting, 'id' | 'accountId'>,
	approvers: Set<string>,
	answerHours: number,
	now: Date
): Promise<Date> {
	const people = [...approvers].filter((id) => id !== change.accountId);
	await tx.delete(submissionAnswer).where(eq(submissionAnswer.submissionId, change.id));
	if (people.length === 0) return now;
	await tx
		.insert(submissionAnswer)
		.values(people.map((accountId) => ({ submissionId: change.id, accountId })));
	return deadlineOf(now, answerHours);
}

/** Someone who was asked, and cannot approve here any more: what they said does not count. */
const leftOut = (change: Waiting, label: string | undefined, at: Date) =>
	entry(change, 'change.left_out', label ?? 'A member', at, {
		after: 'no longer counted: cannot approve here any more'
	});

async function send(
	tx: Db,
	{ changes, approvers, gate }: Extract<Due, { what: 'send' }>,
	now: Date,
	events: NewEvent[]
): Promise<void> {
	for (const change of changes) {
		// Asked again because nobody asked the first time can approve here any more.
		if (change.outAt) {
			const gone = await answersOf(tx, [change.id]);
			const labels = await labelsOf(
				tx,
				change.organizationId,
				gone.map((a) => a.accountId)
			);
			for (const a of gone) events.push(leftOut(change, labels.get(a.accountId), now));
		}
		const deadline = await ask(tx, change, approvers, gate.answerHours, now);
		// It stays in the round it went out in: asking others does not put off the next one.
		await tx
			.update(submission)
			.set({ outAt: change.outAt ?? now, deadline, heldAt: null })
			.where(eq(submission.id, change.id));
		events.push(entry(change, 'change.out', KAIRAN, now, { after: deadline.toISOString() }));
	}
}

/** When a change that went out closed: at its deadline, whenever that is noticed; before it, once everyone answered. */
const closedAt = (change: Waiting, now: Date) =>
	now.getTime() > change.deadline!.getTime() ? change.deadline! : now;

/** Its time is up, or everyone has answered, and it waits for its clash to be settled. */
async function hold(tx: Db, change: Waiting, now: Date, events: NewEvent[]): Promise<void> {
	const heldAt = closedAt(change, now);
	await tx.update(submission).set({ heldAt }).where(eq(submission.id, change.id));
	events.push(
		entry(change, 'change.held', KAIRAN, heldAt, { after: 'waits until a clash is settled' })
	);
}

async function settle(
	tx: Db,
	doc: { id: string; version: number },
	{ change, result, approvers }: Extract<Due, { what: 'settle' }>,
	now: Date,
	events: NewEvent[]
): Promise<void> {
	// One that a clash held up is official once that is settled (ADR-0006 rule 7).
	const at = change.heldAt ? now : closedAt(change, now);
	const answers = await answersOf(tx, [change.id]);
	const labels = await labelsOf(tx, change.organizationId, [
		change.accountId,
		...answers.map((a) => a.accountId)
	]);
	const label = (id: string) => labels.get(id) ?? 'A member';

	const gone = answers.filter((a) => !approvers.has(a.accountId));
	if (gone.length > 0)
		await tx
			.update(submissionAnswer)
			.set({ leftOut: true })
			.where(
				and(
					eq(submissionAnswer.submissionId, change.id),
					inArray(
						submissionAnswer.accountId,
						gone.map((a) => a.accountId)
					)
				)
			);
	for (const a of answers) {
		if (!approvers.has(a.accountId)) events.push(leftOut(change, label(a.accountId), at));
		else if (a.answer === null)
			events.push(
				entry(change, 'change.silent', label(a.accountId), at, {
					after: 'no response, counted as agreeing'
				})
			);
	}

	const author = label(change.accountId);
	const back = (why: NonNullable<Waiting['backWhy']>) =>
		sendBack(tx, change, why, author, at, now, events);
	// Its author left the team as it was submitted: leaving sends a change back at once, and this one too
	// goes back rather than become official without them (ADR-0026 rule 5).
	const departed = await authorGone(tx, change);
	if (departed) {
		await back(LEFT);
		if (departed === 'deleted') await letGoOfAll(tx, change.accountId, now);
		return;
	}
	if (result === 'back') return back('objected');

	// With owner sign-off on, an agreed change is not official until the owner says yes (ADR-0037 rule 3):
	// it stays waiting, since `at`. Asked here, under the lock, so nothing slips past a switch made meanwhile.
	const owner = await ownerWait(tx, doc.id, change.accountId);
	if (owner) return holdForOwner(tx, change, owner, at, events);

	const why = await makeOfficial(tx, doc, change, author, at, now, events);
	if (why) return back(why);
}

/**
 * A step a change adds has a made-up id until the change is official, when it becomes a section of its own.
 * A clash the checker found, or a suggestion it made, names the step by the made-up id: it is rewritten to the real one, pairing the
 * added steps with the 'section.added' entries as the checker's input does (`pairAdded`: same words first,
 * order to break ties). Call it before the change's steps are forgotten.
 */
export async function nameAddedSteps(
	tx: Db,
	submissionId: string,
	made: NewEvent[]
): Promise<void> {
	const steps = (await stepsKept(tx, submissionId)).filter((s) => s.kind === 'added');
	const real = pairAdded(
		steps.map((s) => ({ after: s.after })),
		made
			.filter((e) => e.type === 'section.added')
			.map((e) => ({ sectionId: e.sectionId ?? null, after: e.after ?? null }))
	);
	for (const [i, step] of steps.entries()) {
		const id = real[i];
		if (!id) continue;
		await tx
			.update(foundClash)
			.set({ sectionId: id })
			.where(
				and(eq(foundClash.submissionId, submissionId), eq(foundClash.sectionId, step.sectionId))
			);
		await tx
			.update(foundClash)
			.set({ otherSectionId: id })
			.where(
				and(
					eq(foundClash.otherSubmissionId, submissionId),
					eq(foundClash.otherSectionId, step.sectionId)
				)
			);
		// A wording suggestion for the step follows it too, so its last editor is still offered it.
		await tx
			.update(suggestion)
			.set({ sectionId: id })
			.where(
				and(eq(suggestion.submissionId, submissionId), eq(suggestion.sectionId, step.sectionId))
			);
	}
}

/** Whether a change's author is no longer in its team: removed, or their account deleted. */
export async function authorGone(
	tx: Db,
	change: Pick<Waiting, 'accountId' | 'organizationId'>
): Promise<'removed' | 'deleted' | null> {
	const [author] = await tx
		.select({ deletedAt: account.deletedAt, membership: membership.id })
		.from(account)
		.leftJoin(
			membership,
			and(
				eq(membership.accountId, account.id),
				eq(membership.organizationId, change.organizationId),
				isNull(membership.removedAt)
			)
		)
		.where(eq(account.id, change.accountId));
	if (!author || author.deletedAt) return 'deleted';
	return author.membership ? null : 'removed';
}

/** Deletes what a change would have made, once nobody needs it: the record keeps what became official. */
export async function forget(tx: Db, submissionId: string): Promise<void> {
	await tx.update(submission).set({ text: null }).where(eq(submission.id, submissionId));
	await tx.delete(submissionStep).where(eq(submissionStep.submissionId, submissionId));
}

/**
 * Work on texts alone, no database, or null when it fails. A change that cannot be put together then goes
 * back to its author, instead of keeping its document from moving on for everyone.
 */
export function orNull<T>(work: () => T): T | null {
	try {
		return work();
	} catch (error) {
		console.error('A waiting change could not be put together:', loggable(error));
		return null;
	}
}

export const putTogether = (current: Parameters<typeof mergeSteps>[0], steps: Step[]) =>
	orNull(() => mergeSteps(current, steps));

export async function stepsKept(db: Db, submissionId: string) {
	return db
		.select()
		.from(submissionStep)
		.where(eq(submissionStep.submissionId, submissionId))
		.orderBy(asc(submissionStep.place));
}

/** What a change holds: the whole text it makes of `baseVersion`, and its steps. */
export type Written = { baseVersion: number; text: string; renumbered: number; steps: Step[] };

/** Puts these steps in place of the ones the change has. */
export async function keepSteps(tx: Db, submissionId: string, steps: Step[]): Promise<void> {
	await tx.delete(submissionStep).where(eq(submissionStep.submissionId, submissionId));
	if (steps.length > 0)
		await tx
			.insert(submissionStep)
			.values(steps.map((s, place) => ({ ...s, place, submissionId })));
}

/**
 * Writes a waiting change anew. If it went out already, everyone is asked again with the time to answer
 * starting over (ADR-0019 rule 5), and `reason` shows in Pending.
 */
export async function revise(
	tx: Db,
	change: Waiting,
	{ steps, ...written }: Written,
	by: { label: string; reason: string },
	now: Date,
	events: NewEvent[]
): Promise<void> {
	const asked = change.outAt
		? {
				deadline: await ask(
					tx,
					change,
					await holdersOf(tx, change.documentId, 'doc:approve'),
					(await gateOf(tx, change.documentId)).answerHours,
					now
				)
			}
		: {};
	await tx
		.update(submission)
		.set({
			...written,
			...asked,
			heldAt: null,
			// A change revised while it waits for the owner goes back through the document's rules (ADR-0037).
			ownerDueAt: null,
			revision: change.revision + 1,
			revisedAt: now,
			revisionReason: by.reason
		})
		.where(eq(submission.id, change.id));
	await keepSteps(tx, change.id, steps);
	events.push(entry(change, 'change.revised', by.label, now, { reason: by.reason }));
	// One that never went out, and needs no round, waits for the owner afresh: every way of revising it ends
	// here, so none sends it into a round nobody asked for (ADR-0037 rule 3).
	if (!change.outAt) {
		const approvers = await holdersOf(tx, change.documentId, 'doc:approve');
		const round =
			(await gateOf(tx, change.documentId)).gated &&
			[...approvers].some((id) => id !== change.accountId);
		const owner = round ? null : await ownerWait(tx, change.documentId, change.accountId);
		if (owner) await holdForOwner(tx, change, owner, now, events);
	}
	// The new version is checked afresh. Whoever called this calls `kick()` once it has committed.
	await enqueueCheck(tx, {
		documentId: change.documentId,
		organizationId: change.organizationId,
		submissionId: change.id,
		revision: change.revision + 1,
		changes: asChanges(steps, by.reason),
		now
	});
}

/**
 * Puts a reviewed draft among the waiting changes, instead of into the text: a change of its own, or,
 * when the draft revises one that still waits, in its place. Revised after it went out, it asks everyone
 * again, with the time to answer starting over. Called by `submitDraft`, which has checked everything a
 * direct change needs; `check` looks at it again under the document's lock and throws to stop. One person
 * holds at most MAX_OPEN_CHANGES on a document; one more throws too. `also` are further entries written
 * in the same `record()` call (ADR-0038); one without a `submissionId` names the change this made.
 */
export async function submitForAgreement(
	db: Db,
	input: {
		member: Member;
		accountId: string;
		document: { id: string; version: number };
		draft: { text: string; submissionId: string | null };
		reason: string;
		/** The text is the actor's own draft, which goes with the submission. False (the default): their draft stays. */
		fromDraft?: boolean;
		/**
		 * No round is needed, but the owner's sign-off is (ADR-0037 rule 3): the change waits for the owner at once.
		 * Asked again under the document's lock: a document that no longer asks for it stops the call with 'Try again.'
		 */
		signOffNow?: boolean;
		/** A step the new words always pair to, whatever they look like (a reopen of a line, ADR-0038 rule 3). */
		pin?: string | null;
	},
	check: (tx: Db) => Promise<void>,
	now: Date,
	also: NewEvent[] = []
): Promise<void> {
	const { member, accountId, document: doc, reason } = input;
	const events: NewEvent[] = [];
	await record(
		db,
		() => events,
		async (tx) => {
			await check(tx);
			const base = await sectionsOf(tx, doc.id);
			const revised = input.draft.submissionId
				? (await waitingOn(tx, doc.id)).find(
						(w) => w.id === input.draft.submissionId && w.accountId === accountId
					)
				: undefined;
			// A reopen of a line pairs its new words to that line, also when its author revises it, but only while the
			// words still make one edit of that line (ADR-0038 rule 3): a revision that makes more is paired as any other.
			let pin = input.pin ?? null;
			if (!pin && revised) {
				const [reopened] = await tx
					.select({ sectionId: event.sectionId })
					.from(event)
					.where(
						and(
							eq(event.documentId, doc.id),
							eq(event.submissionId, revised.id),
							eq(event.type, LINE_REOPENED)
						)
					)
					.limit(1);
				pin = reopened?.sectionId ?? null;
			}
			const changes =
				(pin ? pinnedOnly(base, input.draft.text, pin) : null) ??
				diffBlocks(base, input.draft.text);
			const { steps, renumbered } = stepsOf(base, changes, arrange(base, changes));
			const written = {
				baseVersion: doc.version,
				text: input.draft.text,
				// Left out of the steps, so their number is kept, to be said beside them.
				renumbered: renumbered.length
			};
			// The change the entries of `also` name when they leave it out: the one revised, else the one made.
			let ofThis: string | undefined = revised?.id;
			const owner = input.signOffNow ? await ownerWait(tx, doc.id, accountId) : null;
			if (input.signOffNow && !owner) throw new Stop(problem('Try again.'));
			if (revised)
				await revise(
					tx,
					revised,
					{ ...written, steps },
					{ label: member.label, reason },
					now,
					events
				);
			if (!revised) {
				if ((await openOf(tx, doc.id, accountId)) >= MAX_OPEN_CHANGES)
					throw new Stop(problem(TOO_MANY_OPEN));
				const [made] = await tx
					.insert(submission)
					.values({
						...written,
						documentId: doc.id,
						organizationId: member.organizationId,
						accountId,
						status: 'waiting',
						reason,
						submittedAt: now
					})
					.returning({
						id: submission.id,
						documentId: submission.documentId,
						organizationId: submission.organizationId
					});
				ofThis = made!.id;
				await keepSteps(tx, made!.id, steps);
				events.push(entry(made!, 'change.submitted', member.label, now, { reason }));
				if (owner) await holdForOwner(tx, made!, owner, now, events);
				await enqueueCheck(tx, {
					documentId: made!.documentId,
					organizationId: made!.organizationId,
					submissionId: made!.id,
					revision: 1,
					changes: asChanges(steps, reason),
					now
				});
			}
			// Entries the caller adds to this change (a reopen's, ADR-0038): written with it, in the same call. One
			// that leaves `submissionId` out (not null) names the change this made or revised.
			for (const e of also)
				events.push(e.submissionId === undefined ? { ...e, submissionId: ofThis } : e);
			if (input.fromDraft)
				await tx
					.delete(draft)
					.where(and(eq(draft.documentId, doc.id), eq(draft.accountId, accountId)));
		}
	);
	// Not waited for: the check is the worker's, and a submit is done without it.
	void kick();
	// The change is saved. Moving the document on is a change of its own: if it meets another and the database undoes
	// it, the next visit or the schedule does it (doing it twice changes nothing more), and nobody is asked to send
	// again what was sent.
	try {
		await advanceDocument(db, doc.id, now);
	} catch (error) {
		if (!collided(error)) throw error;
		// Said in the log, as catchUp does: if these were frequent, someone should know.
		console.error('A document could not be moved on after a change was sent:', loggable(error));
	}
}

/** The actor's membership, when they can read the document and it is their team's. */
export async function reader(db: Db, actorId: string, documentId: unknown) {
	const member = await memberOf(db, actorId);
	if (!member || !isId(documentId)) return null;
	const permissions = await permissionsOn(db, actorId, documentId);
	return permissions.has('doc:read') ? { member, permissions } : null;
}

export async function changeOn(db: Db, documentId: string, submissionId: unknown) {
	if (!isId(submissionId)) return null;
	const [found] = await db
		.select()
		.from(submission)
		.where(and(eq(submission.id, submissionId), eq(submission.documentId, documentId)));
	return found ?? null;
}

/** The answer of a write that a `Stop` left. */
export async function stopped<T extends object>(work: Promise<Done<T>>): Promise<Done<T>> {
	try {
		return await work;
	} catch (error) {
		if (error instanceof Stop) return error.answer;
		throw error;
	}
}

/**
 * Agrees to a waiting change, or objects with a reason (1 to 500 characters). Only someone who was asked
 * and may still approve here; they may answer again until it closes, and the last answer counts.
 * `revision` is the one they were shown: a change revised since is refused, so nobody answers a text they
 * have not seen. When this was the last answer missing, the change is settled at once.
 */
export async function answerChange(
	db: Db,
	actorId: string,
	documentId: string,
	input: { submissionId: string; revision: number; answer: string; reason?: string },
	now: Date
): Promise<Done> {
	const who = await reader(db, actorId, documentId);
	if (!who) return problem(NOT_FOUND);
	if (input?.answer !== 'agree' && input?.answer !== 'object') return problem('Agree or object.');
	const answer: Answer = input.answer;
	const typed = (typeof input.reason === 'string' ? input.reason : '').trim();
	if (answer === 'object' && typed === '') return problem('Say why you object.');
	if (typed.length > MAX_REASON) return problem(`Keep the reason under ${MAX_REASON} characters.`);
	const reason = answer === 'object' ? typed : null;
	await advanceDocument(db, documentId, now);
	const change = await changeOn(db, documentId, input.submissionId);
	if (!change) return problem(NOT_FOUND);

	const events: NewEvent[] = [];
	const done = await stopped(
		record(
			db,
			() => events,
			async (tx) => {
				await lockDocument(tx, documentId);
				const held = await changeOn(tx, documentId, change.id);
				// One that waits for the owner is agreed already: its round is over, whatever its deadline says.
				if (
					!held ||
					held.status !== 'waiting' ||
					!held.deadline ||
					held.deadline <= now ||
					held.ownerDueAt !== null
				)
					throw new Stop(problem(NO_LONGER_WAITING));
				if (held.revision !== input.revision) throw new Stop(problem(REVISED));
				const mine = (await answersOf(tx, [held.id])).find((a) => a.accountId === actorId);
				if (!mine || !(await permissionsOn(tx, actorId, documentId)).has('doc:approve'))
					throw new Stop(problem('You were not asked about this change.'));
				if (mine.answer === answer && mine.reason === reason) throw SAME;
				await tx
					.update(submissionAnswer)
					.set({ answer, reason, answeredAt: now })
					.where(
						and(eq(submissionAnswer.submissionId, held.id), eq(submissionAnswer.accountId, actorId))
					);
				events.push(
					entry(held, 'change.answered', who.member.label, now, {
						before: mine.answer,
						after: answer,
						reason
					})
				);
				return { ok: true as const };
			}
		)
	);
	if (!done.ok && done !== SAME.answer) return done;
	await advanceDocument(db, documentId, now);
	return { ok: true };
}

/** The author takes a waiting change back: it stops waiting, and is with them as one that was sent back is. */
export async function takeBack(
	db: Db,
	actorId: string,
	documentId: string,
	submissionId: string,
	now: Date
): Promise<Done> {
	const who = await reader(db, actorId, documentId);
	if (!who) return problem(NOT_FOUND);
	await advanceDocument(db, documentId, now);
	const change = await changeOn(db, documentId, submissionId);
	if (!change || change.accountId !== actorId) return problem(NOT_FOUND);
	let offered = false;
	const done = await stopped(
		record(
			db,
			[entry(change, 'change.taken_back', who.member.label, now, { reason: change.reason })],
			async (tx) => {
				await lockDocument(tx, documentId);
				const held = await changeOn(tx, documentId, change.id);
				if (held?.status !== 'waiting') throw new Stop(problem(NO_LONGER_WAITING));
				await tx
					.update(submission)
					.set({ status: 'back', backWhy: 'taken', settledAt: now })
					.where(eq(submission.id, change.id));
				// It may have been the last of its send-out to be settled.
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
 * Opens one of the author's own changes as their draft: one that waits, to revise it, or one that went
 * back, to start again from it. On a text that has moved on, the draft is the change made on it when its
 * steps still fit; when they do not, it is the text as it was submitted, and the editor says that the
 * document changed since. Writes no event: like every draft, it is the author's own workspace.
 * Refused, with nothing changed, while the document is archived.
 */
export async function openAsDraft(
	db: Db,
	actorId: string,
	documentId: string,
	submissionId: string,
	now: Date
): Promise<Done> {
	const who = await reader(db, actorId, documentId);
	if (!who?.permissions.has('doc:edit')) return problem(NOT_FOUND);
	await advanceDocument(db, documentId, now);
	return stopped(
		db.transaction(async (tx) => {
			const [doc] = await lockDocument(tx, documentId);
			// An archived document cannot be edited: the change stays as it is, to open once it is back.
			const [row] = await tx
				.select({ archivedAt: document.archivedAt })
				.from(document)
				.where(eq(document.id, documentId));
			if (row?.archivedAt) throw new Stop(problem(NOT_FOUND));
			const change = await changeOn(tx, documentId, submissionId);
			if (!doc || !change || change.accountId !== actorId) throw new Stop(problem(NOT_FOUND));
			const waits = change.status === 'waiting';
			if (change.text === null || (!waits && (change.status !== 'back' || change.handledAt)))
				throw new Stop(problem(NO_LONGER_WAITING));
			const [mine] = await tx
				.select({ submissionId: draft.submissionId })
				.from(draft)
				.where(and(eq(draft.documentId, documentId), eq(draft.accountId, actorId)));
			if (mine) {
				if (waits && mine.submissionId === change.id) return { ok: true as const };
				throw new Stop(problem(HAS_DRAFT));
			}
			const merged =
				change.baseVersion === doc.version
					? null
					: putTogether(await sectionsOf(tx, documentId), await stepsKept(tx, change.id));
			await tx.insert(draft).values({
				documentId,
				accountId: actorId,
				text: merged ?? change.text,
				baseVersion: merged === null ? change.baseVersion : doc.version,
				savedAt: now,
				submissionId: waits ? change.id : null
			});
			if (!waits) {
				await tx.update(submission).set({ handledAt: now }).where(eq(submission.id, change.id));
				await forget(tx, change.id);
			}
			return { ok: true as const };
		})
	);
}

/** The author lets go of a change that went back to them. Its text is deleted; the record keeps what happened. */
export async function letGo(
	db: Db,
	actorId: string,
	documentId: string,
	submissionId: string,
	now: Date
): Promise<Done> {
	if (!(await reader(db, actorId, documentId))) return problem(NOT_FOUND);
	const change = await changeOn(db, documentId, submissionId);
	if (!change || change.accountId !== actorId || change.status !== 'back')
		return problem(NOT_FOUND);
	await db.transaction(async (tx) => {
		await lockDocument(tx, documentId);
		const [held] = await tx
			.update(submission)
			.set({ handledAt: now })
			.where(and(eq(submission.id, change.id), isNull(submission.handledAt)))
			.returning({ id: submission.id });
		if (held) await forget(tx, held.id);
	});
	return { ok: true };
}

/** How the rounds of one document run: how often they go out, and how long people have. The team owner only. */
export async function setRounds(
	db: Db,
	actorId: string,
	documentId: string,
	input: { everyHours: number; answerHours: number },
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	if (!isId(documentId)) return problem(NOT_FOUND);
	const [doc] = await db
		.select({
			id: document.id,
			everyHours: document.roundEveryHours,
			answerHours: document.answerHours
		})
		.from(document)
		.where(and(eq(document.id, documentId), eq(document.organizationId, owner.organizationId)));
	if (!doc) return problem(NOT_FOUND);
	const { everyHours, answerHours } = input ?? {};
	if (
		!ROUND_EVERY.some((r) => r.hours === everyHours) ||
		!ANSWER_WITHIN.some((a) => a.hours === answerHours)
	)
		return problem('Pick one of the times in the list.');
	if (everyHours === doc.everyHours && answerHours === doc.answerHours) return { ok: true };
	const words = (every: number, answer: number) =>
		`${roundEveryWords(every)}, with ${answerWithinWords(answer)} to answer`;
	await record(
		db,
		[
			{
				documentId: doc.id,
				organizationId: owner.organizationId,
				type: 'document.rounds',
				actorLabel: owner.label,
				viaAgent: false,
				at: now,
				before: words(doc.everyHours, doc.answerHours),
				after: words(everyHours, answerHours)
			}
		],
		async (tx) => {
			await lockDocument(tx, doc.id);
			await tx
				.update(document)
				.set({ roundEveryHours: everyHours, answerHours })
				.where(eq(document.id, doc.id));
		}
	);
	await advanceDocument(db, doc.id, now);
	return { ok: true };
}

/** The newest change of the author's own on this document that still waits and that their draft revises. */
export async function draftRevises(
	db: Db,
	actorId: string,
	documentId: string
): Promise<{ id: string; asked: boolean } | null> {
	const [row] = await db
		.select({ id: submission.id, outAt: submission.outAt })
		.from(draft)
		.innerJoin(submission, eq(submission.id, draft.submissionId))
		.where(
			and(
				eq(draft.documentId, documentId),
				eq(draft.accountId, actorId),
				eq(submission.status, 'waiting')
			)
		)
		.orderBy(desc(submission.submittedAt))
		.limit(1);
	return row ? { id: row.id, asked: row.outAt !== null } : null;
}
