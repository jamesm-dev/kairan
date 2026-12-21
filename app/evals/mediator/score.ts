import { type CheckResult, type Mediator, pairKey } from '#lib/server/mediator/mediator.ts';
import { createHash } from 'node:crypto';
import { CLAUDE_PRICES, OPENAI_PRICES } from '#lib/server/checks/prices.ts';
import { SYSTEM_PROMPT } from '#lib/server/mediator/claude.ts';
import { WORDING_PROMPT } from '#lib/server/mediator/claude-suggest.ts';
import { PRACTICE_MODEL } from '#lib/server/mediator/practice.ts';
import type { Suggester } from '#lib/server/mediator/suggest.ts';
import { BAR } from './bar.ts';
import type { Case, WordingCase } from './cases.ts';

/** One case checked once. A check that failed has no result, and counts as having found nothing. */
export type Outcome = { case: Case; result: CheckResult | null; error?: string };

/** From SPECS, "Mediator quality bar" (in bar.ts, which the app reads too). */
export { BAR };

/** USD per million tokens, in and out (the prices are in checks/prices.ts, the one place for them). */
export const PRICES: Record<string, readonly [number, number]> = {
	...CLAUDE_PRICES,
	...OPENAI_PRICES,
	// The free practice checker: no tokens, no cost. In the evals it costs nothing, unlike on a team's bill.
	[PRACTICE_MODEL]: [0, 0]
};

/** The models `--mediator claude` may use: Claude's priced ones only. */
export const CLAUDE_MODELS = Object.keys(CLAUDE_PRICES);
/** The models `--mediator openai` may use: OpenAI's priced ones only (ADR-0043 rule 7). */
export const OPENAI_MODELS = Object.keys(OPENAI_PRICES);

/** The pairs a check missed and the ones it made up. Arguable pairs are in neither. */
export function compare({ case: { expected }, result }: Outcome) {
	const wanted = new Set(expected.contradictions.map(([a, b]) => pairKey(a, b)));
	const arguable = new Set(expected.acceptable.map(([a, b]) => pairKey(a, b)));
	const found = new Set(result?.contradictions.map((c) => pairKey(c.change, c.other)) ?? []);
	return {
		caught: [...wanted].filter((p) => found.has(p)),
		missed: [...wanted].filter((p) => !found.has(p)),
		falseAlarms: [...found].filter((p) => !wanted.has(p) && !arguable.has(p))
	};
}

export function score(outcomes: Outcome[], model: string) {
	const pairs = outcomes.map(compare);
	const sum = (of: (i: number) => number) => outcomes.reduce((n, _, i) => n + of(i), 0);
	const caught = sum((i) => pairs[i]!.caught.length);
	const missed = sum((i) => pairs[i]!.missed.length);
	const falseAlarms = sum((i) => pairs[i]!.falseAlarms.length);
	const results = outcomes.flatMap((o) => o.result ?? []);

	// Labels are judged only where no arguable pair could have changed the answer.
	const labels = outcomes.flatMap(({ case: c, result }) => {
		const arguable = new Set(c.expected.acceptable.flat());
		return Object.entries(c.expected.labels)
			.filter(([id]) => !arguable.has(id))
			.map(([id, label]) => result?.labels[id] === label);
	});

	const shown = results.reduce((n, r) => n + r.contradictions.length, 0);
	const misquoted = results.reduce((n, r) => n + r.misquoted, 0);
	const [priceIn, priceOut] = PRICES[model] ?? [NaN, NaN];
	const cost = results.reduce((n, r) => n + r.tokensIn * priceIn + r.tokensOut * priceOut, 0) / 1e6;
	const times = results.map((r) => r.ms).sort((a, b) => a - b);

	return {
		checks: outcomes.length,
		failed: outcomes.length - results.length,
		caught: ratio(caught, caught + missed),
		correct: ratio(caught, caught + falseAlarms),
		labelsRight: ratio(labels.filter(Boolean).length, labels.length),
		quotesExact: ratio(shown, shown + misquoted),
		missedPairs: missed,
		falseAlarms,
		secondsTypical: percentile(times, 0.5) / 1000,
		secondsSlow: percentile(times, 0.95) / 1000,
		costPerCheck: cost / Math.max(1, results.length),
		costTotal: cost
	};
}

export type Score = ReturnType<typeof score>;

export const meetsBar = (s: Score) =>
	s.failed === 0 && s.caught >= BAR.caught && s.correct >= BAR.correct;

/** Nothing to find and nothing found is a perfect score, not a division by zero. */
const ratio = (part: number, whole: number, empty = 1) => (whole === 0 ? empty : part / whole);

/** The smallest measured value that at least this share of the values do not exceed. */
export const percentile = (sorted: number[], share: number) =>
	sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? NaN;

/** From the Wording epic: the share of suggestions that keep the meaning must reach this. */
export const WORDING_BAR = 0.95;

/** A suggester that declines more than this share of the cases is not helping: the bar is NOT MET. */
export const DECLINE_FLOOR = 0.1;

/** One suggestion judged: it passes when the checker calls the change wording and finds no clash. */
export type WordingOutcome = {
	id: string;
	/** The suggestion, or null when the suggester said the step needs none. */
	suggestion: string | null;
	result: CheckResult | null;
	error?: string;
};

/** A decline is not a pass: it says nothing about whether a suggestion keeps the meaning. */
export const declined = (o: WordingOutcome) => o.suggestion === null && !o.error;

export function wordingPasses(o: WordingOutcome) {
	if (o.error || o.suggestion === null) return false;
	return !!o.result && o.result.contradictions.length === 0 && o.result.labels.c1 === 'wording';
}

export function scoreWording(outcomes: WordingOutcome[]) {
	const asked = outcomes.filter((o) => !declined(o));
	const passed = asked.filter(wordingPasses).length;
	const declines = outcomes.length - asked.length;
	return {
		cases: outcomes.length,
		/** Cases that got a suggestion (or failed trying): the share below is over these only. */
		suggested: asked.length,
		declined: declines,
		declinedShare: ratio(declines, outcomes.length, 0),
		passed,
		share: ratio(passed, asked.length)
	};
}

export type WordingScore = ReturnType<typeof scoreWording>;

/** Met when enough suggestions keep the meaning, and the suggester did not decline too many cases. */
export const meetsWordingBar = (s: WordingScore) =>
	s.cases > 0 && s.share >= WORDING_BAR && s.declinedShare <= DECLINE_FLOOR;

/**
 * One wording case: the suggester proposes, the checker judges. Used by the eval and its test, so
 * both build the same check. `onError` sees a thrown error first; the suggestion is kept either way.
 */
export async function suggestAndJudge(
	c: WordingCase,
	suggester: Suggester,
	mediator: Mediator,
	onError?: (error: unknown) => void
): Promise<WordingOutcome> {
	let suggestion: string | null = null;
	try {
		const steps = c.context?.steps ?? [c.step];
		const context = { title: c.context?.title ?? 'Untitled', steps };
		suggestion = await suggester.wording(c.step.text, context);
		if (suggestion === null) return { id: c.id, suggestion, result: null };
		const result = await mediator.check({
			document: { title: context.title, sections: steps },
			changes: [
				{
					id: 'c1',
					type: 'edit',
					sectionId: c.step.id,
					before: c.step.text,
					after: suggestion,
					reason: 'Suggested wording'
				}
			]
		});
		return { id: c.id, suggestion, result };
	} catch (error) {
		onError?.(error);
		return { id: c.id, suggestion, result: null, error: String(error) };
	}
}

/** Why these flags cannot be used, or null. Pure, so a test can pin each refusal. */
export function flagProblem(flags: { mediator?: string; model?: string; effort?: string }) {
	if (flags.mediator !== 'claude' && flags.mediator !== 'openai' && (flags.model || flags.effort)) {
		// Otherwise a free practice check would be saved under the name of a model it never used.
		return "Add --mediator claude or --mediator openai to choose a model or effort (it costs money and needs the owner's yes); the free practice checker has neither.";
	}
	const models = flags.mediator === 'openai' ? OPENAI_MODELS : CLAUDE_MODELS;
	if (flags.model && !models.includes(flags.model)) {
		return `--model must be one of: ${models.join(', ')}`;
	}
	return null;
}

/** `--limit`: a positive whole number, or nothing. Anything else is an error, never an empty run. */
export function parseLimit(raw: string | undefined): number | undefined {
	if (raw === undefined) return undefined;
	const n = Number(raw);
	if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(n) || n < 1) {
		throw new Error('--limit must be a positive whole number');
	}
	return n;
}

/** Two results are comparable only if the instructions match; a wording run also has its own. */
export function promptHash(task: 'clash' | 'wording') {
	const text = task === 'wording' ? `${SYSTEM_PROMPT}\n${WORDING_PROMPT}` : SYSTEM_PROMPT;
	return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/** What a wording run cost: the checker's judging plus the suggester's own tokens. */
export function wordingCost(
	outcomes: WordingOutcome[],
	used: { tokensIn: number; tokensOut: number },
	model: string
) {
	const [priceIn, priceOut] = PRICES[model] ?? [NaN, NaN];
	const price = (tokensIn: number, tokensOut: number) =>
		(tokensIn * priceIn + tokensOut * priceOut) / 1e6;
	const judging = outcomes.reduce(
		(n, o) => n + price(o.result?.tokensIn ?? 0, o.result?.tokensOut ?? 0),
		0
	);
	const suggesting = price(used.tokensIn, used.tokensOut);
	return { judging, suggesting, total: judging + suggesting };
}
