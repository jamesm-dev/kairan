/**
 * The clash checker on OpenAI's Responses API (ADR-0043 rules 6 to 8, TSK-BEE698): the same instructions, the same
 * JSON data and the same answer shape as Claude's, held to the shape by Structured Outputs and to the text by
 * `verify()`. Used only for a team's own OpenAI key, and only for a model that has a passing score.
 */
import type OpenAI from 'openai';
import { APIConnectionError, APIConnectionTimeoutError } from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import type { z } from 'zod';
import { ANSWER_TOKENS, BYTES_PER_TOKEN, counter, neverSent, Unusable } from './answer.ts';
import { AnswerSchema, asData, type Effort } from './claude.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
import { type CheckInput, type Mediator, verify } from './mediator.ts';

/** What one call to OpenAI is sent. */
type Params = OpenAI.Responses.ResponseCreateParamsNonStreaming;

/** The most a call with these words could cost, in tokens. */
const mostOf = (params: Params) => ({
	input_tokens: Math.ceil(Buffer.byteLength(JSON.stringify(params)) / BYTES_PER_TOKEN),
	output_tokens: params.max_output_tokens ?? ANSWER_TOKENS
});

/**
 * The tokens an answer says it used, or, when it does not say both, the most the call could cost (ADR-0049 rule 11):
 * a team's spending cap is never passed on a number that was not there.
 */
export function tokensOf(
	response: { usage?: { input_tokens?: number; output_tokens?: number } | null },
	params: Params
): { input_tokens: number; output_tokens: number } {
	const usage = response.usage;
	return typeof usage?.input_tokens === 'number' && typeof usage.output_tokens === 'number'
		? { input_tokens: usage.input_tokens, output_tokens: usage.output_tokens }
		: mostOf(params);
}

/**
 * One call to OpenAI whose cost is counted whatever happens, as `callClaude` does for Claude: the answer's tokens are
 * counted before anything else is done with it, and a call that may have run and was lost (a broken connection, a
 * timeout), or whose answer does not say what it used, is counted at the most it could cost. A timeout is
 * `Unusable`; a request that never left costs nothing.
 */
export async function callOpenAI(
	client: OpenAI,
	count: ReturnType<typeof counter>,
	params: Params
): Promise<OpenAI.Responses.Response> {
	try {
		const response = await client.responses.create(params);
		count.add({ usage: tokensOf(response, params) });
		return response;
	} catch (error) {
		if (error instanceof APIConnectionError && !neverSent(error)) {
			count.add({ usage: mostOf(params) });
			if (error instanceof APIConnectionTimeoutError)
				throw new Unusable('The checker did not answer in time.');
		}
		throw error;
	}
}

/**
 * The answer's value. A refusal, or an answer that stopped before it was whole, is `Unusable`: the same input
 * would stop the same way, so it is counted and never asked again, and it is never an empty answer.
 */
export function readOpenAIAnswer<S extends z.ZodType>(
	response: OpenAI.Responses.Response,
	schema: S
): z.infer<S> {
	const status = response.status;
	if (status === 'incomplete') {
		throw new Unusable(
			`The checker gave no whole answer (${response.incomplete_details?.reason ?? 'incomplete'}).`
		);
	}
	const parts = response.output.flatMap((item) => (item.type === 'message' ? item.content : []));
	if (parts.some((part) => part.type === 'refusal')) {
		throw new Unusable('The checker refused to answer.');
	}
	if (status !== undefined && status !== 'completed') {
		throw new Error(`The checker gave no usable answer (${status}).`);
	}
	try {
		return schema.parse(JSON.parse(response.output_text));
	} catch {
		throw new Error(`The checker gave no usable answer (${status ?? 'no status'}).`);
	}
}

/** One call, one answer, with the same one retry after a misquote as Claude's. */
export function openaiMediator(
	client: OpenAI,
	{ model, effort }: { model: string; effort: Effort }
): Mediator {
	// Every answer's tokens are kept as they come, so a call that fails afterwards is still counted (ADR-0040).
	const count = counter();
	const format = zodTextFormat(AnswerSchema, 'clash_answer');
	return {
		usage: count.usage,
		async check(input: CheckInput) {
			const started = performance.now();
			const total = { tokensIn: 0, tokensOut: 0, misquoted: 0 };
			// A second try only when a finding misquoted: it was thrown away, and it may have been real.
			for (let attempt = 1; ; attempt += 1) {
				const params: Params = {
					model,
					max_output_tokens: ANSWER_TOKENS,
					instructions: SYSTEM_PROMPT,
					input: JSON.stringify(asData(input)),
					reasoning: { effort },
					// Nothing is kept on OpenAI's side: a team's document is not stored there.
					store: false,
					text: {
						format: { type: 'json_schema', name: format.name, schema: format.schema, strict: true }
					}
				};
				const response = await callOpenAI(client, count, params);
				const used = tokensOf(response, params);
				total.tokensIn += used.input_tokens;
				total.tokensOut += used.output_tokens;
				const answer = readOpenAIAnswer(response, AnswerSchema);
				const checked = verify(input, answer);
				total.misquoted += checked.misquoted;
				if (checked.misquoted > 0 && attempt === 1) continue;
				// The model asked for, not the one named in the answer: OpenAI answers with a dated name that is not on the
				// price list, and a name off the list is priced at OpenAI's dearest rate.
				return { ...checked, ...total, model, ms: performance.now() - started };
			}
		}
	};
}
