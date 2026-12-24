/** TSK-BEE698 the OpenAI mediator (ADR-0043 rules 6 to 8), against a local stand-in for the API: no network, no cost. */
import OpenAI from 'openai';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ANSWER_TOKENS, Unusable } from './answer.ts';
import { SYSTEM_PROMPT } from './claude.ts';
import type { Answer, CheckInput } from './mediator.ts';
import { openaiMediator } from './openai.ts';
import { openaiSuggester } from './openai-suggest.ts';
import { completed, failure, incomplete, refused, startStub, type Stub } from './openai.fixture.ts';

const input: CheckInput = {
	document: { title: 'T', sections: [{ id: 's1', text: 'Laptop on day 1' }] },
	changes: [
		{
			id: 'c1',
			type: 'edit',
			sectionId: 's1',
			before: 'Laptop on day 1',
			after: 'Laptop on day 3',
			reason: 'r'
		}
	]
};
const good: Answer = {
	contradictions: [
		{ change: 'c1', other: 's1', changeQuote: 'day 3', otherQuote: 'day 1', why: 'w' }
	],
	labels: [{ change: 'c1', label: 'contradiction' }]
};
const bad: Answer = {
	contradictions: [
		{ change: 'c1', other: 's1', changeQuote: 'day 9', otherQuote: 'day 1', why: 'w' }
	],
	labels: [{ change: 'c1', label: 'contradiction' }]
};

let stub: Stub;
beforeAll(async () => {
	stub = await startStub();
});
afterAll(() => stub.close());
afterEach(() => {
	stub.sent.length = 0;
});

const mediator = () =>
	openaiMediator(new OpenAI({ apiKey: 'test-key', baseURL: stub.url, maxRetries: 0 }), {
		model: 'gpt-6.2-sol',
		effort: 'medium'
	});

describe('TSK-BEE698 the OpenAI mediator', () => {
	it('sends the model, the instructions, the document as JSON, strict Structured Outputs and the effort', async () => {
		stub.reply(completed(JSON.stringify(good)));
		await mediator().check(input);
		const [one] = stub.sent;
		expect(one!.key).toBe('test-key');
		expect(one!.body).toMatchObject({
			model: 'gpt-6.2-sol',
			instructions: SYSTEM_PROMPT,
			reasoning: { effort: 'medium' },
			store: false
		});
		const data = JSON.parse(String(one!.body.input)) as {
			official_steps: unknown;
			submitted_changes: { id: string }[];
		};
		expect(data.official_steps).toEqual([{ id: 's1', text: 'Laptop on day 1' }]);
		expect(data.submitted_changes[0]!.id).toBe('c1');
		const format = (one!.body.text as { format: Record<string, unknown> }).format;
		expect(format).toMatchObject({ type: 'json_schema', strict: true });
		expect(format.schema).toMatchObject({ type: 'object', additionalProperties: false });
	});

	it('returns a good answer with its tokens and the model asked for, which the price list knows', async () => {
		stub.reply(
			completed(JSON.stringify(good), {
				model: 'gpt-6.2-sol-2027',
				usage: { input_tokens: 40, output_tokens: 12 }
			})
		);
		const m = mediator();
		const result = await m.check(input);
		expect(result).toMatchObject({
			misquoted: 0,
			tokensIn: 40,
			tokensOut: 12,
			// OpenAI answered with a dated name; the check is priced by the name it asked for.
			model: 'gpt-6.2-sol',
			labels: { c1: 'contradiction' }
		});
		expect(result.contradictions).toHaveLength(1);
		expect(m.usage()).toEqual({ tokensIn: 40, tokensOut: 12 });
	});

	it('throws away a misquote, asks once more, and adds up the count', async () => {
		stub.reply(completed(JSON.stringify(bad)), completed(JSON.stringify(good)));
		const m = mediator();
		const result = await m.check(input);
		expect(stub.sent).toHaveLength(2);
		expect(result).toMatchObject({ misquoted: 1, tokensIn: 20, tokensOut: 10 });
		expect(result.contradictions).toHaveLength(1);
		expect(m.usage()).toEqual({ tokensIn: 20, tokensOut: 10 });
	});

	it('asks only twice, even when the second answer misquotes too', async () => {
		stub.reply(completed(JSON.stringify(bad)));
		const result = await mediator().check(input);
		expect(stub.sent).toHaveLength(2);
		expect(result).toMatchObject({ misquoted: 2, contradictions: [] });
	});

	it('fails the check on a refusal, counts it, and does not ask again', async () => {
		stub.reply(refused());
		const m = mediator();
		await expect(m.check(input)).rejects.toBeInstanceOf(Unusable);
		expect(stub.sent).toHaveLength(1);
		expect(m.usage()).toEqual({ tokensIn: 10, tokensOut: 2 });
	});

	it('fails the check on an incomplete answer, counts it, and does not ask again', async () => {
		stub.reply(incomplete());
		const m = mediator();
		await expect(m.check(input)).rejects.toBeInstanceOf(Unusable);
		expect(stub.sent).toHaveLength(1);
		expect(m.usage()).toEqual({ tokensIn: 10, tokensOut: 7 });
	});

	it('counts an answer that does not say what it used at the most it could cost (ADR-0049 rule 11)', async () => {
		stub.reply(completed(JSON.stringify(good), { usage: null }));
		const m = mediator();
		const result = await m.check(input);
		expect(result.tokensOut).toBe(ANSWER_TOKENS);
		expect(result.tokensIn).toBeGreaterThan(0);
		expect(m.usage()).toEqual({ tokensIn: result.tokensIn, tokensOut: ANSWER_TOKENS });
	});

	it('counts the tokens of an answer that cannot be read afterwards', async () => {
		stub.reply(completed('not json', { usage: { input_tokens: 30, output_tokens: 9 } }));
		const m = mediator();
		await expect(m.check(input)).rejects.toThrow('no usable answer');
		expect(m.usage()).toEqual({ tokensIn: 30, tokensOut: 9 });
	});

	it('throws OpenAI’s own error as it is, for the worker to read by its status', async () => {
		stub.reply(failure(401, 'invalid_api_key', 'invalid_request_error'));
		await expect(mediator().check(input)).rejects.toMatchObject({ status: 401 });
		expect(stub.sent).toHaveLength(1);
	});
});

describe('TSK-BEE698 the OpenAI suggester', () => {
	it('sends the wording instructions with the step as data, and counts tokens', async () => {
		stub.reply(completed(JSON.stringify({ changed: true, text: 'Bring a laptop.' })));
		const s = openaiSuggester(
			new OpenAI({ apiKey: 'test-key', baseURL: stub.url, maxRetries: 0 }),
			{
				model: 'gpt-6.2-sol',
				effort: 'medium'
			}
		);
		expect(await s.wording('Laptop', { title: 'T' })).toBe('Bring a laptop.');
		expect(String(stub.sent[0]!.body.instructions)).toContain('clearer wording');
		expect(JSON.parse(String(stub.sent[0]!.body.input))).toMatchObject({ step: 'Laptop' });
		expect(s.usage()).toEqual({ tokensIn: 10, tokensOut: 5 });
		expect(s.practice).toBe(false);
	});
});
