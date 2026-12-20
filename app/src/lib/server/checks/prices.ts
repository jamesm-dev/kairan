/**
 * What a check costs (ADR-0040): the prices, an estimate from the tokens used, and the calendar month a
 * team's cap counts in. Pure: nothing here reads the database or the clock.
 */
import { CLAUDE_MODEL } from '#lib/server/mediator/choose.ts';
import { PRACTICE_MODEL } from '#lib/server/mediator/practice.ts';

/** USD per million tokens, in and out: Anthropic's published prices as of 2026-11-03. */
export const PRICES: Record<string, readonly [number, number]> = {
	'claude-opus-5-5': [4, 20],
	'claude-sonnet-5-5': [2, 10],
	'claude-haiku-5-5': [0.1, 0.5]
};

const HIGHEST: readonly [number, number] = [
	Math.max(...Object.values(PRICES).map((p) => p[0])),
	Math.max(...Object.values(PRICES).map((p) => p[1]))
];

/**
 * The price of a model. The practice checker is counted at what Claude would have cost (rule 3); a model
 * that is missing or not listed at the highest price in and the highest out on the list (rule 2).
 */
export function priceOf(model: string | null | undefined): readonly [number, number] {
	if (model === PRACTICE_MODEL) return PRICES[CLAUDE_MODEL] ?? HIGHEST;
	if (typeof model === 'string' && Object.hasOwn(PRICES, model)) return PRICES[model]!;
	return HIGHEST;
}

const count = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

/** What the tokens cost, in dollars. Negative or odd counts are taken as none. */
export function estimateUsd(use: {
	model: string | null | undefined;
	tokensIn: number;
	tokensOut: number;
}): number {
	const [priceIn, priceOut] = priceOf(use.model);
	return (count(use.tokensIn) * priceIn + count(use.tokensOut) * priceOut) / 1_000_000;
}

/** About four characters a token, for the practice checker, which uses none: 0 for no text, else at least 1. */
export function practiceTokens(text: string): number {
	return text.length === 0 ? 0 : Math.max(1, Math.ceil(text.length / 4));
}

/** The first moment of the calendar month (UTC) the moment falls in. */
export function monthStart(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** The first moment of the next calendar month (UTC): when a team's spending starts again from nothing. */
export function nextMonthStart(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/**
 * Whether the spending (dollars) has reached the cap (cents). A cap of 0 is always reached, and so is any
 * spending or cap that is not a finite number (NaN, missing): a sum that went wrong never means no limit.
 */
export function capReached(spentUsd: number, capCents: number): boolean {
	if (typeof spentUsd !== 'number' || !Number.isFinite(spentUsd)) return true;
	if (typeof capCents !== 'number' || !Number.isFinite(capCents)) return true;
	return spentUsd * 100 >= capCents - 1e-9;
}

/** Dollars for a page: "$0.00", or "<$0.01" for something above nothing and below a cent. */
export function formatUsd(usd: number): string {
	if (!(usd > 0)) return '$0.00';
	if (usd < 0.01) return '<$0.01';
	return `$${usd.toFixed(2)}`;
}
