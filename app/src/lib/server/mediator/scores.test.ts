/** TSK-BF6306 only models that met the bar are offered, from the checked-in scores. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BAR } from '../../../../evals/mediator/bar.ts';
import { promptHash } from '../../../../evals/mediator/score.ts';
import { CLAUDE_EFFORT } from './choose.ts';
import {
	currentPrompt,
	modelFor,
	offeredFrom,
	offeredModels,
	parseEntry,
	parseScores,
	SCORED_EFFORT
} from './scores.ts';

const good = {
	company: 'anthropic',
	model: 'claude-sonnet-5-5',
	caught: 0.97,
	correct: 0.93,
	failed: 0,
	cases: 60,
	date: '2027-01-05',
	set: 'holdout',
	effort: 'medium',
	runs: 3,
	prompt: currentPrompt()
};

describe('TSK-BF6306 the scores file', () => {
	it('parses as the checked in file, and lists no model today', () => {
		const file = JSON.parse(readFileSync('evals/mediator/scores.json', 'utf8')) as {
			models: unknown[];
		};
		expect(Array.isArray(file.models)).toBe(true);
		// Every entry in the file is well formed: none is silently dropped.
		expect(parseScores(file)).toHaveLength(file.models.length);
		expect(file.models).toEqual([]);
		expect(offeredModels()).toEqual([]);
	});

	it('offers a model that met the bar, and not one under it', () => {
		expect(offeredFrom({ models: [good] })).toEqual([good]);
		expect(offeredFrom({ models: [{ ...good, caught: BAR.caught - 0.001 }] })).toEqual([]);
		expect(offeredFrom({ models: [{ ...good, correct: BAR.correct - 0.001 }] })).toEqual([]);
		expect(
			offeredFrom({ models: [{ ...good, caught: BAR.caught, correct: BAR.correct }] })
		).toHaveLength(1);
		// A run with a failed check did not meet the bar.
		expect(offeredFrom({ models: [{ ...good, failed: 1 }] })).toEqual([]);
	});

	it('counts only a held-back, medium-effort, repeated score made with the instructions the app has now', () => {
		expect(SCORED_EFFORT).toBe(CLAUDE_EFFORT);
		expect(currentPrompt()).toBe(promptHash('clash'));
		for (const over of [
			{ set: 'dev' },
			{ effort: 'low' },
			{ effort: 'high' },
			{ runs: 2 },
			{ runs: 1 },
			// A change to the clash instructions voids every earlier score.
			{ prompt: '0'.repeat(12) }
		])
			expect(offeredFrom({ models: [{ ...good, ...over }] }), JSON.stringify(over)).toEqual([]);
		// Still well formed, only not offered.
		expect(parseScores({ models: [{ ...good, prompt: '0'.repeat(12) }] })).toHaveLength(1);
	});

	it('never offers an entry that is malformed', () => {
		const bad: unknown[] = [
			null,
			'x',
			[],
			{},
			{ ...good, company: 'nobody' },
			{ ...good, model: '' },
			{ ...good, model: 'a b' },
			{ ...good, model: 'x'.repeat(101) },
			{ ...good, caught: '1' },
			{ ...good, caught: 1.2 },
			{ ...good, correct: -0.1 },
			{ ...good, caught: Number.NaN },
			{ ...good, failed: 0.5 },
			{ ...good, cases: 0 },
			{ ...good, date: '2027-02-30' },
			{ ...good, date: 'today' },
			{ ...good, extra: true },
			{ ...good, set: 'all' },
			{ ...good, effort: 'max' },
			{ ...good, runs: 0 },
			{ ...good, runs: 6 },
			{ ...good, prompt: 'xyz' },
			{ ...good, prompt: 'ABCDEF012345' },
			{ ...good, date: undefined }
		];
		for (const entry of bad) expect(parseEntry(entry), JSON.stringify(entry)).toBeNull();
		expect(offeredFrom({ models: bad })).toEqual([]);
		// One bad entry does not hide a good one beside it.
		expect(offeredFrom({ models: [bad[4], good] })).toEqual([good]);
		for (const file of [null, 5, {}, { models: 'x' }, { models: {} }])
			expect(offeredFrom(file)).toEqual([]);
	});

	it('does not offer a company the app has no adapter for, however well it scored', () => {
		expect(offeredFrom({ models: [{ ...good, company: 'google', model: 'gemini-x' }] })).toEqual(
			[]
		);
	});

	it('picks the first offered model of a company, in file order', () => {
		const second = { ...good, model: 'claude-haiku-5-5' };
		expect(modelFor('anthropic', offeredFrom({ models: [good, second] }))).toBe(good.model);
		expect(modelFor('anthropic', offeredFrom({ models: [{ ...good, caught: 0.1 }, second] }))).toBe(
			second.model
		);
		expect(modelFor('openai', offeredFrom({ models: [good] }))).toBeNull();
		expect(modelFor('anthropic', [])).toBeNull();
	});
});
