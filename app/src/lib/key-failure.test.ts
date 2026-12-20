import { describe, expect, it } from 'vitest';
import { KEY_FAILURE_WORDS, keyFailureWords } from './key-failure.ts';

describe('TSK-E91020 what a failing key is called', () => {
	it('has one fixed sentence for each of the four codes, and none repeats a company’s words', () => {
		for (const code of ['refused', 'no_credit', 'gone', 'other'] as const) {
			expect(keyFailureWords(code)).toBe(KEY_FAILURE_WORDS[code]);
			expect(keyFailureWords(code)).toMatch(/checks are waiting\.$/);
		}
		expect(new Set(Object.values(KEY_FAILURE_WORDS)).size).toBe(4);
	});

	it('reads any other code as the last, never as something the company said', () => {
		for (const code of ['', 'nope', 'toString', '__proto__', 'constructor'])
			expect(keyFailureWords(code)).toBe(KEY_FAILURE_WORDS.other);
	});
});
