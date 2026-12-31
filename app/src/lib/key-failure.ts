/**
 * What a failing team key is called to the team owner: Kairan's own fixed sentences for each code (ADR-0040
 * rule 10). The company's own message is never stored, so it can never be shown.
 */
export const KEY_FAILURE_WORDS = {
	refused: 'The company refused your team’s key, so checks are waiting.',
	no_credit: 'Your team’s key is out of credit, so checks are waiting.',
	gone: 'Your team’s key is gone or can no longer be used, so checks are waiting.',
	other: 'Your team’s key failed another way, so checks are waiting.'
} as const;

export type KeyFailureCode = keyof typeof KEY_FAILURE_WORDS;

/** A stored code as a sentence; anything the code does not know reads as the last. */
export const keyFailureWords = (code: string): string =>
	Object.hasOwn(KEY_FAILURE_WORDS, code)
		? KEY_FAILURE_WORDS[code as KeyFailureCode]
		: KEY_FAILURE_WORDS.other;
