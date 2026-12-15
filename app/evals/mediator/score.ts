import { type CheckResult, pairKey } from '#lib/server/mediator/mediator.ts';
import type { Case } from './cases.ts';

/** One case checked once. A check that failed has no result, and counts as having found nothing. */
export type Outcome = { case: Case; result: CheckResult | null; error?: string };

/** From SPECS, "Mediator quality bar". */
export const BAR = { caught: 0.95, correct: 0.9 };

/** USD per million tokens, in and out: Anthropic's published prices as of 2026-11-03. */
export const PRICES: Record<string, readonly [number, number]> = {
	'claude-opus-5-5': [4, 20],
	'claude-sonnet-5-5': [2, 10],
	'claude-haiku-5-5': [0.1, 0.5]
};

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
const ratio = (part: number, whole: number) => (whole === 0 ? 1 : part / whole);

/** The smallest measured value that at least this share of the values do not exceed. */
export const percentile = (sorted: number[], share: number) =>
	sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? NaN;
