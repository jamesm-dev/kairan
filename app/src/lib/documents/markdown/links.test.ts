import { describe, expect, it } from 'vitest';
import { extractLinks, linkFinder, rewriteLinks } from './links.ts';
import { render } from './render.ts';

describe('extractLinks', () => {
	it('finds titles and aliases in order', () => {
		expect(extractLinks('See [[Opening]] and [[Closing|the end]].\n\n- [[ Third ]]')).toEqual([
			{ title: 'Opening' },
			{ title: 'Closing', alias: 'the end' },
			{ title: 'Third' }
		]);
	});

	it('ignores code spans, fences, code blocks and escapes', () => {
		const md = [
			'`[[a]]` and ``x [[b]] y`` and [[real]]',
			'',
			'```',
			'[[c]]',
			'',
			'[[d]]',
			'```',
			'',
			'    [[e]]',
			'',
			'\\[[f]]',
			'',
			'~~~md',
			'[[g]]',
			'~~~'
		].join('\n');
		expect(extractLinks(md)).toEqual([{ title: 'real' }]);
	});

	it('ignores malformed links', () => {
		expect(extractLinks('[[]] [[a\nb]] [single] [[x[y]]')).toEqual([]);
	});
});

describe('rewriteLinks', () => {
	const md = 'A [[Old]] and [[Old|shown]] and [[Gone]] and [[Gone|kept]] and [[Other]] `[[Old]]`\n';

	it('renames, keeps aliases, flattens null, leaves others alone', () => {
		const out = rewriteLinks(
			md,
			new Map<string, string | null>([
				['Old', 'New'],
				['Gone', null]
			])
		);
		expect(out).toBe('A [[New]] and [[New|shown]] and Gone and kept and [[Other]] `[[Old]]`\n');
	});

	it('matches titles ignoring case and takes a plain object', () => {
		expect(rewriteLinks('[[old]]', { OLD: 'New' })).toBe('[[New]]');
	});

	it('changes nothing without a map entry, and keeps \\r\\n', () => {
		expect(rewriteLinks('[[a]]\r\n\r\n[[b]]\r\n', { b: 'c' })).toBe('[[a]]\r\n\r\n[[c]]\r\n');
	});
});

describe('TSK-E13324 linkFinder', () => {
	const rota = { id: 'a', title: 'Opening rota', was: ['Rota', 'Old rota'] };
	const keys = { id: 'b', title: 'Keys' };

	it('finds a document by its title now and by one it used to have, ignoring case and spaces around it', () => {
		const find = linkFinder([rota, keys]);
		expect(find(' opening ROTA ')).toBe(rota);
		expect(find('rota')).toBe(rota);
		expect(find('old rota')).toBe(rota);
		expect(find('KEYS')).toBe(keys);
		expect(find('Till')).toBeUndefined();
	});

	it('gives a name to the document called that now before one that used to be', () => {
		const now = { id: 'c', title: 'Rota' };
		expect(linkFinder([now, rota])('Rota')).toBe(now);
		expect(linkFinder([rota, now])('Rota')).toBe(now);
	});
});

describe('links agree with render (code spans per inline run)', () => {
	it('a backtick in one list item does not reach the next', () => {
		const md = '- Use `x\n- Run `[[Old]]` then [[Old]]\n';
		expect(extractLinks(md)).toEqual([{ title: 'Old' }]);
		expect(rewriteLinks(md, { Old: 'New' })).toBe('- Use `x\n- Run `[[Old]]` then [[New]]\n');
	});

	it('finds a real link that follows a lone backtick in another item', () => {
		const md = '- `a\n- [[Old]]\n- b`\n';
		expect(extractLinks(md)).toEqual([{ title: 'Old' }]);
		expect(render(md, { resolveLink: (t) => ({ href: '/d', title: t }) })).toContain('wikilink');
	});

	it('reads an Obsidian table alias with \\| and writes it back', () => {
		const md = '| a | b |\n|---|---|\n| [[a\\|shown]] | x |\n';
		expect(extractLinks(md)).toEqual([{ title: 'a', alias: 'shown' }]);
		expect(rewriteLinks(md, { a: 'b' })).toBe('| a | b |\n|---|---|\n| [[b\\|shown]] | x |\n');
		expect(rewriteLinks(md, { a: null })).toBe('| a | b |\n|---|---|\n| shown | x |\n');
		expect(render(md, { resolveLink: (t) => ({ href: '/d', title: t }) })).toContain('>shown</a>');
	});
});
