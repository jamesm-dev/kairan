import { describe, expect, it } from 'vitest';
import { diffBlocks, fromSections, splitBlocks } from '#lib/documents/markdown/index.ts';
import { arrange } from '#lib/server/editor/rewrite.ts';
import { mergeSteps, stepsOf, wordsOf } from './merge.ts';

const blocks = (text: string) => splitBlocks(text).map((b, i) => ({ id: `s${i}`, ...b }));
/** The steps a draft makes of a text, as they are kept. */
const whole = (base: string, draft: string) => {
	const b = blocks(base);
	const changes = diffBlocks(b, draft);
	return stepsOf(b, changes, arrange(b, changes));
};
const change = (base: string, draft: string) => whole(base, draft).steps;
/** What a change written on `base` makes of `now`: steps keep their ids from `base` by their words. */
const merge = (base: string, draft: string, now: string) => {
	const b = blocks(base);
	const changes = diffBlocks(b, now);
	const order = arrange(b, changes);
	const current = splitBlocks(now).map((block, i) => ({
		id: order[i]!.id ?? `new${i}`,
		...block
	}));
	return mergeSteps(current, change(base, draft));
};

const LIST = '1. Open the shop\n2. Count the till\n3. Lock the door\n';

describe('TSK-27FC31 TSK-F9C04F a waiting change made later, on a text that moved on', () => {
	it('keeps renumbering out of the steps it stores', () => {
		const steps = change(
			LIST,
			'1. Put the lights on\n2. Open the shop\n3. Count the till\n4. Lock the door\n'
		);
		expect(steps.map((s) => [s.kind, s.after, s.afterId])).toEqual([
			['added', '1. Put the lights on\n', null]
		]);
	});

	it('is not made when a list would count past the last number there is', () => {
		const base = '999999997. Open the shop\n999999998. Count the till\n\n# Closing\n';
		const draft = base.replace('\n\n# Closing', '\n999999999. Lock the door\n\n# Closing');
		expect(merge(base, draft, base.replace('Closing', 'Evening'))).toBe(
			draft.replace('Closing', 'Evening')
		);
		const now = base.replace('\n\n# Closing', '\n999999999. Put the lights off\n\n# Closing');
		expect(merge(base, draft, now)).toBeNull();
	});

	it('keeps a change that only renumbers, when that is all it does', () => {
		expect(change('1. A thing\n1. B thing\n', '1. A thing\n2. B thing\n')).toHaveLength(1);
	});

	it('puts two people’s steps in one list, numbered as one list', () => {
		const hers = '1. Open the shop\n2. Put the lights on\n3. Count the till\n4. Lock the door\n';
		const his = '1. Open the shop\n2. Count the till\n3. Switch the alarm on\n4. Lock the door\n';
		expect(merge(LIST, his, hers)).toBe(
			'1. Open the shop\n2. Put the lights on\n3. Count the till\n4. Switch the alarm on\n5. Lock the door\n'
		);
	});

	it('rewords a step whose number has changed since, under its new number', () => {
		const now = '1. Put the lights on\n2. Open the shop\n3. Count the till\n4. Lock the door\n';
		expect(merge(LIST, LIST.replace('Count the till', 'Count the till twice'), now)).toBe(
			now.replace('Count the till', 'Count the till twice')
		);
	});

	it('is not made when a step it changes has other words now, or is gone', () => {
		const draft = LIST.replace('Count the till', 'Count the till twice');
		expect(
			merge(LIST, draft, LIST.replace('Count the till', 'Count the till and the card slips'))
		).toBeNull();
		expect(merge(LIST, draft, '1. Open the shop\n2. Lock the door\n')).toBeNull();
		// Removing and moving name a step too.
		const now = LIST.replace('Lock the door', 'Lock the doors');
		expect(merge(LIST, '1. Open the shop\n2. Count the till\n', now)).toBeNull();
		expect(merge(LIST, '1. Lock the door\n2. Open the shop\n3. Count the till\n', now)).toBeNull();
	});

	it('is not made when the step a new one comes after is gone', () => {
		const draft = '1. Open the shop\n2. Count the till\n3. Switch the alarm on\n4. Lock the door\n';
		expect(merge(LIST, draft, '1. Open the shop\n2. Lock the door\n')).toBeNull();
	});

	it('takes a step out and closes the numbers up', () => {
		const now = '1. Open the shop\n2. Put the lights on\n3. Count the till\n4. Lock the door\n';
		expect(merge(LIST, '1. Count the till\n2. Lock the door\n', now)).toBe(
			'1. Put the lights on\n2. Count the till\n3. Lock the door\n'
		);
	});

	it('moves a step in a text that has grown', () => {
		const now = '1. Open the shop\n2. Count the till\n3. Lock the door\n4. Go home\n';
		expect(merge(LIST, '1. Lock the door\n2. Open the shop\n3. Count the till\n', now)).toBe(
			'1. Lock the door\n2. Open the shop\n3. Count the till\n4. Go home\n'
		);
	});

	it('takes a decimal, a time or a price at the start of a step for words, not for a list number', () => {
		for (const [was, is] of [
			['1.5 ml per litre', '9.5 ml per litre'],
			['9.30 Open the doors', '8.30 Open the doors'],
			['12)50 in the till', '13)50 in the till']
		] as const) {
			const base = `${was}\n\nOpen the shpo\n\nLock the door\n`;
			const { steps, renumbered } = whole(base, base.replace(was, is).replace('shpo', 'shop'));
			expect(steps.map((s) => [s.kind, s.before?.trim(), s.after?.trim()])).toEqual([
				['edited', was, is],
				['edited', 'Open the shpo', 'Open the shop']
			]);
			expect(renumbered).toEqual([]);

			// Put into a text that moved on, it is the very words people agreed to.
			const draft = base.replace(was, `${is}, always`);
			const now = base.replace('Lock the door', 'Lock the doors');
			expect(merge(base, draft, now)).toBe(now.replace(was, `${is}, always`));
			// And not made when only that number was changed since.
			expect(merge(base, draft, base.replace(was, was.replace(/^\d+/, '3')))).toBeNull();
		}
	});

	it('shows and keeps the number a list starts with when its author chose it, as in a date', () => {
		const base = '16. December we close at noon\n\n# After\n\n1. Open up\n2. Lock up\n';
		const { steps, renumbered } = whole(
			base,
			base
				.replace('16.', '17.')
				.replace('1. Open up', '1. Open up\n2. Coffee')
				.replace('2. Lock', '3. Lock')
		);
		// The date is a change; that the last step is number 3 now only follows from the new one.
		expect(steps.map((s) => [s.kind, s.after?.trim(), s.ownNumber])).toEqual([
			['edited', '17. December we close at noon', true],
			['added', '2. Coffee', false]
		]);
		expect(renumbered).toHaveLength(1);

		const later = base.replace('Lock up', 'Lock up twice');
		for (const draft of [
			base.replace('16.', '17.'),
			base.replace('16. December we close at noon', '17. December we close at one')
		]) {
			expect(change(base, draft)).toMatchObject([{ ownNumber: true }]);
			expect(merge(base, draft, later)).toBe(draft.replace('Lock up', 'Lock up twice'));
			// Changed by someone else since, or no longer the start of its list: it goes back.
			expect(merge(base, draft, base.replace('16.', '18.'))).toBeNull();
			expect(merge(base, draft, `15. December we open\n${base}`)).toBeNull();
		}
		// Moved, it has the number it has now. Taken out, it has to be the one people saw.
		const rest = '# After\n\n1. Open up\n2. Lock up\n\n# Dates\n';
		const date = '16. December we close at noon\n';
		const was = `${date}\n${rest}`;
		const now = was.replace('Lock up', 'Lock up twice').replace('16.', '18.');
		expect(merge(was, `${rest}\n${date}`, now)).toBe(
			`${rest}\n${date}`.replace('Lock up', 'Lock up twice').replace('16.', '18.')
		);
		expect(merge(was, rest, now)).toBeNull();
		expect(merge(was, rest, was.replace('Lock up', 'Lock up twice'))).toBe(
			rest.replace('Lock up', 'Lock up twice')
		);
		// A moved one whose number its author chose goes back when that number was changed since.
		const chosen = `1. Open up\n\n# Dates\n\n# More\n\n2. December is short\n`;
		const first = `2. December is short\n\n1. Open up\n\n# Dates\n\n# More\n`;
		const [move] = change(chosen, first).filter((s) => s.kind === 'moved');
		expect(move?.ownNumber).toBe(true);
		expect(merge(chosen, first, chosen.replace('2. December', '5. December'))).toBeNull();
		// A new list keeps the number it was given, also right above another.
		const added = base
			.replace('1. Open up', '24. December is short\n25. Open up')
			.replace('2. Lock', '26. Lock');
		expect(change(base, added)).toMatchObject([{ kind: 'added', ownNumber: true }]);
		expect(merge(base, added, later)).toBe(added.replace('Lock up', 'Lock up twice'));
	});

	it('keeps what is nested in a step nested when its number gets wider', () => {
		const nine = Array.from({ length: 9 }, (_, i) => `${i + 1}. Step number ${i + 1}\n`).join('');
		const base = `${nine.trimEnd()}\n   - with a note\n`;
		const now = `1. A new first step\n${base.replace(/^(\d)\./gm, (_, n: string) => `${Number(n) + 1}.`).replace('   - with a note', '    - with a note')}`;
		const draft = base.replace('with a note', 'with a longer note');
		const merged = merge(base, draft, now);
		expect(merged).toBe(now.replace('with a note', 'with a longer note'));
		expect(splitBlocks(merged!)).toHaveLength(10);
		// And the other way: a step put in front pushes the nested one from 9 to 10.
		const pushed = merge(
			base,
			`1. A new first step\n${base.replace(/^(\d)\./gm, (_, n: string) => `${Number(n) + 1}.`).replace('   - with', '    - with')}`,
			base.replace('Step number 4', 'Step number four')
		);
		expect(pushed).toContain('10. Step number 9\n    - with a note\n');
		expect(pushed).toContain('5. Step number four\n');
		expect(splitBlocks(pushed!)).toHaveLength(10);
	});

	it('keeps blank lines right around headings and at the end', () => {
		const base = '## Morning\n\n1. Open up\n\n## Evening\n\n1. Lock up\n';
		const draft = '## Morning\n\n1. Open up\n2. Make the coffee\n\n## Evening\n\n1. Lock up\n';
		const now = base.replace('Lock up', 'Lock up twice');
		expect(merge(base, draft, now)).toBe(draft.replace('Lock up', 'Lock up twice'));
		const last = `${base}2. Go home\n`;
		expect(merge(base, last, now)).toBe(
			'## Morning\n\n1. Open up\n\n## Evening\n\n1. Lock up twice\n2. Go home\n'
		);
	});

	it('leaves a list numbered 1, 1, 1 as it is, and a bulleted one bulleted', () => {
		const ones = '1. First thing\n1. Second thing\n1. Third thing\n';
		expect(
			merge(
				ones,
				'1. First thing\n1. Put in between\n1. Second thing\n1. Third thing\n',
				ones.replace('Third', 'Last')
			)
		).toBe('1. First thing\n1. Put in between\n1. Second thing\n1. Last thing\n');
		const dots = '- Milk in\n- Bread in\n';
		expect(
			merge(dots, '- Milk in\n- Eggs in\n- Bread in\n', dots.replace('Bread', 'Rye bread'))
		).toBe('- Milk in\n- Eggs in\n- Rye bread in\n');
	});

	it('goes on counting across headings in a document that does', () => {
		const base =
			'## Morning\n\n1. Open up\n2. Make the coffee\n\n## Evening\n\n3. Lock up\n4. Go home\n';
		const draft = base
			.replace('2. Make the coffee\n', '2. Make the coffee\n3. Water the plants\n')
			.replace('3. Lock', '4. Lock')
			.replace('4. Go', '5. Go');
		expect(merge(base, draft, base.replace('Go home', 'Go straight home'))).toBe(
			draft.replace('Go home', 'Go straight home')
		);
	});

	it('writes into a document that was empty', () => {
		expect(merge('', '1. A first step\n', '')).toBe('1. A first step\n');
	});

	it('wordsOf ignores the number and the blank lines, and nothing else', () => {
		expect(wordsOf('3. Lock it\n   - both locks\n\n')).toBe(
			wordsOf('10. Lock it\n    - both locks\n')
		);
		expect(wordsOf('3. Lock it\n')).not.toBe(wordsOf('3) Lock it\n'));
		expect(wordsOf('3. Lock it\n')).not.toBe(wordsOf('3.      Lock it\n'));
		expect(wordsOf('3.5 ml\n')).not.toBe(wordsOf('4.5 ml\n'));
		expect(wordsOf('3. Lock it\n')).not.toBe(wordsOf('. Lock it\n'));
		expect(wordsOf('- Lock it\n')).not.toBe(wordsOf('1. Lock it\n'));
		expect(wordsOf('## Lock it\n')).not.toBe(wordsOf('### Lock it\n'));
	});

	it('on the text it was written for gives the text that was submitted (property)', () => {
		// Blank lines aside. The number each list starts with counts: it is what a reader sees. (One that no
		// step touches can still close up differently, where the text does not say whether it counts on.)
		const plain = (text: string | null) => text?.replace(/\n{3,}/g, '\n\n').trimEnd();
		let seed = 11;
		const rand = (n: number) => {
			seed = (seed * 48271) % 2147483647;
			return seed % n;
		};
		const words = [
			'Open',
			'Count',
			'Lock',
			'Clean',
			'Order',
			'Check',
			'Send',
			'File',
			'Print',
			'Sign'
		];
		const some = (used: Set<string>) => {
			for (;;) {
				const text = `${words[rand(10)]} the ${words[rand(10)]!.toLowerCase()} list ${rand(90)} on day ${rand(30)}`;
				if (!used.has(text)) {
					used.add(text);
					return text;
				}
			}
		};
		for (let round = 0; round < 400; round++) {
			const used = new Set<string>();
			const parts = Array.from({ length: 3 + rand(14) }, () => ({
				kind: rand(5) === 0 ? ('heading' as const) : ('step' as const),
				text: some(used)
			}));
			const next = [...parts];
			for (let k = 0; k < 1 + rand(4); k++) {
				const at = rand(next.length);
				const what = rand(4);
				if (what === 0) next.splice(at, 0, { kind: 'step', text: some(used) });
				else if (what === 1 && next.length > 1) next.splice(at, 1);
				else if (what === 2) next[at] = { ...next[at]!, text: `${next[at]!.text} twice` };
				else next.splice(rand(next.length), 0, ...next.splice(at, 1));
			}
			const base = fromSections(parts);
			const draft = fromSections(next);
			const steps = change(base, draft);
			if (steps.length === 0) continue;
			expect(plain(mergeSteps(blocks(base), steps))).toBe(plain(draft));
		}
	});
});
