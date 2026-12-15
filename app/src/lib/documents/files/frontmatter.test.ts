import { describe, expect, it } from 'vitest';
import { departmentTag, frontmatter, tagSlug, yamlString } from './frontmatter.ts';

/** Reads back the one shape `frontmatter()` writes, with no YAML library: `key: <JSON>` lines. */
function parse(block: string): Record<string, unknown> {
	const lines = block.split('\n');
	expect(lines[0]).toBe('---');
	const end = lines.indexOf('---', 1);
	expect(end).toBeGreaterThan(0);
	expect(lines.slice(end + 1)).toEqual(['']);
	const out: Record<string, unknown> = {};
	for (const line of lines.slice(1, end)) {
		const match = /^([a-z]+): (.*)$/.exec(line);
		expect(match, line).not.toBeNull();
		out[match![1]!] = JSON.parse(match![2]!);
	}
	return out;
}

describe('frontmatter (tsk-2cc8cc)', () => {
	it('writes title, departments, tags, updated and a link back', () => {
		const block = frontmatter({
			title: 'Opening the shop',
			departments: ['Front of house', 'Kitchen'],
			updated: '2026-12-15T09:30:00.000Z',
			url: 'https://kairan.example/documents/abc'
		});
		expect(parse(block)).toEqual({
			title: 'Opening the shop',
			departments: ['Front of house', 'Kitchen'],
			tags: ['department/front-of-house', 'department/kitchen'],
			updated: '2026-12-15T09:30:00.000Z',
			kairan: 'https://kairan.example/documents/abc'
		});
	});

	it('writes an empty department list as an empty list', () => {
		const parsed = parse(frontmatter({ title: 'x', departments: [], updated: 'u', url: 'l' }));
		expect(parsed.departments).toEqual([]);
		expect(parsed.tags).toEqual([]);
	});

	it.each([
		'Plain',
		'Colon: here',
		'He said "hi"',
		'back\\slash',
		'# not a comment',
		'- not a list',
		'line\nbreak\r\nand more',
		'tab\there',
		'sep\u2028\u2029next\u0085end',
		'null',
		'123',
		'true',
		'\u00e9\u{1F600}',
		'---',
		'del\u007f c1\u0080 \uffff\ufffe'
	])('keeps %j exact and on one line', (title) => {
		const block = frontmatter({ title, departments: [title], updated: 'u', url: 'l' });
		expect(block.split('\n')).toHaveLength(8);
		expect(block).not.toMatch(/[\u2028\u2029\u007f-\u009f\ufffe\uffff\r]/);
		const parsed = parse(block);
		expect(parsed.title).toBe(title);
		expect(parsed.departments).toEqual([title]);
	});

	it('survives a lone surrogate', () => {
		expect(JSON.parse(yamlString('a\ud800b'))).toBe('a\ufffdb');
	});
});

describe('department tags', () => {
	it.each([
		['Front of house', 'department/front-of-house'],
		['  Kitchen  ', 'department/kitchen'],
		['R&D / Labs', 'department/r-d-labs'],
		['Caf\u00e9', 'department/caf\u00e9'],
		['2024', 'department/d-2024'],
		['???', 'department/unnamed'],
		['A  --  B', 'department/a-b'],
		['\u0939\u093f\u0928\u094d\u0926\u0940', 'department/\u0939\u093f\u0928\u094d\u0926\u0940']
	])('turns %j into %j', (name, tag) => {
		expect(departmentTag(name)).toBe(tag);
	});

	it('never holds a space or a character Obsidian rejects', () => {
		for (const name of ['a b', 'tab\tb', '#hash', 'a/b', '\u{1F600} party', 'x'.repeat(50)]) {
			expect(tagSlug(name)).toMatch(/^[\p{L}\p{N}_-]+$/u);
		}
	});
});
