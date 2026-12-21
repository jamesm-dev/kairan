/**
 * TSK-BEE698 scoring OpenAI's models (ADR-0043): the flags, the record rules and the errors that stop a run. Stub and
 * practice only: no network, no cost, and the held-back set is never read.
 */
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { currentPrompt, offeredFrom } from '#lib/server/mediator/scores.ts';
import { hopeless } from './hopeless.ts';
import { appendEntry, entryFrom, recordProblem, type RecordInput } from './record.ts';
import { CLAUDE_MODELS, flagProblem, OPENAI_MODELS, type Score } from './score.ts';

const perfect = { caught: 1, correct: 1, failed: 0 } as Score;
const input = (over: Partial<RecordInput> = {}): RecordInput => ({
	mediator: 'openai',
	task: 'clash',
	limited: false,
	set: 'holdout',
	effort: 'medium',
	model: 'gpt-6.2-sol',
	company: 'openai',
	runs: [perfect, perfect, perfect],
	cases: 60,
	when: new Date('2027-01-05T10:00:00Z'),
	...over
});

describe('TSK-BEE698 the flags of --mediator openai', () => {
	it('takes only OpenAI’s priced models, and Claude’s command only Claude’s', () => {
		expect(OPENAI_MODELS).toEqual(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna']);
		expect(flagProblem({ mediator: 'openai', model: 'gpt-6-luna', effort: 'medium' })).toBeNull();
		expect(flagProblem({ mediator: 'openai', model: 'claude-opus-5-5' })).toContain(
			'--model must be one of: gpt-6.3-astra'
		);
		expect(flagProblem({ mediator: 'claude', model: 'gpt-6.2-sol' })).toContain(
			`--model must be one of: ${CLAUDE_MODELS.join(', ')}`
		);
	});

	it('still refuses a model for the free practice checker', () => {
		expect(flagProblem({ mediator: 'practice', model: 'gpt-6.2-sol' })).toContain('--mediator');
	});
});

describe('TSK-BEE698 recording an OpenAI score', () => {
	it('writes company openai under the same rules, and offers the model once it meets the bar', () => {
		const made = entryFrom(input());
		if (!('entry' in made)) throw new Error('refused');
		expect(made.entry).toMatchObject({
			company: 'openai',
			model: 'gpt-6.2-sol',
			set: 'holdout',
			effort: 'medium',
			runs: 3,
			prompt: currentPrompt()
		});
		const text = appendEntry('{"models": []}', made.entry);
		expect(offeredFrom(JSON.parse(text)).map((m) => [m.company, m.model])).toEqual([
			['openai', 'gpt-6.2-sol']
		]);
	});

	it('refuses the same runs as Claude’s: a cut-short set, dev, another effort, too few runs, wording', () => {
		for (const over of [
			{ limited: true },
			{ set: 'dev' },
			{ effort: 'high' },
			{ runs: [perfect, perfect] },
			{ task: 'wording' as const },
			{ mediator: 'practice' as const }
		])
			expect(entryFrom(input(over)), JSON.stringify(Object.keys(over))).toHaveProperty('refused');
		expect(
			recordProblem({
				mediator: 'openai',
				task: 'clash',
				limited: false,
				set: 'holdout',
				effort: 'medium',
				runs: 3
			})
		).toBeNull();
	});

	it('keeps Claude’s and OpenAI’s entries of one model name apart', () => {
		const a = entryFrom(input({ company: 'anthropic', model: 'same-name' }));
		const b = entryFrom(input({ model: 'same-name' }));
		if (!('entry' in a && 'entry' in b)) throw new Error('refused');
		const text = appendEntry(appendEntry('{"models": []}', a.entry), b.entry);
		expect((JSON.parse(text) as { models: unknown[] }).models).toHaveLength(2);
	});
});

describe('TSK-BEE698 errors that stop a scoring run', () => {
	const api = (status: number, error: object) =>
		OpenAI.APIError.generate(status, { error }, undefined, new Headers());

	it('stops on OpenAI’s refused key, no permission, and a spent balance', () => {
		expect(hopeless(api(401, { code: 'invalid_api_key' }))).toBe(true);
		expect(hopeless(api(403, { code: 'forbidden' }))).toBe(true);
		expect(hopeless(api(429, { code: 'insufficient_quota', type: 'insufficient_quota' }))).toBe(
			true
		);
		expect(hopeless(api(429, { code: 'credit_balance_exhausted' }))).toBe(true);
	});

	it('does not stop on a plain rate limit, a server error or a stray error', () => {
		expect(hopeless(api(429, { code: 'rate_limit_exceeded', type: 'requests' }))).toBe(false);
		expect(hopeless(api(500, {}))).toBe(false);
		expect(hopeless(new Error('boom'))).toBe(false);
	});

	it('still stops on Claude’s', () => {
		const headers = new Headers();
		expect(hopeless(Anthropic.APIError.generate(401, { type: 'error' }, 'no', headers))).toBe(true);
	});
});
