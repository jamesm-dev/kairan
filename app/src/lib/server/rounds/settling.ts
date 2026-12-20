/**
 * Answering a clash (ADR-0018 rule 5, ADR-0020): each author of a version keeps theirs, accepts another's,
 * or writes one that combines them; the team owner may settle it for everyone. Giving up a version takes
 * that one step out of a change, and the rest of the change goes on as it was.
 *
 * The rules of `index.ts` hold here too: the actor is looked up on every call, every write is one
 * `record()` call made holding the document's row lock, which looks again at what it decides on, and a
 * clash the actor is not shown, or is no part of, is "not found".
 */
import { and, desc, eq, inArray } from 'drizzle-orm';
import { diffBlocks } from '#lib/documents/markdown/index.ts';
import { asChanges } from '#lib/server/checks/changes.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { enqueueCheck } from '#lib/server/checks/line.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { checkEntry, foundClash, submission, submissionStep } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import {
	arrange,
	lockDocument,
	sectionsOf,
	Stop,
	type Section
} from '#lib/server/editor/rewrite.ts';
import { checkText } from '#lib/server/editor/text.ts';
import { NOT_FOUND, problem, type Done, type Member } from '#lib/server/team/index.ts';
import type { TieBreaker } from '#lib/owners.ts';
import {
	breakerOf,
	clashesOn,
	keeps,
	needsReason,
	seenOf,
	standingOn,
	type Clash,
	type Side
} from './clash.ts';
import { CLASH_ACCEPTED, CLASH_SETTLED } from './events.ts';
import { letGoOfAll } from './leaving.ts';
import { offerPass } from './pass.ts';
import {
	advanceDocument,
	authorGone,
	entry,
	forget,
	keepSteps,
	putTogether,
	reader,
	revise,
	stepsKept,
	stopped,
	waitingOn,
	type Waiting
} from './index.ts';
import {
	reworded,
	sameWords,
	stepsOf,
	versionOf,
	withoutStep,
	withVersion,
	type Step
} from './merge.ts';

/** How long the reason of a tie-break may be, as for an answer in a round. */
const MAX_WHY = 500;
const SETTLED = 'This clash is settled already. Look at what became of it.';
const MOVED_ON = 'Another version came in since you looked at this. Read them again, then answer.';
const NOT_WITHOUT =
	'Your change does not work without this step. Take the change back, then edit it again.';
const ONE_STEP =
	'Write it as one step. To add or move steps, revise your change instead: it is under Pending.';

/** Which clash, and what the person was shown of it (`seenOf`). */
export type ClashInput = { sectionId: string; seen: string };

type Held = {
	tx: Db;
	doc: { id: string; version: number };
	sections: Section[];
	/** The step as it is. */
	step: Section;
	clash: Clash;
	member: Member;
	/** Who breaks ties here: the team owner, the document's owner, or the creator when there is neither. */
	breaker: TieBreaker | null;
	events: NewEvent[];
	/** Set when a pass was queued: `kick()` is called once the change has committed. */
	later: { kick: boolean };
};

/** Looks at the clash again holding the document's lock, then writes what `work` does about it. */
async function settling(
	db: Db,
	actorId: string,
	documentId: string,
	input: ClashInput,
	may: 'read' | 'edit',
	work: (held: Held) => Promise<void>,
	now: Date
): Promise<Done> {
	const who = await reader(db, actorId, documentId);
	if (!who || (may === 'edit' && !who.permissions.has('doc:edit'))) return problem(NOT_FOUND);
	await advanceDocument(db, documentId, now);
	const events: NewEvent[] = [];
	const later = { kick: false };
	const done = await stopped(
		record(
			db,
			() => events,
			async (tx) => {
				const [doc] = await lockDocument(tx, documentId);
				const clashes = await clashesOn(tx, documentId, await waitingOn(tx, documentId));
				const clash = clashes.find((c) => c.sectionId === input?.sectionId);
				const sections = await sectionsOf(tx, documentId);
				const step = sections.find((s) => s.id === clash?.sectionId);
				if (!doc || !clash || !step) throw new Stop(problem(SETTLED));
				const { member } = who;
				const breaker = breakerOf(await standingOn(tx, documentId, actorId));
				if (!breaker && !clash.sides.some((s) => s.change.accountId === actorId))
					throw new Stop(problem(NOT_FOUND));
				if (seenOf(clash) !== input.seen) throw new Stop(problem(MOVED_ON));
				const { version } = doc;
				await work({
					tx,
					doc: { id: documentId, version },
					sections,
					step,
					clash,
					member,
					breaker,
					events,
					later
				});
				return { ok: true as const };
			}
		)
	);
	// A change that waited only for this is official now.
	if (done.ok) {
		if (later.kick) void kick();
		await advanceDocument(db, documentId, now);
	}
	return done;
}

const ownOf = (clash: Clash, actorId: string) =>
	clash.sides.filter((s) => s.change.accountId === actorId);

/**
 * An author keeps their version. It settles nothing by itself: the others see it, and a version that comes
 * in later asks them again.
 */
export function keepVersion(
	db: Db,
	actorId: string,
	documentId: string,
	input: ClashInput,
	now: Date
): Promise<Done> {
	return settling(
		db,
		actorId,
		documentId,
		input,
		'read',
		async ({ tx, clash, member, events }) => {
			const own = ownOf(clash, actorId);
			if (own.length === 0) throw new Stop(problem(NOT_FOUND));
			if (own.every((s) => keeps(clash, s)))
				throw new Stop(problem('That is your answer already.'));
			const keptAgainst = clash.sides
				.filter((s) => !own.includes(s))
				.map((s) => s.mark)
				.join(' ');
			for (const { change } of own) {
				const { sectionId } = clash;
				await tx
					.update(submissionStep)
					.set({ keptAgainst })
					.where(
						and(eq(submissionStep.submissionId, change.id), eq(submissionStep.sectionId, sectionId))
					);
				const after = versionOf(await stepsKept(tx, change.id), sectionId);
				events.push(entry(change, 'clash.kept', member.label, now, { sectionId, after }));
			}
		},
		now
	);
}

/**
 * Takes the version of the change `take`. An author gives up their own for it, and a clash with others is
 * still open; the team owner settles it: every other version is given up, and so does the creator when the
 * team has no owner, who must say why (ADR-0006 rule 9). A change left with nothing to do ends: with its
 * author's own answer it is gone, and by the tie-breaker's it goes back to its author.
 */
export function takeVersion(
	db: Db,
	actorId: string,
	documentId: string,
	input: ClashInput & { take: string; reason?: string },
	now: Date
): Promise<Done> {
	return settling(
		db,
		actorId,
		documentId,
		input,
		'read',
		async (held) => {
			const { tx, clash, step, member, breaker, events } = held;
			const taken = clash.sides.find((s) => s.change.id === input.take);
			if (!taken) throw new Stop(problem(SETTLED));
			const given = breaker
				? clash.sides.filter((s) => s !== taken)
				: ownOf(clash, actorId).filter((s) => s !== taken);
			if (!breaker && taken.change.accountId === actorId)
				throw new Stop(problem('That is your own version.'));
			// Said by the document's owner or a creator, it is a tie-break nobody else was asked for: everyone sees why.
			const why = typeof input.reason === 'string' ? input.reason.trim() : '';
			if (needsReason(breaker) && why === '')
				throw new Stop(problem('Say why you settle it this way: everyone sees it.'));
			if (why.length > MAX_WHY)
				throw new Stop(problem(`Keep the reason under ${MAX_WHY} characters.`));
			const version = versionOf(await stepsKept(tx, taken.change.id), clash.sectionId);
			events.push(
				entry(taken.change, breaker ? CLASH_SETTLED : CLASH_ACCEPTED, member.label, now, {
					sectionId: clash.sectionId,
					before: step.text,
					after: version,
					...(breaker && why !== '' ? { reason: why } : {})
				})
			);
			for (const side of given)
				await giveUp(held, side, version, side.change.accountId === actorId, now);
		},
		now
	);
}

/** Takes the step out of a change whose version of it is given up. `own`: by its author's own answer. */
async function giveUp(
	{ tx, doc, sections, clash, member, events, later }: Held,
	{ change }: Side,
	instead: string | null,
	own: boolean,
	now: Date
): Promise<void> {
	const offered = await takeStepOut(
		tx,
		doc,
		sections,
		change,
		clash.sectionId,
		instead,
		own,
		member.label,
		now,
		events
	);
	if (offered) later.kick = true;
}

/**
 * Takes one step out of a waiting change whose version of it is given up, the rest of it going on as it
 * was (ADR-0020 rule 4). `own`: by its author's own answer; else it goes back to its author, who can start
 * again from it. Shared with the clashes the checker finds. Whether something was queued for the worker (a
 * pass, or a fresh check of the steps kept): the caller calls `kick()` after the commit when it was.
 */
export async function takeStepOut(
	tx: Db,
	doc: { id: string; version: number },
	sections: Section[],
	change: Waiting,
	sectionId: string,
	instead: string | null,
	own: boolean,
	label: string,
	now: Date,
	events: NewEvent[]
): Promise<boolean> {
	const steps = await stepsKept(tx, change.id);
	// A step reworded so much that it reads as one removed and another added in its place is one step: the
	// clash may name the added one, and giving it up gives up the removed one too.
	const base = steps.find((s) => s.sectionId === sectionId)?.replaces ?? sectionId;
	const rest = withoutStep(steps, base);
	events.push(
		entry(change, 'clash.dropped', label, now, {
			// The step as the record knows it: the official line a replacing step stood in for.
			sectionId: base,
			before: versionOf(steps, base),
			after: instead
		})
	);
	const written = rest.length > 0 ? writtenWith(sections, doc.version, rest) : null;
	if (written) {
		const { steps: kept, ...columns } = written;
		// One that waits for the owner is revised by this, so an owner looking at the page from before is
		// refused rather than approving less than they saw (ADR-0037 rule 5).
		const forOwner = change.ownerDueAt !== null;
		// Only the number moves: the author's reason and the time they revised stay as they were.
		const reason = change.revisionReason ?? change.reason;
		const revision = forOwner ? change.revision + 1 : change.revision;
		await tx
			.update(submission)
			.set({
				...columns,
				...(forOwner ? { revision } : {})
			})
			.where(eq(submission.id, change.id));
		await keepSteps(tx, change.id, kept);
		// A found clash is about one revision of its change: the ones on the steps kept go on to the new one, and
		// the one on the step given up is over (ADR-0032).
		if (forOwner)
			await tx
				.update(foundClash)
				.set({ revision })
				.where(
					and(
						eq(foundClash.submissionId, change.id),
						eq(foundClash.status, 'open'),
						inArray(
							foundClash.sectionId,
							kept.map((s) => s.sectionId)
						)
					)
				);
		// A check of the change that has not finished read the steps it had: it is replaced by one of the steps
		// kept, at the revision it now is.
		const unfinished = await tx
			.select({ id: checkEntry.id, status: checkEntry.status })
			.from(checkEntry)
			.where(
				and(
					eq(checkEntry.kind, 'check'),
					eq(checkEntry.submissionId, change.id),
					inArray(checkEntry.status, ['waiting', 'taken'])
				)
			);
		if (unfinished.length === 0) {
			// A check that finished read what is left, as far as it goes: nothing is queued (a second one would find
			// the same clash twice). The newest follows the change to its new revision, so Pending still finds it.
			if (forOwner) {
				const [newest] = await tx
					.select({ id: checkEntry.id })
					.from(checkEntry)
					.where(
						and(
							eq(checkEntry.kind, 'check'),
							eq(checkEntry.submissionId, change.id),
							eq(checkEntry.revision, change.revision)
						)
					)
					.orderBy(desc(checkEntry.enqueuedAt), desc(checkEntry.id))
					.limit(1);
				if (newest)
					await tx.update(checkEntry).set({ revision }).where(eq(checkEntry.id, newest.id));
			}
			return false;
		}
		// Only those that wait are closed. One a worker has taken is its own: it sees the snapshot is stale, finishes
		// it quietly and keeps its checker and tokens, so pace and cost stay right.
		const waiting = unfinished.filter((e) => e.status === 'waiting').map((e) => e.id);
		if (waiting.length > 0)
			await tx
				.update(checkEntry)
				.set({ status: 'done', changes: null, checker: null, finishedAt: now })
				.where(inArray(checkEntry.id, waiting));
		await enqueueCheck(tx, {
			documentId: change.documentId,
			organizationId: change.organizationId,
			submissionId: change.id,
			revision,
			changes: asChanges(kept, reason),
			now
		});
		return true;
	}
	if (rest.length > 0 && own) throw new Stop(problem(NOT_WITHOUT));
	// Nothing is left of it, or nothing that can be made: it is over. Its author has seen that when they
	// chose it themselves; when the owner did, they find it back with them, to start again from.
	await tx
		.update(submission)
		.set({ status: 'back', backWhy: 'settled', settledAt: now, handledAt: own ? now : null })
		.where(eq(submission.id, change.id));
	if (own) await forget(tx, change.id);
	// One whose author's account is gone goes with it, as their drafts did (ADR-0026 rule 4).
	else if ((await authorGone(tx, change)) === 'deleted')
		await letGoOfAll(tx, change.accountId, now);
	// This may be the last change of a send-out to be settled: a pass over the new version is offered.
	// Whoever called this calls `kick()` once it has committed, when this says true.
	return offerPass(tx, change, now);
}

/** A change with these steps, made on the text there is. Null when they cannot be put together. */
export function writtenWith(sections: Section[], version: number, steps: Step[]) {
	const text = putTogether(sections, steps);
	if (text === null) return null;
	const changes = diffBlocks(sections, text);
	const { renumbered } = stepsOf(sections, changes, arrange(sections, changes));
	return { baseVersion: version, text, renumbered: renumbered.length, steps };
}

/**
 * An author writes one version out of the others: `words`, without the step's number or bullet. It becomes
 * their change's version of the step, so people who were asked about the change are asked again, and the
 * other authors answer it like any version. `change`: which of their changes it goes into.
 */
export async function combineVersions(
	db: Db,
	actorId: string,
	documentId: string,
	input: ClashInput & { change: string; words: string },
	now: Date
): Promise<Done> {
	// Looked at before the document is held: its size, and the line breaks a browser sends without scripts.
	const typed = checkText(input?.words ?? '');
	if ('problem' in typed) return typed;
	const words = typed.text;
	const done = await settling(
		db,
		actorId,
		documentId,
		input,
		'edit',
		async ({ tx, doc, sections, step, clash, member, events }) => {
			const side = ownOf(clash, actorId).find((s) => s.change.id === input.change);
			if (!side) throw new Stop(problem(NOT_FOUND));
			if (words.trim() === '') throw new Stop(problem('Write the version you suggest.'));
			const steps = await stepsKept(tx, side.change.id);
			const mine = versionOf(steps, clash.sectionId);
			const version = reworded(mine ?? step.text, words);
			if (version === null) throw new Stop(problem(ONE_STEP));
			if (sameWords(version, step.text))
				throw new Stop(problem('That is what the step says now. Take your change back instead.'));
			for (const other of clash.sides) {
				const theirs =
					other === side ? mine : versionOf(await stepsKept(tx, other.change.id), clash.sectionId);
				if (theirs !== null && sameWords(version, theirs))
					throw new Stop(
						problem(
							other === side
								? 'That is your version already. Keep it, or write another.'
								: 'That is one of the versions already. Accept it instead.'
						)
					);
			}
			const rest = withVersion(steps, clash.sectionId, version).map((s) =>
				s.sectionId === clash.sectionId ? { ...s, keptAgainst: null } : s
			);
			const written = writtenWith(sections, doc.version, rest);
			if (!written) throw new Stop(problem(ONE_STEP));
			const checked = checkText(written.text);
			if ('problem' in checked) throw new Stop(checked);
			events.push(
				entry(side.change, 'clash.combined', member.label, now, {
					sectionId: clash.sectionId,
					before: mine,
					after: version
				})
			);
			const reason = 'It combines the versions of a step that clashed.';
			await revise(tx, side.change, written, { label: member.label, reason }, now, events);
		},
		now
	);
	// Revising queued a check of the new version: not waited for.
	if (done.ok) void kick();
	return done;
}
