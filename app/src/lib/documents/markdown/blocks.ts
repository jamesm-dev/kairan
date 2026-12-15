import MarkdownIt from 'markdown-it';

/** What a top-level block is. A step is a top-level list item, with anything nested under it. */
export type BlockKind =
	'heading' | 'step' | 'paragraph' | 'code' | 'quote' | 'callout' | 'table' | 'rule';

export type Block = { kind: BlockKind; text: string };

// Only the block rules matter here, and with html off a raw HTML block is just a paragraph.
const parser = new MarkdownIt({ html: false, linkify: false });

const CALLOUT = /^\[!([A-Za-z0-9_-]+)\][+-]?/;

/**
 * Source text with every line ending as `\n`, the way every function here reads it, and NUL (which
 * Postgres text refuses) replaced by U+FFFD.
 */
export function normalizeNewlines(source: string): string {
	return source.replace(/\r\n?/g, '\n').replace(/\0/g, '\ufffd');
}

/**
 * Splits a document into its top-level blocks. `text` is the block's exact Markdown: its own lines,
 * its final line break and any blank lines after it; the first block also carries leading blank
 * lines. So joining the `text` of every block gives back the source (after `\r\n` becomes `\n`),
 * and a tight list stays tight because its items are cut apart without adding anything.
 *
 * A block starts at the first line markdown-it assigns it and ends where the next one starts.
 * A document of only blank lines is one paragraph block, so nothing is ever lost; an empty one has
 * no blocks.
 */
export function splitBlocks(source: string): Block[] {
	const text = normalizeNewlines(source);
	if (text === '') return [];
	const tokens = parser.parse(text, {});
	const starts: { line: number; kind: BlockKind }[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i]!;
		if (t.level === 0 && t.map) {
			let kind: BlockKind | null = null;
			switch (t.type) {
				case 'heading_open':
					kind = 'heading';
					break;
				case 'paragraph_open':
					kind = 'paragraph';
					break;
				case 'fence':
				case 'code_block':
					kind = 'code';
					break;
				case 'table_open':
					kind = 'table';
					break;
				case 'hr':
					kind = 'rule';
					break;
				case 'blockquote_open':
					kind = CALLOUT.test(tokens[i + 2]?.content ?? '') ? 'callout' : 'quote';
					break;
				case 'html_block':
					kind = 'paragraph';
					break;
			}
			if (kind) starts.push({ line: t.map[0], kind });
		} else if (t.level === 1 && t.type === 'list_item_open' && t.map) {
			starts.push({ line: t.map[0], kind: 'step' });
		}
	}
	if (starts.length === 0) return [{ kind: 'paragraph', text }];
	const lines = text.split(/(?<=\n)/);
	const out: Block[] = [];
	for (let i = 0; i < starts.length; i++) {
		const from = i === 0 ? 0 : starts[i]!.line;
		const to = i + 1 < starts.length ? starts[i + 1]!.line : lines.length;
		out.push({ kind: starts[i]!.kind, text: lines.slice(from, to).join('') });
	}
	return out;
}
