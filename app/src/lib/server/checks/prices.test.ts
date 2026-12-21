import { describe, expect, it } from 'vitest';
import {
	CLAUDE_MODELS,
	OPENAI_MODELS,
	PRICES as EVAL_PRICES
} from '../../../../evals/mediator/score.ts';
import { CLAUDE_MODEL } from '../mediator/choose.ts';
import { PRACTICE_MODEL } from '../mediator/practice.ts';
import {
	capReached,
	CLAUDE_PRICES,
	estimateUsd,
	formatUsd,
	monthStart,
	nextMonthStart,
	OPENAI_PRICES,
	PRICES,
	practiceTokens,
	priceOf
} from './prices.ts';
import { ceilingsOf, dollarsOf } from './settings.ts';

describe('TSK-1E2A52 what a check costs', () => {
	it('lists the three Claude models and the three OpenAI ones, each company apart, and practice at nothing', () => {
		expect(Object.keys(CLAUDE_PRICES).sort()).toEqual([
			'claude-haiku-5-5',
			'claude-opus-5-5',
			'claude-sonnet-5-5'
		]);
		expect(OPENAI_PRICES).toEqual({
			'gpt-6.3-astra': [8, 40],
			'gpt-6.2-sol': [2, 10],
			'gpt-6-luna': [0.1, 0.5]
		});
		expect(PRICES).toEqual({ ...CLAUDE_PRICES, ...OPENAI_PRICES });
		expect(EVAL_PRICES).toEqual({ ...PRICES, [PRACTICE_MODEL]: [0, 0] });
		expect(EVAL_PRICES[PRACTICE_MODEL]).toEqual([0, 0]);
		// Each scoring command takes its own company's models only.
		expect(CLAUDE_MODELS).toEqual(Object.keys(CLAUDE_PRICES));
		expect(OPENAI_MODELS).toEqual(Object.keys(OPENAI_PRICES));
	});

	it('prices a listed model, practice as Claude, and anything else as the dearest', () => {
		expect(priceOf('claude-sonnet-5-5')).toEqual([2, 10]);
		expect(priceOf(PRACTICE_MODEL)).toEqual(PRICES[CLAUDE_MODEL]);
		for (const other of ['', null, undefined, 'toString', '__proto__'])
			expect(priceOf(other as string), String(other)).toEqual([4, 20]);
		// OpenAI's prices are read, and a GPT model that is not listed is counted at OpenAI's dearest (TSK-BEE698).
		expect(priceOf('gpt-6.2-sol')).toEqual([2, 10]);
		expect(priceOf('gpt-9')).toEqual([8, 40]);
	});

	it('works the cost out from the tokens, taking odd counts as none', () => {
		expect(estimateUsd({ model: 'claude-opus-5-5', tokensIn: 1_000_000, tokensOut: 500_000 })).toBe(
			14
		);
		expect(
			estimateUsd({ model: 'claude-haiku-5-5', tokensIn: 10_000, tokensOut: 2_000 })
		).toBeCloseTo(0.002);
		expect(estimateUsd({ model: null, tokensIn: 1_000_000, tokensOut: 0 })).toBe(4);
		expect(estimateUsd({ model: PRACTICE_MODEL, tokensIn: 250_000, tokensOut: 0 })).toBe(1);
		for (const bad of [-5, NaN, Infinity, -Infinity])
			expect(estimateUsd({ model: 'claude-opus-5-5', tokensIn: bad, tokensOut: bad })).toBe(0);
	});

	it('counts about four characters a token for the practice checker', () => {
		expect(practiceTokens('')).toBe(0);
		expect(practiceTokens('a')).toBe(1);
		expect(practiceTokens('abcd')).toBe(1);
		expect(practiceTokens('abcde')).toBe(2);
		expect(practiceTokens('x'.repeat(100_000))).toBe(25_000);
	});

	it('turns the month over in UTC, at the year end and on a leap day', () => {
		const at = (s: string) => new Date(s);
		expect(monthStart(at('2026-12-20T10:00:00Z')).toISOString()).toBe('2026-12-01T00:00:00.000Z');
		expect(nextMonthStart(at('2026-12-31T23:59:59.999Z')).toISOString()).toBe(
			'2027-01-01T00:00:00.000Z'
		);
		expect(monthStart(at('2026-12-31T23:59:59.999Z')).toISOString()).toBe(
			'2026-12-01T00:00:00.000Z'
		);
		expect(monthStart(at('2027-01-01T00:00:00.000Z')).toISOString()).toBe(
			'2027-01-01T00:00:00.000Z'
		);
		expect(monthStart(at('2028-02-29T12:00:00Z')).toISOString()).toBe('2028-02-01T00:00:00.000Z');
		expect(nextMonthStart(at('2028-02-29T23:59:59.999Z')).toISOString()).toBe(
			'2028-03-01T00:00:00.000Z'
		);
		// An hour either side of midnight in another zone does not move the month.
		expect(monthStart(at('2026-03-01T00:30:00+05:00')).toISOString()).toBe(
			'2026-02-01T00:00:00.000Z'
		);
	});

	it('says a cap is reached at the cap, and a cap of nothing always is', () => {
		expect(capReached(19.99, 2000)).toBe(false);
		expect(capReached(20, 2000)).toBe(true);
		expect(capReached(20.01, 2000)).toBe(true);
		expect(capReached(0, 0)).toBe(true);
		expect(capReached(0, 1)).toBe(false);
		expect(capReached(0.07 * 3, 21)).toBe(true);
	});

	it('TSK-1E2A52: treats spending or a cap that is not a finite number as reached, never as no limit', () => {
		expect(capReached(NaN, 2000)).toBe(true);
		expect(capReached(Infinity, 2000)).toBe(true);
		expect(capReached(undefined as unknown as number, 2000)).toBe(true);
		expect(capReached(0, NaN)).toBe(true);
		expect(capReached(0, undefined as unknown as number)).toBe(true);
		expect(capReached(0, Infinity)).toBe(true);
	});

	it('writes dollars for a page', () => {
		expect(formatUsd(0)).toBe('$0.00');
		expect(formatUsd(-1)).toBe('$0.00');
		expect(formatUsd(NaN)).toBe('$0.00');
		expect(formatUsd(0.004)).toBe('<$0.01');
		expect(formatUsd(0.0099)).toBe('<$0.01');
		expect(formatUsd(0.01)).toBe('$0.01');
		expect(formatUsd(12.345)).toBe('$12.35');
	});
});

describe('TSK-1E2A52 Kairan’s ceilings', () => {
	it('defaults to $20 a team and $100 in all', () => {
		expect(ceilingsOf({})).toEqual({ teamCents: 2000, siteCents: 10_000 });
		expect(ceilingsOf({ CHECKS_TEAM_CEILING: '  ', CHECKS_SITE_CEILING: '' })).toEqual({
			teamCents: 2000,
			siteCents: 10_000
		});
	});

	it('takes whole dollars, trimmed, and 0', () => {
		expect(ceilingsOf({ CHECKS_TEAM_CEILING: ' 5 ', CHECKS_SITE_CEILING: '250' })).toEqual({
			teamCents: 500,
			siteCents: 25_000
		});
		expect(ceilingsOf({ CHECKS_TEAM_CEILING: '0', CHECKS_SITE_CEILING: '0' })).toEqual({
			teamCents: 0,
			siteCents: 0
		});
		expect(dollarsOf('X', '100000', 1)).toBe(100000);
	});

	it('refuses anything else, without repeating it', () => {
		for (const bad of ['-1', '1.5', '20 dollars', '1e3', '100001', '0x10', 'abc', '9999999999']) {
			let said = '';
			try {
				ceilingsOf({ CHECKS_SITE_CEILING: bad });
			} catch (error) {
				said = (error as Error).message;
			}
			expect(said, bad).toMatch(/CHECKS_SITE_CEILING must be a whole number/);
			expect(said, bad).not.toContain(bad);
		}
	});
});
