import type Anthropic from '@anthropic-ai/sdk';
import { APIConnectionError, APIConnectionTimeoutError } from '@anthropic-ai/sdk';

/** The most one answer may be, in tokens: the `max_tokens` of every call. */
export const ANSWER_TOKENS = 16_000;

/**
 * An answer that stopped before it was whole (cut off at the limit, a refusal, no room left): the same input
 * would stop the same way, so it is counted and never asked again.
 */
export class Unusable extends Error {}

/**
 * What a call is worth in tokens, kept as it comes. `add` is called with the response before anything else is
 * done with it, so a call that fails afterwards is still counted (ADR-0040).
 */
export function counter() {
	const used = { tokensIn: 0, tokensOut: 0 };
	return {
		add(response: { usage?: { input_tokens?: number; output_tokens?: number } | null }) {
			used.tokensIn += response.usage?.input_tokens ?? 0;
			used.tokensOut += response.usage?.output_tokens ?? 0;
		},
		usage: () => ({ ...used })
	};
}

type Format<T> = { type: 'json_schema'; schema: Record<string, unknown>; parse(text: string): T };

/**
 * The answer's value. The SDK's own `messages.parse()` throws before the caller sees `usage` when the answer is
 * not whole, which is why the call is `create()` and the reading is done here, after the count.
 */
export function readAnswer<T>(response: Anthropic.Message, format: Format<T>): T {
	const stop = response.stop_reason;
	if (stop === 'max_tokens' || stop === 'refusal' || stop === 'model_context_window_exceeded') {
		throw new Unusable(`The checker gave no whole answer (${stop}).`);
	}
	// Thinking blocks come first when there are any: the answer is the text block.
	const block = response.content.find((b) => b.type === 'text');
	if (!block || block.type !== 'text') {
		throw new Error(`The checker gave no usable answer (${stop ?? 'no stop'}).`);
	}
	try {
		return format.parse(block.text);
	} catch {
		throw new Error(`The checker gave no usable answer (${stop ?? 'no stop'}).`);
	}
}

/**
 * How long one call to Claude may take, and it is not tried again by the client: a check makes at most two calls
 * (the second only after a misquote), so 2 x 140 s fits inside the 5-minute lease, which is renewed once before the
 * first. A call that is not answered by then is stuck, and is counted as if it had run to the end.
 */
export const CALL_TIMEOUT_MS = 140 * 1000;

/**
 * What a call may be asked for so that its answer arrives in time. The assumption is 50 output tokens a second, slower
 * than a large model gives (about 67 a second measured), with any thinking counted in: so the 140 s allow 7,000 tokens
 * of the 16,000 an answer may be. An honest large input fails visibly as too large, rather than timing out for ever.
 */
export const TOKENS_PER_SECOND = 50;
export const FIT_TOKENS = Math.min(
	ANSWER_TOKENS,
	Math.floor((CALL_TIMEOUT_MS / 1000) * TOKENS_PER_SECOND)
);

/** Text costs about a token for 3 bytes: the safe side of what English, and far more of other scripts, takes. */
export const BYTES_PER_TOKEN = 3;

/**
 * A label costs about 15 tokens, from the longest one the schema allows: `{"change":"c1000","label":"contradiction"},`
 * is 45 characters. Half of what fits is left for the findings and any thinking, which share the answer.
 */
export const LABEL_TOKENS = Math.ceil(
	'{"change":"c1000","label":"contradiction"},'.length / BYTES_PER_TOKEN
);
export const MOST_CHANGES = Math.floor(FIT_TOKENS / 2 / LABEL_TOKENS);
/**
 * A pass returns every step again: its text, and its id (a UUID, some 25 to 30 tokens) with the JSON around it, which is
 * 120 bytes a step on top of the text. A quarter of what fits is left for thinking.
 */
export const BYTES_PER_STEP = 120;
export const MOST_PASS_BYTES = Math.floor((FIT_TOKENS * 3) / 4) * BYTES_PER_TOKEN;
/** One step's wording, or the versions a combine brings together, come back as text: half of what fits is the most. */
export const MOST_STEP_BYTES = Math.floor(FIT_TOKENS / 2) * BYTES_PER_TOKEN;

export const tooManyChanges = (count: number) => count > MOST_CHANGES;
export const tooLargeForPass = (steps: { text: string }[]) =>
	steps.reduce((sum, s) => sum + Buffer.byteLength(s.text, 'utf8') + BYTES_PER_STEP, 0) >
	MOST_PASS_BYTES;
export const tooLargeForStep = (...texts: string[]) =>
	texts.reduce((sum, t) => sum + Buffer.byteLength(t, 'utf8'), 0) > MOST_STEP_BYTES;

/**
 * Network failures that happen before a request is sent: the name was not found, or nothing answered on the
 * address. Nothing reached Claude, so nothing was charged. Anything else (a connection that broke, a timeout) may
 * have run.
 */
const NEVER_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

/** Whether a connection error says, somewhere in its causes, that the request never left this server. */
export function neverSent(error: unknown): boolean {
	let at: unknown = error;
	for (let depth = 0; depth < 5 && at && typeof at === 'object'; depth += 1) {
		const code = (at as { code?: unknown }).code;
		if (typeof code === 'string' && NEVER_SENT.has(code)) return true;
		at = (at as { cause?: unknown }).cause;
	}
	return false;
}

/**
 * One call to Claude whose cost is counted whatever happens. A call that is not answered in time (or whose connection
 * breaks) may well have run, and been charged: it is counted at the most it could be, the request's bytes over 3 for
 * what went in and the whole `max_tokens` for what came out. A timeout will happen again for the same input, so it is
 * `Unusable`; any other broken connection is thrown on as it is, to be tried again, each try counted. A request that never left
 (see `neverSent`) costs nothing and is counted as nothing, so an outage does not use up a month's limit.
 */
export async function callClaude(
	client: Anthropic,
	count: ReturnType<typeof counter>,
	params: Anthropic.MessageCreateParamsNonStreaming
): Promise<Anthropic.Message> {
	try {
		const response = await client.messages.create(params);
		count.add(response);
		return response;
	} catch (error) {
		if (error instanceof APIConnectionError && !neverSent(error)) {
			count.add({
				usage: {
					input_tokens: Math.ceil(Buffer.byteLength(JSON.stringify(params)) / BYTES_PER_TOKEN),
					output_tokens: params.max_tokens
				}
			});
			if (error instanceof APIConnectionTimeoutError)
				throw new Unusable('The checker did not answer in time.');
		}
		throw error;
	}
}
