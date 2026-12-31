import { describe, expect, it } from 'vitest';
import { splitBlocks } from './blocks.ts';
import { fromSections } from './convert.ts';

const cases: Record<string, { md: string; kinds: string[] }> = {
	'tight list': { md: '- a\n- b\n- c\n', kinds: ['step', 'step', 'step'] },
	'loose list': { md: '- a\n\n- b\n\n- c\n', kinds: ['step', 'step', 'step'] },
	'nested items stay in their item': {
		md: '1. a\n   - x\n   - y\n2. b\n   1. z\n',
		kinds: ['step', 'step']
	},
	'ordered and bullet': {
		md: '1. one\n2. two\n\n- x\n- y\n',
		kinds: ['step', 'step', 'step', 'step']
	},
	'fence with blank lines and [[': {
		md: '```\na\n\n[[Not a link]]\n\nb\n```\n\nafter\n',
		kinds: ['code', 'paragraph']
	},
	table: { md: '| a | b |\n|---|---|\n| 1 | 2 |\n\ntext\n', kinds: ['table', 'paragraph'] },
	callout: { md: '> [!note] Careful\n> body\n\nafter\n', kinds: ['callout', 'paragraph'] },
	quote: { md: '> said\n> more\n\nafter\n', kinds: ['quote', 'paragraph'] },
	rule: { md: 'a\n\n---\n\nb\n', kinds: ['paragraph', 'rule', 'paragraph'] },
	'missing final newline': { md: '# T\n\ntext', kinds: ['heading', 'paragraph'] },
	'leading blank lines': { md: '\n\n# T\n\ntext\n', kinds: ['heading', 'paragraph'] },
	'heading then list, no blank': { md: '# T\n- a\n- b\n', kinds: ['heading', 'step', 'step'] },
	'only blank lines': { md: '\n\n', kinds: ['paragraph'] },
	'indented code': { md: 'text\n\n    code\n\nmore\n', kinds: ['paragraph', 'code', 'paragraph'] }
};

describe('splitBlocks (tsk-2cdc25)', () => {
	for (const [name, { md, kinds }] of Object.entries(cases)) {
		it(`${name}: kinds, and joining gives the source`, () => {
			const blocks = splitBlocks(md);
			expect(blocks.map((b) => b.kind)).toEqual(kinds);
			expect(blocks.map((b) => b.text).join('')).toBe(md);
		});
	}

	it('an empty document has no blocks', () => {
		expect(splitBlocks('')).toEqual([]);
	});

	it('reads \\r\\n as \\n', () => {
		const blocks = splitBlocks('# T\r\n\r\n- a\r\n- b\r\n');
		expect(blocks.map((b) => b.text).join('')).toBe('# T\n\n- a\n- b\n');
		expect(blocks).toHaveLength(3);
	});

	it('gives each block its own lines and the blank lines after it', () => {
		expect(splitBlocks('\n# T\n\n\n- a\n- b\n\ntext')).toEqual([
			{ kind: 'heading', text: '\n# T\n\n\n' },
			{ kind: 'step', text: '- a\n' },
			{ kind: 'step', text: '- b\n\n' },
			{ kind: 'paragraph', text: 'text' }
		]);
	});

	it('keeps a nested item with its top-level item', () => {
		const blocks = splitBlocks('1. a\n   - x\n2. b\n');
		expect(blocks[0]!.text).toBe('1. a\n   - x\n');
	});

	it('splits the converted example (C2)', () => {
		const md = fromSections([
			{ kind: 'heading', text: 'Before' },
			{ kind: 'step', text: 'One' },
			{ kind: 'step', text: 'Two' },
			{ kind: 'heading', text: 'Day' },
			{ kind: 'step', text: 'Three' }
		]);
		const blocks = splitBlocks(md);
		expect(blocks.map((b) => b.kind)).toEqual(['heading', 'step', 'step', 'heading', 'step']);
		expect(blocks.map((b) => b.text).join('')).toBe(md);
		expect(blocks[4]!.text).toBe('3. Three\n');
	});

	it('replaces NUL, which Postgres text refuses, and still round-trips', () => {
		const blocks = splitBlocks('# a\u0000b\n\ntext\n');
		expect(blocks.map((x) => x.text).join('')).toBe('# a\ufffdb\n\ntext\n');
	});
});
