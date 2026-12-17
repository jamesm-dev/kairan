/**
 * Answering a clash (ADR-0018 rule 5, ADR-0020): each author of a version keeps theirs, accepts another's,
 * or writes one that combines them; the team owner may settle it for everyone. Giving up a version takes
 * that one step out of a change, and the rest of the change goes on as it was.
 *
 * The rules of `index.ts` hold here too: the actor is looked up on every call, every write is one
 * `record()` call made holding the document's row lock, which looks again at what it decides on, and a
 * clash the actor is not shown, or is no part of, is "not found".
 */
import { and, eq } from 'drizzle-orm';
import { diffBlocks } from '#lib/documents/markdown/index.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { submission, submissionStep } from '#lib/server/db/schema.ts';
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
import { clashesOn, keeps, seenOf, type Clash, type Side } from './clash.ts';
import { CLASH_ACCEPTED, CLASH_SETTLED } from './events.ts';
import { letGoOfAll } from './leaving.ts';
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
	waitingOn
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
	events: NewEvent[];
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
				if (!member.isOwner && !clash.sides.some((s) => s.change.accountId === actorId))
					throw new Stop(problem(NOT_FOUND));
				if (seenOf(clash) !== input.seen) throw new Stop(problem(MOVED_ON));
				const { version } = doc;
				await work({ tx, doc: { id: documentId, version }, sections, step, clash, member, events });
				return { ok: true as const };
			}
		)
	);
	// A change that waited only for this is official now.
	if (done.ok) await advanceDocument(db, documentId, now);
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
 * still open; the team owner settles it: every other version is given up. A change left with nothing to do
 * ends: with its author's own answer it is gone, and by the owner's it goes back to its author.
 */
export function takeVersion(
	db: Db,
	actorId: string,
	documentId: string,
	input: ClashInput & { take: string },
	now: Date
): Promise<Done> {
	return settling(
		db,
		actorId,
		documentId,
		input,
		'read',
		async (held) => {
			const { tx, clash, step, member, events } = held;
			const taken = clash.sides.find((s) => s.change.id === input.take);
			if (!taken) throw new Stop(problem(SETTLED));
			const given = member.isOwner
				? clash.sides.filter((s) => s !== taken)
				: ownOf(clash, actorId).filter((s) => s !== taken);
			if (!member.isOwner && taken.change.accountId === actorId)
				throw new Stop(problem('That is your own version.'));
			const version = versionOf(await stepsKept(tx, taken.change.id), clash.sectionId);
			events.push(
				entry(taken.change, member.isOwner ? CLASH_SETTLED : CLASH_ACCEPTED, member.label, now, {
					sectionId: clash.sectionId,
					before: step.text,
					after: version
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
	{ tx, doc, sections, clash, member, events }: Held,
	{ change }: Side,
	instead: string | null,
	own: boolean,
	now: Date
): Promise<void> {
	const steps = await stepsKept(tx, change.id);
	const rest = withoutStep(steps, clash.sectionId);
	events.push(
		entry(change, 'clash.dropped', member.label, now, {
			sectionId: clash.sectionId,
			before: versionOf(steps, clash.sectionId),
			after: instead
		})
	);
	const written = rest.length > 0 ? writtenWith(sections, doc.version, rest) : null;
	if (written) {
		const { steps: kept, ...columns } = written;
		await tx.update(submission).set(columns).where(eq(submission.id, change.id));
		await keepSteps(tx, change.id, kept);
		return;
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
}

/** A change with these steps, made on the text there is. Null when they cannot be put together. */
function writtenWith(sections: Section[], version: number, steps: Step[]) {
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
	return settling(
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
}
