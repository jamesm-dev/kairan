import { describe, expect, it } from 'vitest';
import {
	MIN_CHANGED_WORDS,
	changedWords,
	draftKey,
	looksFinished,
	wasOffered,
	withOffered
} from './finished.ts';

/** TSK-CF5A83 */
const BASE = '## Start\n\n1. First step\n2. Second step\n3. Third step\n';

describe('TSK-CF5A83 looks finished', () => {
	it.each([
		['no change', BASE],
		[
			'whitespace only',
			'## Start\n\n\n1.   First step\n\n2. Second   step\n3. Third step   \n\n\n'
		],
		['renumbering only', '## Start\n\n7. First step\n8. Second step\n9. Third step\n'],
		['bullets for numbers', '## Start\n\n- First step\n- Second step\n- Third step\n'],
		['one word changed', BASE.replace('Second', 'Next')],
		['a typo fixed', BASE.replace('First', 'Frist')],
		[
			`under ${MIN_CHANGED_WORDS} words`,
			BASE + '4. Fourth and last\n' // 3 words added
		],
		['empty', '']
	])('a tiny edit never qualifies: %s', (_, draft) => {
		expect(looksFinished(BASE, draft)).toBe(false);
	});

	it('the threshold is exact: 7 changed words no, 8 yes', () => {
		const seven = BASE + 'one two three four five six seven\n';
		expect(changedWords(BASE, seven)).toBe(7);
		expect(looksFinished(BASE, seven)).toBe(false);
		const eight = BASE + 'one two three four five six seven eight\n';
		expect(changedWords(BASE, eight)).toBe(8);
		expect(looksFinished(BASE, eight)).toBe(true);
	});

	it('signs already in the base do not stop the offer, new ones do', () => {
		const base = BASE + 'Use File > Save As...\nTODO ask legal\n';
		const more = ' Send the signed form to the finance office before the end of the week\n';
		expect(looksFinished(base, base + '4.' + more)).toBe(true);
		expect(looksFinished(base, base + '4.' + more + 'Then pick Open...\n')).toBe(false);
		expect(looksFinished(base, base + '4.' + more + 'TODO more\n')).toBe(false);
		expect(looksFinished(base, base + '4.' + more + '5.\n')).toBe(false);
	});

	it('a real change with no unfinished signs qualifies', () => {
		const draft =
			BASE + '4. Send the signed form to the finance office before the end of the week\n';
		expect(changedWords(BASE, draft)).toBeGreaterThanOrEqual(MIN_CHANGED_WORDS);
		expect(looksFinished(BASE, draft)).toBe(true);
	});

	const big = BASE + '4. Send the signed form to the finance office before the end of the week\n';
	it.each([
		['an empty step', big + '5.\n'],
		['an empty bullet', big + '- \n'],
		['TODO', big + '5. TODO check the dates\n'],
		['todo in lower case', big + 'todo later\n'],
		['a trailing ellipsis character', big.trimEnd() + '…\n'],
		['a trailing three dots', big + 'Then we will see...\n']
	])('an unfinished sign stops it: %s', (_, draft) => {
		expect(looksFinished(BASE, draft)).toBe(false);
	});

	it('a word that only contains "todo" is not a sign', () => {
		expect(looksFinished(BASE, big + 'Mastodon accounts are not allowed here\n')).toBe(true);
	});
});

describe('TSK-CF5A83 asked once per draft', () => {
	it('remembers a draft by document and base version', () => {
		const a = draftKey('doc-1', 3);
		const b = draftKey('doc-1', 4);
		const cookie = withOffered(undefined, a);
		expect(wasOffered(cookie, a)).toBe(true);
		expect(wasOffered(cookie, b)).toBe(false);
		expect(withOffered(cookie, a)).toBe(cookie);
		expect(wasOffered(withOffered(cookie, b), a)).toBe(true);
	});

	it('drops anything in the cookie that is not a draft key', () => {
		const key = draftKey('doc-1', 3);
		expect(withOffered('junk,<b>x</b>,doc-2.1,a.b', key)).toBe(`doc-2.1,${key}`);
	});

	it('keeps only the newest drafts', () => {
		let cookie = '';
		for (let i = 0; i < 40; i++) cookie = withOffered(cookie, draftKey(`d${i}`, 1));
		expect(wasOffered(cookie, draftKey('d0', 1))).toBe(false);
		expect(wasOffered(cookie, draftKey('d39', 1))).toBe(true);
	});
});
