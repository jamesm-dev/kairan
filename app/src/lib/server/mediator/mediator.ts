/**
 * What the mediator is given and what it may answer (ADR-0008). It advises: nothing here can change
 * a document. Each AI provider is one implementation of `Mediator`.
 */
export type Label = 'addition' | 'wording' | 'contradiction' | 'other';

export type Change = {
	id: string;
	type: 'edit' | 'add' | 'remove' | 'move';
	/** The step it touches, or for an addition the step it goes after (null: at the top). */
	sectionId: string | null;
	/** For a move: the step it goes after. */
	afterSectionId?: string | null;
	before: string | null;
	after: string | null;
	reason: string;
};

export type CheckInput = {
	document: { title: string; sections: { id: string; text: string }[] };
	changes: Change[];
};

/** Two texts that cannot both be followed. `other` is another change, or an official step. */
export type Contradiction = {
	change: string;
	other: string;
	changeQuote: string;
	otherQuote: string;
	why: string;
};

export type Answer = {
	contradictions: Contradiction[];
	labels: { change: string; label: Label }[];
};

export type CheckResult = {
	contradictions: Contradiction[];
	labels: Record<string, Label>;
	/** Findings thrown away because they quoted words that are not there, or named nothing real. */
	misquoted: number;
	model: string;
	tokensIn: number;
	tokensOut: number;
	ms: number;
};

export type Mediator = {
	check(input: CheckInput): Promise<CheckResult>;
	/**
	 * Tokens spent so far by this mediator, answers that failed included: a call that answered and then
	 * failed still cost money, and the monthly limits count it (ADR-0040). The practice one counts what it read.
	 */
	usage(): { tokensIn: number; tokensOut: number };
};

/** The words a change stands for: its new text, or for a removal the text it would take away. */
export const changeText = (change: Change) => change.after ?? change.before ?? '';

/**
 * Keeps only what can be shown to people. A finding must name a change and something else that
 * exists, and quote both word for word; otherwise it is thrown away, whatever the AI says. Then the
 * labels are made to agree with the findings, so a change is a contradiction exactly when there is
 * a pair that shows it.
 */
export function verify(input: CheckInput, answer: Answer) {
	const changes = new Map(input.changes.map((c) => [c.id, changeText(c)]));
	const texts = new Map([
		...input.document.sections.map((s) => [s.id, s.text] as const),
		...changes
	]);
	const quoted = (id: string, quote: string) =>
		quote.trim() !== '' && (texts.get(id)?.includes(quote) ?? false);

	const seen = new Set<string>();
	const contradictions: Contradiction[] = [];
	let misquoted = 0;
	for (const c of answer.contradictions) {
		const real =
			changes.has(c.change) &&
			c.change !== c.other &&
			quoted(c.change, c.changeQuote) &&
			quoted(c.other, c.otherQuote);
		if (!real) {
			misquoted += 1;
			continue;
		}
		const key = pairKey(c.change, c.other);
		if (!seen.has(key)) contradictions.push(c);
		seen.add(key);
	}

	const clashing = new Set(contradictions.flatMap((c) => [c.change, c.other]));
	const given = new Map(answer.labels.map((l) => [l.change, l.label]));
	const labels: Record<string, Label> = {};
	for (const { id } of input.changes) {
		const label = given.get(id) ?? 'other';
		labels[id] = clashing.has(id) ? 'contradiction' : label === 'contradiction' ? 'other' : label;
	}
	return { contradictions, labels, misquoted };
}

/** The same key whichever side is named first. */
export const pairKey = (a: string, b: string) => [a, b].sort().join('|');
