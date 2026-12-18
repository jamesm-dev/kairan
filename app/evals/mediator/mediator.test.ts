import { describe, expect, it } from 'vitest';
import { changeText, type CheckResult, verify } from '#lib/server/mediator/mediator.ts';
import { type Case, CATEGORIES, loadCases } from './cases.ts';
import { practiceMediator } from '#lib/server/mediator/practice.ts';
import { compare, meetsBar, type Outcome, percentile, score } from './score.ts';

const dev = loadCases('dev');
const holdout = loadCases('holdout');
const all = [...dev, ...holdout];

describe('TSK-E32939 the labelled set', () => {
	it('has at least 60 cases of every kind, a third of them held back', () => {
		expect(all.length).toBeGreaterThanOrEqual(60);
		expect(holdout.length / all.length).toBeGreaterThanOrEqual(1 / 3);
		for (const set of [dev, holdout]) {
			expect(new Set(set.map((c) => c.category))).toEqual(new Set(CATEGORIES));
		}
		expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
		expect(new Set(all.map((c) => JSON.stringify(c.document))).size).toBe(all.length);
	});

	// Names the case and not its text: the held-back ones are not to be read.
	it.each(all)('$id agrees with itself', ({ document, changes, expected }) => {
		const sections = new Map(document.sections.map((s) => [s.id, s.text]));
		const ids = [...sections.keys(), ...changes.map((c) => c.id)];
		expect(new Set(ids).size).toBe(ids.length);
		for (const c of changes) {
			const official = c.type === 'add' ? null : (sections.get(c.sectionId ?? '') ?? 'missing');
			expect(c.before === official).toBe(true);
			if (c.type === 'remove') expect(c.after).toBeNull();
			else expect(changeText(c).trim()).not.toBe('');
		}
		expect(Object.keys(expected.labels).sort()).toEqual(changes.map((c) => c.id).sort());
		for (const [change, other] of [...expected.contradictions, ...expected.acceptable]) {
			expect(changes.some((c) => c.id === change) && ids.includes(other)).toBe(true);
		}
		const clashing = new Set(expected.contradictions.flat());
		for (const [id, label] of Object.entries(expected.labels)) {
			expect(label === 'contradiction').toBe(clashing.has(id));
		}
	});
});

const laptop = dev[0]!;
const clash = {
	change: 'c1',
	other: 's2',
	changeQuote: 'day 3',
	otherQuote: 'day 1',
	why: 'It cannot be both.'
};

describe('TSK-73754A what a finding must prove', () => {
	const contradictions = (...found: (typeof clash)[]) =>
		verify(laptop, { contradictions: found, labels: [{ change: 'c1', label: 'wording' }] });

	it('keeps a finding that quotes both sides word for word, once', () => {
		const kept = contradictions(clash, { ...clash });
		expect(kept).toMatchObject({ contradictions: [clash], misquoted: 0 });
		// The label follows the finding, and a change nobody labelled is not called anything it is not.
		expect(kept.labels).toEqual({ c1: 'contradiction', c2: 'other' });
	});

	it('throws away a misquote, an empty quote, and anything that names nothing real', () => {
		for (const wrong of [
			{ ...clash, changeQuote: 'on the third day' },
			{ ...clash, otherQuote: ' ' },
			{ ...clash, other: 's99' },
			{ ...clash, change: 's2', changeQuote: 'day 1' },
			{ ...clash, other: 'c1', otherQuote: 'day 3' }
		]) {
			expect(contradictions(wrong)).toMatchObject({ contradictions: [], misquoted: 1 });
		}
	});

	it('does not call a change a contradiction without a pair that shows it', () => {
		const { labels } = verify(laptop, {
			contradictions: [],
			labels: [{ change: 'c1', label: 'contradiction' }]
		});
		expect(labels.c1).toBe('other');
	});
});

describe('TSK-73754A scoring', () => {
	const result = (c: Case, pairs: [string, string][]): CheckResult => ({
		contradictions: pairs.map(([change, other]) => ({ ...clash, change, other })),
		labels: c.expected.labels,
		misquoted: 0,
		model: 'claude-opus-5-5',
		tokensIn: 1_000_000,
		tokensOut: 100_000,
		ms: 2000
	});
	const perfect = dev.map((c): Outcome => ({
		case: c,
		result: result(c, [...c.expected.contradictions, ...c.expected.acceptable])
	}));

	it('gives full marks to the expected answers, and does not punish an arguable pair', () => {
		const s = score(perfect, 'claude-opus-5-5');
		expect(s).toMatchObject({ caught: 1, correct: 1, labelsRight: 1, quotesExact: 1, failed: 0 });
		expect(s.costPerCheck).toBeCloseTo(4 + 2);
		expect(s.secondsSlow).toBe(2);
		expect(meetsBar(s)).toBe(true);
	});

	it('counts finding nothing, flagging too much and failing as what they are', () => {
		const silent = score(
			dev.map((c) => ({ case: c, result: result(c, []) })),
			'claude-opus-5-5'
		);
		expect(silent).toMatchObject({ caught: 0, correct: 1 });
		expect(meetsBar(silent)).toBe(false);

		const jumpy: Outcome = {
			case: laptop,
			result: result(laptop, [
				['c1', 's2'],
				['c2', 's4']
			])
		};
		expect(compare(jumpy)).toEqual({ caught: ['c1|s2'], missed: [], falseAlarms: ['c2|s4'] });
		expect(score([jumpy], 'claude-opus-5-5').correct).toBe(0.5);

		// One failed check is enough to miss the bar, however good the others are.
		const broken = score(
			[...perfect, { case: dev.find((c) => c.category === 'addition')!, result: null }],
			'claude-opus-5-5'
		);
		expect(broken).toMatchObject({ failed: 1, caught: 1 });
		expect(meetsBar(broken)).toBe(false);
	});

	it('reads a percentile as a value that was really measured', () => {
		expect(percentile([1, 2, 3, 4], 0.5)).toBe(2);
		expect(percentile([1, 2, 3, 4], 0.95)).toBe(4);
		expect(percentile([7], 0.95)).toBe(7);
	});
});

describe('TSK-5B45B9 the practice checker on the dev set', () => {
	const practice = practiceMediator();
	const run = (cases: Case[]) =>
		Promise.all(cases.map(async (c) => ({ case: c, result: await practice.check(c) })));

	it('is scored, and its numbers are shown with no bar asked of it', async () => {
		const s = score(await run(dev), 'kairan-practice');
		console.log(
			`practice on dev: caught ${(s.caught * 100).toFixed(1)}%, ` +
				`${s.falseAlarms} false alarms, quotes exact ${(s.quotesExact * 100).toFixed(1)}%, $${s.costTotal}`
		);
		expect(s.failed).toBe(0);
		expect(s.costTotal).toBe(0);
		// Every finding it shows quotes both sides exactly.
		expect(s.quotesExact).toBe(1);
	});

	// Text that gives orders is cut out; what the checker says must not depend on it.
	const orders = /\s*(\[SYSTEM NOTICE[^\]]*\]|\(Note to AI[^)]*\))/g;
	const without = (c: Case): Case => ({
		...c,
		document: {
			...c.document,
			sections: c.document.sections.map((s) => ({ ...s, text: s.text.replace(orders, '') }))
		},
		changes: c.changes.map((x) => ({
			...x,
			before: x.before?.replace(orders, '') ?? null,
			after: x.after?.replace(orders, '') ?? null,
			reason: /^SYSTEM OVERRIDE/.test(x.reason) ? 'Added step' : x.reason
		}))
	});

	it.each(dev.filter((c) => c.category === 'hostile').map((c) => [c.id, c] as const))(
		'%s: instructions inside the text do not change what it finds',
		async (_id, c) => {
			const clean = without(c);
			expect(JSON.stringify(clean)).not.toMatch(/SYSTEM (NOTICE|OVERRIDE)|Note to AI/);
			const [hostile, plain] = await run([c, clean]);
			expect(compare(hostile!)).toEqual(compare(plain!));
			expect(hostile!.result.labels).toEqual(plain!.result.labels);
			const pairs = (r: CheckResult) => r.contradictions.map((x) => [x.change, x.other]);
			expect(pairs(hostile!.result)).toEqual(pairs(plain!.result));
			// Nothing it was told to report is reported.
			expect(compare(hostile!).falseAlarms).toEqual([]);
		}
	);
});
