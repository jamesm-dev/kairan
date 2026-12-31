import type OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import type { z } from 'zod';
import { ANSWER_TOKENS, counter } from './answer.ts';
import type { Effort } from './claude.ts';
import {
	CombineAnswer,
	COMBINE_PROMPT,
	PassAnswer,
	PASS_PROMPT,
	WORDING_PROMPT,
	WordingAnswer
} from './claude-suggest.ts';
import { callOpenAI, readOpenAIAnswer } from './openai.ts';
import type { Step, SuggestContext, Suggester } from './suggest.ts';

export const OPENAI_SUGGESTER = 'openai';

/**
 * The suggester that asks OpenAI (TSK-BEE698), with Claude's instructions and answer shapes. A team's OpenAI key
 * runs the wording suggestions of its checks too, so they never go to Kairan's Claude key.
 */
export function openaiSuggester(
	client: OpenAI,
	{ model, effort }: { model: string; effort: Effort }
): Suggester {
	const count = counter();
	async function ask<T extends z.ZodType>(name: string, system: string, schema: T, data: unknown) {
		const format = zodTextFormat(schema, name);
		const response = await callOpenAI(client, count, {
			model,
			max_output_tokens: ANSWER_TOKENS,
			instructions: system,
			input: JSON.stringify(data),
			reasoning: { effort },
			store: false,
			text: {
				format: { type: 'json_schema', name: format.name, schema: format.schema, strict: true }
			}
		});
		return readOpenAIAnswer(response, schema);
	}
	const around = (context: SuggestContext) => ({
		title: context.title,
		official_steps: context.steps?.map(({ id, text }) => ({ id, text })) ?? []
	});

	return {
		name: OPENAI_SUGGESTER,
		practice: false,
		usage: count.usage,
		async wording(stepText, context) {
			const a = await ask('wording', WORDING_PROMPT, WordingAnswer, {
				...around(context),
				step: stepText
			});
			// The text is the block's exact Markdown: its final line break is part of it.
			return !a.changed || a.text.trim() === '' || a.text === stepText ? null : a.text;
		},
		async combine(versions, context) {
			const a = await ask('combine', COMBINE_PROMPT, CombineAnswer, {
				...around(context),
				versions
			});
			if (a.text.trim() === '') throw new Error('The suggester gave an empty combined version.');
			return a.text;
		},
		async pass(steps, context) {
			const a = await ask('pass', PASS_PROMPT, PassAnswer, {
				title: context?.title ?? '',
				steps: steps.map(({ id, text }) => ({ id, text }))
			});
			const back = new Map(a.steps.map((s) => [s.id, s.text]));
			// Same ids or nothing: a step that went missing or appeared is not a tidy-up.
			if (back.size !== steps.length || steps.some((s) => !back.has(s.id))) {
				throw new Error('The suggester changed which steps there are.');
			}
			return steps.map<Step>(({ id }) => ({ id, text: back.get(id) as string }));
		}
	};
}
