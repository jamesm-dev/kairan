import { describe, expect, it } from 'vitest';
import { samePath } from './same-path.ts';

const ORIGIN = 'https://kairan.example';

describe('a path to send someone back to', () => {
	it('keeps a path on this site, with its query', () => {
		expect(samePath('/dashboard', ORIGIN)).toBe('/dashboard');
		expect(samePath('/documents?x=1', ORIGIN)).toBe('/documents?x=1');
		expect(samePath('/documents/abc#top', ORIGIN)).toBe('/documents/abc#top');
	});

	it('encodes what a Location header cannot carry raw', () => {
		expect(samePath('/中', ORIGIN)).toBe('/%E4%B8%AD');
		expect(samePath('/documents?q=é', ORIGIN)).toBe('/documents?q=%C3%A9');
		expect(samePath('/a/../b', ORIGIN)).toBe('/b');
	});

	it('refuses anything a browser could take to another site', () => {
		for (const back of [
			'//evil.example',
			'/\\evil.example',
			'https://evil.example',
			'http://kairan.example.evil.example/',
			'/\tevil',
			'/\t/evil.example',
			'/\n/evil.example',
			'\\\\evil.example',
			// Dot segments that collapse into "//evil.example" once parsed.
			'/.//evil.example',
			'/..//evil.example',
			'/a/..//evil.example',
			'/%2e//evil.example',
			'/%2e%2e//evil.example',
			'/././/evil.example',
			'/.//evil.example/path?x=1',
			'javascript:alert(1)',
			'dashboard',
			'',
			null,
			undefined,
			42
		]) {
			expect(samePath(back, ORIGIN), String(back)).toBeNull();
		}
	});
});
