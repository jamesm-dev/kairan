/**
 * Which new section each added step of a change became. An added step carries a made-up id (or, in a
 * direct change's snapshot, the step it comes after); once the change is official the step is a section of
 * its own, named only by the change's 'section.added' entries. Pure: no database, no clock.
 */
export type AddedEntry = { sectionId: string | null; after: string | null };

/**
 * One section id (or null) per added step, in the order of the steps. An entry is taken for the step with
 * the same words, the first such one unused, so the order breaks ties between equal words. The steps left
 * over are paired with the entries left over in order, only when as many are left of each: the rewrite may
 * have renumbered a list, so its words are no longer exactly the step's. Otherwise they stay null: a step
 * that cannot be named is never guessed at.
 */
export function pairAdded(
	steps: { after: string | null }[],
	entries: AddedEntry[]
): (string | null)[] {
	const out: (string | null)[] = steps.map(() => null);
	const used = new Set<number>();
	steps.forEach((step, i) => {
		const at = entries.findIndex(
			(e, j) => !used.has(j) && e.sectionId !== null && e.after !== null && e.after === step.after
		);
		if (at >= 0) {
			used.add(at);
			out[i] = entries[at]!.sectionId;
		}
	});
	const stepsLeft = out.flatMap((v, i) => (v === null ? [i] : []));
	const entriesLeft = entries.flatMap((e, j) => (used.has(j) || e.sectionId === null ? [] : [j]));
	if (stepsLeft.length > 0 && stepsLeft.length === entriesLeft.length) {
		stepsLeft.forEach((i, k) => {
			out[i] = entries[entriesLeft[k]!]!.sectionId;
		});
	}
	return out;
}
