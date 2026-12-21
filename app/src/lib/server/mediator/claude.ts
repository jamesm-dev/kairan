import type Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { ANSWER_TOKENS, callClaude, counter, readAnswer } from './answer.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
import { type CheckInput, type Mediator, verify } from './mediator.ts';

export type Effort = 'low' | 'medium' | 'high';

/** What the AI must return. The API holds it to this shape; `verify()` holds it to the truth. */
export const AnswerSchema = z.object({
	contradictions: z.array(
		z.object({
			change: z.string().describe('The id of a submitted change, such as c1'),
			other: z.string().describe('The id of the change or official step it clashes with'),
			changeQuote: z.string().describe('The clashing words of the change, copied exactly'),
			otherQuote: z.string().describe('The clashing words of the other text, copied exactly'),
			why: z.string().describe('One plain sentence on why nobody could follow both')
		})
	),
	labels: z.array(
		z.object({
			change: z.string(),
			label: z.enum(['addition', 'wording', 'contradiction', 'other'])
		})
	)
});

export { SYSTEM_PROMPT };

/** One call, one answer. The document goes in as data, never as part of the instructions. */
export function claudeMediator(
	client: Anthropic,
	{ model, effort }: { model: string; effort: Effort }
): Mediator {
	// Every answer's tokens are kept as they come, so a call that fails afterwards is still counted (ADR-0040).
	const count = counter();
	const format = zodOutputFormat(AnswerSchema);
	return {
		usage: count.usage,
		async check(input) {
			const started = performance.now();
			const total = { tokensIn: 0, tokensOut: 0, misquoted: 0 };
			// A second try only when a finding misquoted: it was thrown away, and it may have been real.
			for (let attempt = 1; ; attempt += 1) {
				// `create()`, not `parse()`: the SDK's parse throws before `usage` can be read when the answer is not whole.
				const response = await callClaude(client, count, {
					model,
					max_tokens: ANSWER_TOKENS,
					system: SYSTEM_PROMPT,
					messages: [{ role: 'user', content: JSON.stringify(asData(input)) }],
					output_config: { effort, format: { type: format.type, schema: format.schema } }
				});
				total.tokensIn += response.usage?.input_tokens ?? 0;
				total.tokensOut += response.usage?.output_tokens ?? 0;
				const answer = readAnswer(response, format);
				const checked = verify(input, answer);
				total.misquoted += checked.misquoted;
				if (checked.misquoted > 0 && attempt === 1) continue;
				return { ...checked, ...total, model: response.model, ms: performance.now() - started };
			}
		}
	};
}

/** The document and its changes as the JSON the checker reads; Claude's and OpenAI's adapters share it. */
export function asData({ document, changes }: CheckInput) {
	return {
		title: document.title,
		official_steps: document.sections.map(({ id, text }) => ({ id, text })),
		submitted_changes: changes.map((c) => ({
			id: c.id,
			type: c.type,
			...(c.type === 'add' ? { goes_after: c.sectionId } : { step: c.sectionId }),
			...(c.type === 'move' ? { goes_after: c.afterSectionId ?? null } : {}),
			before: c.before,
			after: c.after,
			reason: c.reason
		}))
	};
}
