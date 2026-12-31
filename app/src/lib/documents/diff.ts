/**
 * How one version of a step differs from another, the way a code review shows it (ADR-0018): line by
 * line, then word by word inside the lines that changed. Pending, Conflicts and History all use this
 * one comparison, so they always agree about what changed. It is pure: the server works it out and the
 * page only draws the pieces, as plain text, never as HTML.
 *
 * Its cost is capped: past MAX_DIFF_CHARACTERS or MAX_DIFF_LINES a side is shown whole, every old line
 * removed and every new line added, and lines past MAX_LINE_TOKENS words are not compared word by word.
 * Above that, every comparison spends cells (one per pair of lines or words weighed) from a budget: one
 * call has DIFF_CELLS of its own, and a page that compares many steps passes one budget to all of them.
 * Once it is spent, lines are shown whole, unmarked. Nothing a person writes can make a page slow.
 */
export type Piece = { text: string; changed: boolean };
export type DiffLine = { kind: 'same' | 'removed' | 'added'; pieces: Piece[] };

export const MAX_DIFF_CHARACTERS = 20_000;
export const MAX_DIFF_LINES = 400;
export const MAX_LINE_TOKENS = 600;
/** What a set of comparisons may still spend, in cells (n × m for each list against another). */
export type DiffBudget = { cells: number };
/** About 40 ms of comparing: one call's own budget, or a whole page's. */
export const DIFF_CELLS = 2_000_000;
export const diffBudget = (cells = DIFF_CELLS): DiffBudget => ({ cells });

/** Takes n × m cells from the budget when there are enough, so the caller may compare; false otherwise. */
function spend(budget: DiffBudget, n: number, m: number): boolean {
	const cost = n * m;
	if (cost > budget.cells) return false;
	budget.cells -= cost;
	return true;
}

/** Below this share of words in common, two lines are just different: no words are marked. */
const ALIKE = 0.3;

const linesOf = (text: string | null): string[] => {
	// A block's text ends with its newline, and the blank line before the next heading: neither is a line
	// a reader wrote.
	const body = (text ?? '').replace(/\r\n?/g, '\n').trimEnd();
	return body === '' ? [] : body.split('\n');
};

const whole = (kind: DiffLine['kind'], text: string): DiffLine => ({
	kind,
	pieces: [{ text, changed: false }]
});

/**
 * The heaviest common subsequence of two lists, as pairs of indexes, in order: by count, or by `weigh`,
 * so words can count by their length. O(n·m) time and memory: callers keep n and m small.
 */
function common(
	a: string[],
	b: string[],
	weigh: (item: string) => number = () => 1
): [number, number][] {
	const n = a.length;
	const m = b.length;
	const width = m + 1;
	const table = new Uint32Array((n + 1) * width);
	for (let i = n - 1; i >= 0; i--)
		for (let j = m - 1; j >= 0; j--)
			table[i * width + j] =
				a[i] === b[j]
					? table[(i + 1) * width + j + 1]! + weigh(a[i]!)
					: Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
	const pairs: [number, number][] = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) {
			pairs.push([i, j]);
			i++;
			j++;
		} else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++;
		else j++;
	}
	return pairs;
}

/** Words, runs of spaces, and each other character on its own. */
const tokensOf = (line: string): string[] =>
	line.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];

/**
 * Neighbouring pieces with the same mark become one. A space kept between two changed words is part of
 * the change, so "[, in a short call ]" reads as one change, not as "[,] [in a short call ]".
 */
function merged(pieces: Piece[]): Piece[] {
	pieces = pieces.map((piece, k) =>
		!piece.changed && piece.text.trim() === '' && pieces[k - 1]?.changed && pieces[k + 1]?.changed
			? { ...piece, changed: true }
			: piece
	);
	const out: Piece[] = [];
	for (const piece of pieces) {
		if (piece.text === '') continue;
		const last = out.at(-1);
		if (last && last.changed === piece.changed) last.text += piece.text;
		else out.push({ ...piece });
	}
	return out;
}

/** One old line against the new line that replaced it: the words that changed on each side. */
function words(before: string, after: string, budget: DiffBudget): [DiffLine, DiffLine] {
	// Splitting the lines into words costs a cell a character, so a spent budget costs nothing more.
	if (!spend(budget, 1, before.length + after.length))
		return [whole('removed', before), whole('added', after)];
	const a = tokensOf(before);
	const b = tokensOf(after);
	if (
		a.length > MAX_LINE_TOKENS ||
		b.length > MAX_LINE_TOKENS ||
		!spend(budget, a.length, b.length)
	)
		return [whole('removed', before), whole('added', after)];
	// By length, so "payroll" kept beats "the" kept: what a reader sees as the same sentence.
	const pairs = common(a, b, (t) => t.length);
	const kept = pairs.filter(([i]) => a[i]!.trim() !== '').length;
	const most = Math.max(
		a.filter((t) => t.trim() !== '').length,
		b.filter((t) => t.trim() !== '').length
	);
	if (most > 0 && kept / most < ALIKE) return [whole('removed', before), whole('added', after)];
	const inA = new Set(pairs.map(([i]) => i));
	const inB = new Set(pairs.map(([, j]) => j));
	return [
		{ kind: 'removed', pieces: merged(a.map((text, i) => ({ text, changed: !inA.has(i) }))) },
		{ kind: 'added', pieces: merged(b.map((text, j) => ({ text, changed: !inB.has(j) }))) }
	];
}

/**
 * Removed lines followed by added ones: paired in order, each pair compared word by word, the rest
 * shown whole. Old lines first, then new ones, as a code review shows a changed block.
 */
function block(removed: string[], added: string[], budget: DiffBudget): DiffLine[] {
	const pairs = Math.min(removed.length, added.length);
	const old: DiffLine[] = [];
	const now: DiffLine[] = [];
	for (let k = 0; k < pairs; k++) {
		const [r, a] = words(removed[k]!, added[k]!, budget);
		old.push(r);
		now.push(a);
	}
	for (const line of removed.slice(pairs)) old.push(whole('removed', line));
	for (const line of added.slice(pairs)) now.push(whole('added', line));
	return [...old, ...now];
}

/**
 * `before` → `after`, line by line. Null or empty on a side: everything on the other side is new or gone.
 * `budget`: shared by every comparison of one page; without it, this call gets DIFF_CELLS of its own.
 */
export function compareText(
	before: string | null,
	after: string | null,
	budget: DiffBudget = diffBudget()
): DiffLine[] {
	const a = linesOf(before);
	const b = linesOf(after);
	if (a.length === 0) return b.map((line) => whole('added', line));
	if (b.length === 0) return a.map((line) => whole('removed', line));
	const tooBig =
		(before ?? '').length + (after ?? '').length > MAX_DIFF_CHARACTERS ||
		a.length > MAX_DIFF_LINES ||
		b.length > MAX_DIFF_LINES ||
		!spend(budget, a.length, b.length);
	if (tooBig) return [...a.map((l) => whole('removed', l)), ...b.map((l) => whole('added', l))];

	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	for (const [pi, pj] of [...common(a, b), [a.length, b.length] as [number, number]]) {
		out.push(...block(a.slice(i, pi), b.slice(j, pj), budget));
		if (pi < a.length) out.push(whole('same', a[pi]!));
		i = pi + 1;
		j = pj + 1;
	}
	return out;
}

/** True when nothing differs: the same lines on both sides. */
export const unchanged = (lines: DiffLine[]) => lines.every((l) => l.kind === 'same');
