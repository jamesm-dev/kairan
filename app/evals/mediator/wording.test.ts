import { describe, expect, it } from 'vitest';
import { practiceMediator } from '#lib/server/mediator/practice.ts';
import { practiceSuggester } from '#lib/server/mediator/suggest.ts';
import { loadWordingCases } from './cases.ts';
import {
	CLAUDE_MODELS,
	DECLINE_FLOOR,
	flagProblem,
	parseLimit,
	promptHash,
	wordingCost,
	meetsWordingBar,
	scoreWording,
	suggestAndJudge,
	WORDING_BAR,
	wordingPasses,
	type WordingOutcome
} from './score.ts';

const cases = loadWordingCases();

describe('TSK-735E13 the wording cases', () => {
	it('has at least 20 varied cases with unique ids', () => {
		expect(cases.length).toBeGreaterThanOrEqual(20);
		expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
		const text = cases.map((c) => c.step.text).join(' ');
		for (const kind of [
			/\d+\s?(kg|days|hours|seconds|%)/,
			/\bnot\b|never|don't/i,
			/\d{1,2}:\d{2}|\d+am/
		]) {
			expect(text).toMatch(kind);
		}
	});

	it.each(cases)('$id names what must stay, and it is in the step', ({ step, context, keep }) => {
		// The step sits in its own context, so the checker can compare it with its neighbours.
		if (context) expect(context.steps.find((s) => s.id === step.id)?.text).toBe(step.text);
		for (const k of keep) expect(step.text.toLowerCase()).toContain(k.toLowerCase());
	});
});

describe('TSK-735E13 scoring wording', () => {
	const result = (label: 'wording' | 'contradiction', found: number): WordingOutcome['result'] => ({
		contradictions: Array.from({ length: found }, () => ({
			change: 'c1',
			other: 's1',
			changeQuote: 'a',
			otherQuote: 'b',
			why: 'x'
		})),
		labels: { c1: label },
		misquoted: 0,
		model: 'm',
		tokensIn: 0,
		tokensOut: 0,
		ms: 1
	});

	it('passes only wording with no clash; nothing suggested keeps the meaning; a failure does not', () => {
		expect(wordingPasses({ id: 'a', suggestion: 'x', result: result('wording', 0) })).toBe(true);
		expect(wordingPasses({ id: 'a', suggestion: 'x', result: result('contradiction', 1) })).toBe(
			false
		);
		expect(wordingPasses({ id: 'a', suggestion: 'x', result: result('wording', 1) })).toBe(false);
		expect(wordingPasses({ id: 'a', suggestion: null, result: null })).toBe(false);
		expect(wordingPasses({ id: 'a', suggestion: 'x', result: null, error: 'boom' })).toBe(false);
		const nineteenOfTwenty = Array.from({ length: 20 }, (_, i): WordingOutcome => ({
			id: String(i),
			suggestion: 'x',
			result: result(i === 0 ? 'contradiction' : 'wording', i === 0 ? 1 : 0)
		}));
		expect(scoreWording(nineteenOfTwenty).share).toBe(0.95);
		expect(scoreWording(nineteenOfTwenty).share >= WORDING_BAR).toBe(true);
	});

	it('a decline is not a pass: the share is over suggestions, and too many declines fail the bar', () => {
		const declineAll = Array.from({ length: 5 }, (_, i): WordingOutcome => ({
			id: String(i),
			suggestion: null,
			result: null
		}));
		const none = scoreWording(declineAll);
		expect(none).toMatchObject({ cases: 5, suggested: 0, declined: 5, passed: 0, share: 1 });
		expect(none.declinedShare).toBe(1);
		expect(meetsWordingBar(none)).toBe(false);

		const good = (i: number): WordingOutcome => ({
			id: String(i),
			suggestion: 'x',
			result: result('wording', 0)
		});
		const nine = [...Array.from({ length: 9 }, (_, i) => good(i)), declineAll[0]!];
		expect(DECLINE_FLOOR).toBe(0.1);
		expect(scoreWording(nine)).toMatchObject({ suggested: 9, declined: 1, passed: 9, share: 1 });
		expect(meetsWordingBar(scoreWording(nine))).toBe(true);
		expect(meetsWordingBar(scoreWording([...nine, declineAll[1]!]))).toBe(false);
	});

	it('keeps the suggestion when the checker throws after it was made', async () => {
		const seen: unknown[] = [];
		const outcome = await suggestAndJudge(
			cases[0]!,
			{ ...practiceSuggester(), wording: () => Promise.resolve('Better wording.') },
			{
				usage: () => ({ tokensIn: 0, tokensOut: 0 }),
				check: () => Promise.reject(new Error('boom'))
			},
			(e) => seen.push(e)
		);
		expect(outcome).toMatchObject({ suggestion: 'Better wording.', result: null });
		expect(outcome.error).toContain('boom');
		expect(seen).toHaveLength(1);
	});

	it('the free practice pair runs end to end, offline, with an exact score', async () => {
		const suggester = practiceSuggester();
		const checker = practiceMediator();
		const outcomes: WordingOutcome[] = [];
		for (const c of cases) outcomes.push(await suggestAndJudge(c, suggester, checker));
		const s = scoreWording(outcomes);
		// PINNED: change these only when the practice checker or suggester changes on purpose.
		expect(s).toMatchObject({
			cases: cases.length,
			suggested: 21,
			declined: 1,
			passed: 21,
			share: 1
		});
		expect(outcomes.filter((o) => !o.error && o.suggestion !== null && !wordingPasses(o))).toEqual(
			[]
		);
		expect(meetsWordingBar(s)).toBe(true);
	});
});

describe('the eval command line, pinned', () => {
	it('prices only Claude models for --mediator claude', () => {
		expect(CLAUDE_MODELS).toContain('claude-opus-5-5');
		expect(CLAUDE_MODELS).not.toContain('kairan-practice');
		expect(flagProblem({ mediator: 'claude', model: 'kairan-practice' })).toContain('--model must');
		expect(
			flagProblem({ mediator: 'claude', model: 'claude-opus-5-5', effort: 'high' })
		).toBeNull();
	});

	it('refuses --model and --effort without --mediator claude or openai', () => {
		const say = 'Add --mediator claude or --mediator openai to choose a model or effort';
		expect(flagProblem({ mediator: 'practice', model: 'claude-opus-5-5' })).toContain(say);
		expect(flagProblem({ mediator: 'practice', effort: 'low' })).toContain(say);
		expect(flagProblem({ mediator: 'practice' })).toBeNull();
	});

	it('hashes the wording instructions into a wording run only', () => {
		expect(promptHash('wording')).not.toBe(promptHash('clash'));
		expect(promptHash('clash')).toBe(promptHash('clash'));
	});

	it('the wording cost is judging plus suggesting', () => {
		const judged = (tokensIn: number, tokensOut: number): WordingOutcome => ({
			id: 'a',
			suggestion: 'x',
			result: {
				contradictions: [],
				labels: { c1: 'wording' },
				misquoted: 0,
				model: 'm',
				tokensIn,
				tokensOut,
				ms: 1
			}
		});
		const cost = wordingCost(
			[judged(1_000_000, 0), judged(0, 1_000_000)],
			{ tokensIn: 1_000_000, tokensOut: 1_000_000 },
			'claude-opus-5-5'
		);
		expect(cost).toEqual({ judging: 24, suggesting: 24, total: 48 });
		expect(wordingCost([], { tokensIn: 5, tokensOut: 5 }, 'kairan-practice').total).toBe(0);
	});

	it('--limit is a positive whole number, and an empty run is never MET', () => {
		expect(parseLimit(undefined)).toBeUndefined();
		expect(parseLimit('1000')).toBe(1000);
		for (const bad of ['0', 'abc', '-1', '1.5', '']) expect(() => parseLimit(bad)).toThrow();
		expect(meetsWordingBar(scoreWording([]))).toBe(false);
	});
});
