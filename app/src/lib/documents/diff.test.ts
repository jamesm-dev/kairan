import { describe, expect, it } from 'vitest';
import {
	DIFF_CELLS,
	MAX_DIFF_CHARACTERS,
	compareText,
	diffBudget,
	unchanged,
	type DiffLine
} from './diff.ts';

/** A diff as short strings: "-", "+" or " " then the line, changed words in [brackets]. */
const shown = (lines: DiffLine[]) =>
	lines.map(
		(l) =>
			(l.kind === 'removed' ? '-' : l.kind === 'added' ? '+' : ' ') +
			l.pieces.map((p) => (p.changed ? `[${p.text}]` : p.text)).join('')
	);

describe('TSK-02D8C1 one comparison, line by line then word by word', () => {
	it('marks the words that changed inside a changed line', () => {
		expect(shown(compareText('1. Open the shop at 9\n', '1. Open the shop at 8\n'))).toEqual([
			'-1. Open the shop at [9]',
			'+1. Open the shop at [8]'
		]);
	});

	it('keeps unchanged lines, and shows added and removed lines whole', () => {
		expect(
			shown(
				compareText(
					'Ask the manager.\nBook the days.\n',
					'Ask the manager.\nTell the team.\nBook the days.\n'
				)
			)
		).toEqual([' Ask the manager.', '+Tell the team.', ' Book the days.']);
		expect(shown(compareText('One.\nTwo.\n', 'One.\n'))).toEqual([' One.', '-Two.']);
	});

	it('keeps the longer words in common, and one change between kept words reads as one', () => {
		// "payroll" kept, not "the": what a reader sees as the same sentence.
		expect(
			shown(
				compareText(
					'4. Add the new starter to the payroll system\n',
					'4. Add the new starter to payroll before the 20th of the month\n'
				)
			)
		).toEqual([
			'-4. Add the new starter to [the ]payroll [system]',
			'+4. Add the new starter to payroll [before the 20th of the month]'
		]);
		expect(
			shown(compareText('Ask how it went on Friday\n', 'Ask how it went, in a call on Friday\n'))
		).toEqual(['-Ask how it went on Friday', '+Ask how it went[, in a call ]on Friday']);
	});

	it('shares one budget across a page: once it is spent, lines show whole and cost nothing', () => {
		// The worst the caps allow, 240 times over (a page of 20 actions, 12 steps each): 16 lines of
		// 600 one-character words a side.
		const line = (k: number) =>
			Array.from({ length: 600 }, (_, i) => ((i + k) % 3 === 0 ? '.' : ',')).join('');
		const text = (k: number) => Array.from({ length: 16 }, (_, j) => line(k + j)).join('\n');
		// Every line of the new side differs from every old one by its first character.
		const changed = (k: number) => text(k).replace(/^./gm, '!');
		// Written before the clock starts: only the comparing is timed.
		const pairs = Array.from({ length: 240 }, (_, i) => [text(i), changed(i)] as const);
		const budget = diffBudget();
		const started = performance.now();
		const results = pairs.map(([before, after]) => compareText(before, after, budget));
		// About 0.05 s on a laptop; 12.5 s without the budget. The limit leaves room for GitHub's
		// two-core machine, which has run such work up to 14 times slower.
		expect(performance.now() - started).toBeLessThan(4_000);
		expect(results.every((lines) => lines.length === 32)).toBe(true);
		const marked = results.filter((lines) =>
			lines.some((l) => l.pieces.some((p) => p.changed))
		).length;
		expect(marked).toBeGreaterThan(0);
		expect(marked).toBeLessThan(240);
		expect(budget.cells).toBeLessThan(DIFF_CELLS);
		// One call without a budget has its own, so it is bounded too.
		const [before, after] = pairs[0]!;
		const alone = performance.now();
		compareText(before, after);
		expect(performance.now() - alone).toBeLessThan(2_000);
	});

	it('leaves out the blank lines a step ends with', () => {
		expect(shown(compareText('4. Pay on time\n\n', '4. Pay on the 20th\n'))).toEqual([
			'-4. Pay on [time]',
			'+4. Pay on [the 20th]'
		]);
		expect(compareText('\n\n', null)).toEqual([]);
	});

	it('a new step is all added, a removed one all removed', () => {
		expect(shown(compareText(null, '## Start\n'))).toEqual(['+## Start']);
		expect(shown(compareText('## Start\n', null))).toEqual(['-## Start']);
		expect(compareText(null, null)).toEqual([]);
	});

	it('shows old lines before new ones in a changed block, pairing them in order', () => {
		expect(
			shown(compareText('| a | b |\n| 1 | 2 |\n', '| a | b |\n| 1 | 3 |\n| 4 | 5 |\n'))
		).toEqual([' | a | b |', '-| 1 | [2] |', '+| 1 | [3] |', '+| 4 | 5 |']);
	});

	it('marks no words when two lines have little in common', () => {
		expect(shown(compareText('Lock the door.\n', 'Count every coin twice.\n'))).toEqual([
			'-Lock the door.',
			'+Count every coin twice.'
		]);
	});

	it('treats Windows line ends like any other', () => {
		expect(unchanged(compareText('a\r\nb\r\n', 'a\nb\n'))).toBe(true);
	});

	it('keeps every character: the pieces of each side join back into its lines', () => {
		const before = '- Wear gloves, always — even "briefly".\n- Wash hands.\n';
		const after = '- Wear gloves (always), even briefly.\n- Wash both hands.\n- Dry them.\n';
		const lines = compareText(before, after);
		const side = (kinds: DiffLine['kind'][]) =>
			lines
				.filter((l) => kinds.includes(l.kind))
				.map((l) => l.pieces.map((p) => p.text).join(''))
				.join('\n') + '\n';
		expect(side(['same', 'removed'])).toBe(before);
		expect(side(['same', 'added'])).toBe(after);
	});

	it('shows a very long step whole instead of comparing it, quickly', () => {
		const long = 'word '.repeat(MAX_DIFF_CHARACTERS / 5 + 10);
		const started = performance.now();
		const lines = compareText(long, `${long}more`);
		expect(performance.now() - started).toBeLessThan(200);
		expect(lines.map((l) => l.kind)).toEqual(['removed', 'added']);
		expect(lines.every((l) => l.pieces.every((p) => !p.changed))).toBe(true);
	});

	it('stays quick on the largest step it compares word by word', () => {
		const line = (n: number) => Array.from({ length: 300 }, (_, i) => `w${(i * n) % 97}`).join(' ');
		const before = Array.from({ length: 30 }, (_, n) => line(n)).join('\n');
		const after = Array.from({ length: 30 }, (_, n) => line(n + 1)).join('\n');
		const started = performance.now();
		compareText(before.slice(0, 9_000), after.slice(0, 9_000));
		expect(performance.now() - started).toBeLessThan(1_000);
	});
});
