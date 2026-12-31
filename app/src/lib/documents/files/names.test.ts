import { describe, expect, it } from 'vitest';
import {
	contentDisposition,
	fileName,
	folderName,
	MAX_NAME_BYTES,
	validateDepartmentName
} from './names.ts';

const HOSTILE = [
	'../../etc/passwd',
	'..\\..\\Windows\\System32',
	'C:\\Users\\me\\file',
	'C:file',
	'/absolute/path',
	'..',
	'.',
	'...',
	'.hidden',
	'CON',
	'con',
	'nul.txt',
	'Aux .md',
	'COM1',
	'LPT9.log',
	'com\u00b9',
	'name.',
	'name ',
	'name. . ',
	'tab\there',
	'new\nline',
	'nul\u0000byte',
	'a\u202Ereversed',
	'what?*<>|"',
	'[[link]] #tag ^block',
	'',
	'   ',
	'\ud800lone',
	'zero\u200bwidth',
	'x'.repeat(500),
	'\u{1F600}'.repeat(200),
	'\u00e9'.repeat(300)
];

function expectSafe(name: string) {
	expect(name).not.toBe('');
	expect(name).not.toMatch(/[\\/:*?"<>|#^[\]]/);
	expect(name).not.toMatch(/\p{Cc}/u);
	expect(name).not.toContain('..');
	expect(name).not.toMatch(/^[. ]|[. ]$/);
	expect(name).not.toMatch(/^(con|prn|aux|nul|(com|lpt)[0-9\u00b9\u00b2\u00b3])\s*(\.|$)/i);
	expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(MAX_NAME_BYTES + 3);
}

describe('file and folder names (tsk-2cc8cc)', () => {
	it.each(HOSTILE)('makes %j safe, the same way every time', (raw) => {
		for (const name of [fileName(raw), folderName(raw)]) {
			expectSafe(name);
		}
		expect(fileName(raw)).toBe(fileName(raw));
		expect(fileName(raw).endsWith('.md')).toBe(true);
	});

	it('keeps an ordinary title as it is', () => {
		expect(fileName('Opening the shop')).toBe('Opening the shop.md');
		expect(fileName('Caf\u00e9 \u2013 closing')).toBe('Caf\u00e9 \u2013 closing.md');
		expect(folderName('Front of house')).toBe('Front of house');
	});

	it('names the specific hostile cases', () => {
		expect(fileName('../../etc/passwd')).toBe('etc passwd.md');
		expect(fileName('CON')).toBe('CON_.md');
		expect(fileName('nul.txt')).toBe('nul_.txt.md');
		expect(fileName('name. . ')).toBe('name.md');
		expect(fileName('..')).toBe('Untitled.md');
		expect(folderName('..')).toBe('Untitled folder');
		expect(fileName('C:\\x')).toBe('C x.md');
	});

	it('keeps what a person sees: emoji joined into one, and the non-joiner some scripts spell with', () => {
		expect(fileName('\u{1F9D1}\u200d\u{1F373} Kitchen')).toBe(
			'\u{1F9D1}\u200d\u{1F373} Kitchen.md'
		);
		expect(fileName('\u{1F9D1}\u{1F3FD}\u200d\u{1F373} Chef')).toBe(
			'\u{1F9D1}\u{1F3FD}\u200d\u{1F373} Chef.md'
		);
		expect(fileName('\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645')).toBe(
			'\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645.md'
		);
		// A joiner that joins no emoji is hidden, and goes.
		expect(fileName('Sha\u200dred')).toBe('Sha red.md');
	});

	it('does not split a character when it cuts a long name', () => {
		const name = folderName('\u{1F600}'.repeat(200));
		expect(name).toBe('\u{1F600}'.repeat(25));
	});
});

describe('department names', () => {
	it('accepts and trims a plain name', () => {
		expect(validateDepartmentName('  Front of house ')).toEqual({
			ok: true,
			name: 'Front of house'
		});
	});

	it.each(['Shared', 'shared', ' SHARED ', 'Shared\u200b', 'Sha\u200dred'])(
		'reserves %j',
		(name) => {
			const result = validateDepartmentName(name);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.reasons.join(' ')).toContain('Shared');
		}
	);

	it.each(['\u{1F9D1}\u200d\u{1F373} Kitchen', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645'])(
		'accepts %j as typed',
		(name) => {
			expect(validateDepartmentName(name)).toEqual({ ok: true, name });
		}
	);

	it.each([
		'a/b',
		'a\\b',
		'a:b',
		'a#b',
		'a[b]',
		'a\nb',
		'CON',
		'Notes.md',
		'NOTES.MD',
		'a\u200bb',
		'',
		'.x',
		'x.',
		'n'.repeat(200)
	])('refuses %j with reasons', (name) => {
		const result = validateDepartmentName(name);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reasons.length).toBeGreaterThan(0);
	});
});

describe('content disposition', () => {
	it('gives an ASCII fallback and the exact UTF-8 name', () => {
		const header = contentDisposition('Caf\u00e9 plan.md');
		expect(header).toBe(
			`attachment; filename="Caf_ plan.md"; filename*=UTF-8''Caf%C3%A9%20plan.md`
		);
	});

	it('never lets a quote, CR or LF through', () => {
		const header = contentDisposition('a"b\r\nSet-Cookie: x=1\\;(\')*.md');
		expect(header).toMatch(
			/^attachment; filename="[^"\\\r\n;]*"; filename\*=UTF-8''[A-Za-z0-9!#$&+\-.^_`|~%]*$/
		);
		const fallback = /filename="([^"]*)"/.exec(header)?.[1] ?? '';
		expect(fallback).not.toMatch(/["\\\r\n;]/);
		const extended = /filename\*=UTF-8''(.*)$/.exec(header)?.[1] ?? '';
		expect(extended).toMatch(/^[A-Za-z0-9!#$&+\-.^_`|~%]*$/);
		expect(decodeURIComponent(extended)).not.toMatch(/[\r\n]/);
	});

	it('survives a lone surrogate and an empty name', () => {
		expect(() => contentDisposition('\ud800')).not.toThrow();
		expect(contentDisposition('')).toContain('filename="download"');
	});
});
