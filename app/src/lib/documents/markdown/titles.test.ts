import { describe, expect, it } from 'vitest';
import { fileStem } from '../files/names.ts';
import { validateTitle } from './titles.ts';

describe('validateTitle', () => {
	it('accepts and trims', () => {
		expect(validateTitle('  Opening the shop ')).toEqual({ ok: true, title: 'Opening the shop' });
		expect(validateTitle('Café – 2024 (v2)')).toEqual({ ok: true, title: 'Café – 2024 (v2)' });
	});

	it.each([
		'',
		'   ',
		'a/b',
		'a\\b',
		'a:b',
		'a*b',
		'a?b',
		'a"b',
		'a<b',
		'a>b',
		'a|b',
		'a#b',
		'a^b',
		'a[b',
		'a]b',
		'a\u0000b',
		'a\nb',
		'a\u200bb',
		'a\u202eb',
		'.hidden',
		'x.md',
		'X.MD',
		'trailing.',
		'CON',
		'nul.txt',
		'COM1',
		'x'.repeat(101),
		'é'.repeat(51)
	])('refuses %j with a reason', (title) => {
		const result = validateTitle(title);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reasons.length).toBeGreaterThan(0);
	});

	it('allows exactly 100 bytes', () => {
		expect(validateTitle('x'.repeat(100)).ok).toBe(true);
		expect(validateTitle('é'.repeat(50)).ok).toBe(true);
	});

	it('keeps what a person sees: Persian, emoji sequences, flags', () => {
		for (const title of ['می\u200cخواهم', '\u{1F9D1}\u200d\u{1F373}', '\u{1F1EF}\u{1F1F5} Japan']) {
			expect(validateTitle(title)).toEqual({ ok: true, title });
		}
		expect(
			validateTitle('\u{1F3F4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}').ok
		).toBe(true);
	});

	it('refuses a stray joiner and a bidi override', () => {
		expect(validateTitle('a\u200db').ok).toBe(false);
		expect(validateTitle('a\u202eb').ok).toBe(false);
	});

	it('collapses whitespace and normalises to NFC', () => {
		expect(validateTitle('a  b')).toEqual({ ok: true, title: 'a b' });
		expect(validateTitle('a\u00a0b')).toEqual({ ok: true, title: 'a b' });
		expect(validateTitle('Cafe\u0301')).toEqual({ ok: true, title: 'Caf\u00e9' });
	});

	it('an accepted title is already its own file name', () => {
		for (const title of [
			'Opening the shop',
			'  Opening  the shop ',
			'Café – 2024 (v2)',
			'a\u00a0b',
			'Cafe\u0301',
			'می\u200cخواهم',
			'\u{1F9D1}\u200d\u{1F373}',
			'\u{1F1EF}\u{1F1F5} Japan',
			'x'.repeat(100),
			'é'.repeat(50)
		]) {
			const result = validateTitle(title);
			expect(result.ok).toBe(true);
			if (result.ok) expect(fileStem(result.title)).toBe(result.title);
		}
	});
});
