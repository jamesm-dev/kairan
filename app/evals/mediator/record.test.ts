/** TSK-BF6306 `run.ts --record`: what a scoring run writes to scores.json, tried with a stub mediator. */
import { describe, expect, it } from 'vitest';
import { currentPrompt, offeredFrom, parseScores } from '#lib/server/mediator/scores.ts';
import type { CheckResult, Mediator } from '#lib/server/mediator/mediator.ts';
import { loadCases } from './cases.ts';
import { appendEntry, entryFrom, offeredAfter, recordProblem, type RecordInput } from './record.ts';
import { type Outcome, score } from './score.ts';

const dev = loadCases('dev');

/** A stub that finds exactly what the labels say, or nothing: no network, no cost. */
const stub = (finds: boolean): Mediator => ({
	usage: () => ({ tokensIn: 0, tokensOut: 0 }),
	check: ({ changes }) =>
		Promise.resolve({
			contradictions: [],
			labels: Object.fromEntries(changes.map((c) => [c.id, 'other'])),
			misquoted: 0,
			model: 'stub',
			tokensIn: 10,
			tokensOut: 5,
			ms: 1,
			...(finds ? {} : {})
		} satisfies CheckResult)
});

const run = async (mediator: Mediator, oracle: boolean): Promise<ReturnType<typeof score>> => {
	const outcomes: Outcome[] = [];
	for (const c of dev) {
		const result = await mediator.check({ document: c.document, changes: c.changes });
		// The oracle run reports every real pair, as a perfect checker would.
		const contradictions = oracle
			? c.expected.contradictions.map(([change, other]) => ({
					change,
					other,
					changeQuote: '',
					otherQuote: '',
					why: ''
				}))
			: [];
		outcomes.push({ case: c, result: { ...result, contradictions } });
	}
	return score(outcomes, 'claude-opus-5-5');
};

/** The most a scoring run is asked for: the same score three times over. */
const three = (s: ReturnType<typeof score>) => [s, s, s];

const input = (over: Partial<RecordInput> = {}): RecordInput => ({
	mediator: 'claude',
	task: 'clash',
	limited: false,
	set: 'holdout',
	effort: 'medium',
	model: 'claude-opus-5-5',
	company: 'anthropic',
	runs: [],
	cases: dev.length,
	when: new Date('2027-01-05T10:00:00Z'),
	...over
});

describe('TSK-BF6306 recording a scoring run', () => {
	it('records a run that met the bar and offers the model, with its score and day', async () => {
		const perfect = await run(stub(true), true);
		const made = entryFrom(input({ runs: three(perfect) }));
		expect('entry' in made && made.entry).toMatchObject({
			company: 'anthropic',
			model: 'claude-opus-5-5',
			caught: 1,
			correct: 1,
			failed: 0,
			cases: dev.length,
			date: '2027-01-05'
		});
		if (!('entry' in made)) throw new Error('refused');
		const text = appendEntry('{\n\t"models": []\n}\n', made.entry);
		expect(offeredAfter(text)).toEqual([made.entry]);
		expect(text.endsWith('\n')).toBe(true);
	});

	it('records a run under the bar, and does not offer it', async () => {
		const blind = await run(stub(false), false);
		expect(blind.caught).toBeLessThan(0.95);
		const made = entryFrom(input({ runs: three(blind) }));
		if (!('entry' in made)) throw new Error('refused');
		const text = appendEntry('{"models": []}', made.entry);
		expect(parseScores(JSON.parse(text))).toHaveLength(1);
		expect(offeredAfter(text)).toEqual([]);
	});

	it('counts the worst of several runs', async () => {
		const good = await run(stub(true), true);
		const bad = await run(stub(false), false);
		const made = entryFrom(input({ runs: [good, bad, good] }));
		expect('entry' in made && made.entry.caught).toBe(bad.caught);
	});

	it('refuses each run that could not count: practice, a cut-short set, wording, dev, another effort, too few runs', async () => {
		const perfect = await run(stub(true), true);
		for (const over of [
			{ mediator: 'practice' as const },
			{ limited: true },
			{ task: 'wording' as const },
			{ set: 'dev' },
			{ effort: 'low' },
			{ effort: 'high' },
			{ runs: [perfect, perfect] },
			{ runs: [perfect] },
			{ runs: [] as ReturnType<typeof score>[] }
		]) {
			const made = entryFrom(input({ runs: three(perfect), ...over }));
			expect(made, JSON.stringify(Object.keys(over))).toHaveProperty('refused');
		}
	});

	it('asks the same before any paid call, from the flags alone', () => {
		const ok = {
			mediator: 'claude',
			task: 'clash',
			limited: false,
			set: 'holdout',
			effort: 'medium',
			runs: 3
		};
		expect(recordProblem(ok)).toBeNull();
		for (const over of [
			{ mediator: 'practice' },
			{ task: 'wording' },
			{ limited: true },
			{ set: 'dev' },
			{ effort: 'low' },
			{ runs: 2 }
		])
			expect(recordProblem({ ...ok, ...over }), JSON.stringify(over)).toEqual(expect.any(String));
	});

	it('keeps the set, effort, runs and the hash of the instructions in the entry', async () => {
		const perfect = await run(stub(true), true);
		const made = entryFrom(input({ runs: three(perfect) }));
		expect('entry' in made && made.entry).toMatchObject({
			set: 'holdout',
			effort: 'medium',
			runs: 3
		});
		expect('entry' in made && made.entry.prompt).toBe(currentPrompt());
	});

	it('replaces the earlier entry of the same model, so an old pass cannot outlive a failing rerun', async () => {
		const perfect = await run(stub(true), true);
		const blind = await run(stub(false), false);
		const first = entryFrom(input({ runs: three(perfect) }));
		const second = entryFrom(input({ runs: three(blind), when: new Date('2027-02-01T00:00:00Z') }));
		const other = entryFrom(input({ runs: three(perfect), model: 'claude-sonnet-5-5' }));
		if (!('entry' in first && 'entry' in second && 'entry' in other)) throw new Error('refused');
		let text = appendEntry('{"models": []}', first.entry);
		text = appendEntry(text, other.entry);
		expect(offeredFrom(JSON.parse(text)).map((m) => m.model)).toEqual([
			'claude-opus-5-5',
			'claude-sonnet-5-5'
		]);
		text = appendEntry(text, second.entry);
		const models = parseScores(JSON.parse(text));
		expect(models.map((m) => m.model)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']);
		expect(offeredFrom(JSON.parse(text)).map((m) => m.model)).toEqual(['claude-sonnet-5-5']);
	});
});
