/**
 * A waiting change's steps as the clash checker reads them (ADR-0008): one `Change` per step, each with the
 * change's reason. Pure. A step's id is its place in the change, `c1` for the first, so what the checker
 * answers about `c2` is found again with `stepOf`.
 */
import type { Change } from '../mediator/mediator.ts';
import type { Step } from '../rounds/merge.ts';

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
