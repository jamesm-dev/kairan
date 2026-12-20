/** TSK-BF6306, TSK-E91020 what the team owner is shown about the key, tried with a populated file and a failure. */
import { describe, expect, it } from 'vitest';
import { checkedInScores, currentPrompt } from '../mediator/scores.ts';
import { keyView } from './key-view.ts';
import type { KeyStatus } from './key.ts';

const entry = (over: object = {}) => ({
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
	prompt: currentPrompt(),
	...over
});
const status = (over: Partial<NonNullable<KeyStatus>> = {}): KeyStatus => ({
	provider: 'anthropic',
	lastFour: 'AbC1',
	setAt: new Date('2027-01-06T00:00:00Z'),
	failedAt: null,
	failure: null,
	...over
});

describe('keyView', () => {
	it('offers nothing from the checked-in file today, and says no model runs', () => {
		const view = keyView(checkedInScores, status());
		expect(view).toEqual({ offered: [], here: true, offeredFor: null, runs: null, failing: null });
	});

	it('lists a passing model with its score and date, and names the one the key runs', () => {
		const view = keyView({ models: [entry(), entry({ model: 'old', caught: 0.5 })] }, status());
		expect(view.offered).toEqual([
			{
				model: 'claude-sonnet-5-5',
				company: 'Anthropic',
				caught: 0.97,
				correct: 0.93,
				cases: 60,
				date: '2027-01-05'
			}
		]);
		expect(view.runs).toBe('claude-sonnet-5-5');
		// A site that does not run team keys (laptop, MEDIATOR=practice, no secret): saved, not used here.
		const there = keyView({ models: [entry()] }, status(), false);
		expect(there).toMatchObject({ here: false, runs: null, offeredFor: 'claude-sonnet-5-5' });
		// With no model offered, the reason is that none passed, wherever it is.
		expect(keyView({ models: [] }, status(), false)).toMatchObject({
			here: false,
			offeredFor: null
		});
		expect(there.offered).toHaveLength(1);
		// No key saved: nothing runs, though a model is offered.
		expect(keyView({ models: [entry()] }, null).runs).toBeNull();
	});

	it('shows a seeded failure with its time, and nothing while the key works', () => {
		const at = new Date('2027-01-07T08:30:00Z');
		expect(keyView({ models: [] }, status({ failure: 'no_credit', failedAt: at })).failing).toEqual(
			{
				failure: 'no_credit',
				at
			}
		);
		expect(keyView({ models: [] }, status()).failing).toBeNull();
		expect(keyView({ models: [] }, null).failing).toBeNull();
	});
});
