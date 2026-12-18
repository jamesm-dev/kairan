/**
 * A waiting change's steps as the clash checker reads them (ADR-0008): one `Change` per step, each with the
 * change's reason. Pure. A step's id is its place in the change, `c1` for the first, so what the checker
 * answers about `c2` is found again with `stepOf`.
 */
import type { Change } from '../mediator/mediator.ts';
import { wordsOf, type Step } from '../rounds/merge.ts';

export type { Change };

const TYPE = { edited: 'edit', added: 'add', removed: 'remove', moved: 'move' } as const;

/** The checker's id for the step at this index of the change's steps (in their order, from 0). */
export const changeId = (index: number) => `c${index + 1}`;

/** The index in the change's steps of the checker's id, or null when it names none of them. */
export function stepOf(id: string, count: number): number | null {
	const m = /^c([1-9][0-9]*)$/.exec(id);
	if (!m) return null;
	const index = Number(m[1]) - 1;
	return index < count ? index : null;
}

/**
 * The steps of one change, in their order. A new step is placed after the step it comes after (null: at
 * the top); a moved one names the step it now comes after.
 */
export function asChanges(steps: Step[], reason: string): Change[] {
	return steps.map((s, i) => {
		const type = TYPE[s.kind];
		return {
			id: changeId(i),
			type,
			sectionId: type === 'add' ? s.afterId : s.sectionId,
			...(type === 'move' ? { afterSectionId: s.afterId } : {}),
			before: s.before,
			after: s.after,
			reason
		};
	});
}

/** The part of a record entry that says what a step did (the entries of `rewrite`). */
export type StepEvent = {
	type: string;
	sectionId?: string | null;
	before?: string | null;
	after?: string | null;
	place?: string | null;
};

const EVENT_TYPE = {
	'section.edited': 'edit',
	'section.added': 'add',
	'section.removed': 'remove',
	'section.moved': 'move'
} as const;

/**
 * The steps of a change that is official already (a direct change or the owner's own edit), as the clash
 * checker reads them, from the entries `rewrite` made: the real section ids, `c1`, `c2` in the order of the
 * entries. An added or moved step names the step it now comes after (null: at the top), from `place`. Any
 * other entry is not a step and is left out.
 *
 * Like a waiting change (`stepsOf`), an edit that only renumbers a line or changes its blank space is not a
 * step of the change, or every line after an insertion into a numbered list would be one: it is kept only
 * when nothing else changed and the number is the change. (A list's own first number, which `stepsOf` keeps
 * as a step, cannot be told from a renumbering here: it is left out when other steps exist.) A move has no
 * words in its entry, only its places: `textOf` gives the step's words, as the official text had them.
 * Pure.
 */
export function asChangesFromEvents(
	events: StepEvent[],
	reason: string,
	textOf: (sectionId: string) => string | null = () => null
): Change[] {
	const all = events.filter((e) => e.type in EVENT_TYPE);
	const quiet = (e: StepEvent) =>
		e.type === 'section.edited' && wordsOf(e.before ?? '') === wordsOf(e.after ?? '');
	const loud = all.filter((e) => !quiet(e));
	const steps =
		loud.length > 0
			? loud
			: // Nothing but numbers and blank space: then the numbers are the change.
				all.filter((e) => (e.before ?? '').trim() !== (e.after ?? '').trim());
	return steps.map((e, i) => {
		const type = EVENT_TYPE[e.type as keyof typeof EVENT_TYPE];
		const place = e.place && e.place !== 'first' ? e.place : null;
		return {
			id: changeId(i),
			type,
			sectionId: type === 'add' ? place : (e.sectionId ?? null),
			...(type === 'move' ? { afterSectionId: place } : {}),
			before: type === 'move' ? (e.sectionId ? textOf(e.sectionId) : null) : (e.before ?? null),
			// A move's entry holds its places as numbers, which are not words.
			after: type === 'move' ? null : (e.after ?? null),
			reason
		};
	});
}
