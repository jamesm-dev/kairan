type Section = { id: string; kind: 'heading' | 'step'; text: string };
export type Group = { heading: Section | null; firstNumber: number; steps: Section[] };

/**
 * Splits a document's sections into headings with the steps under them. Step numbers run on through
 * the whole document, so "step 4" means one thing however many headings come before it.
 */
export function groupSections(sections: Section[]): Group[] {
	const groups: Group[] = [];
	let nextNumber = 1;
	for (const section of sections) {
		if (section.kind === 'heading') {
			groups.push({ heading: section, firstNumber: nextNumber, steps: [] });
			continue;
		}
		let group = groups.at(-1);
		if (!group) {
			group = { heading: null, firstNumber: nextNumber, steps: [] };
			groups.push(group);
		}
		group.steps.push(section);
		nextNumber += 1;
	}
	return groups;
}
