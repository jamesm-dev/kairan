import type { Token } from 'markdown-it';
import { isSafeUrl, parseMarkdown, type ResolvedLink } from './render.ts';

/**
 * A document's Markdown as a plain tree, for the downloads that are not HTML (PDF and Word). It is
 * made from the same tokens render() draws from, so the page, the HTML file, the PDF and the Word
 * file cannot disagree about what a document says. Pure: no database, no clock, no library.
 */

/** A run of text with its marks. A line break inside a paragraph is `{ text: '\n' }`. */
export type Run = {
	text: string;
	bold?: boolean;
	italic?: boolean;
	strike?: boolean;
	code?: boolean;
	/** A web, email or absolute Kairan address: never anything else. */
	href?: string;
};

export type Align = 'left' | 'center' | 'right';
export type Cell = { runs: Run[]; align?: Align };

export type Node =
	| { type: 'heading'; level: number; runs: Run[] }
	| { type: 'paragraph'; runs: Run[] }
	| { type: 'list'; ordered: boolean; start: number; items: ListItem[] }
	| { type: 'quote'; children: Node[] }
	| { type: 'callout'; kind: string; title: Run[]; children: Node[] }
	| { type: 'code'; text: string; language: string }
	| { type: 'table'; header: Cell[]; rows: Cell[][] }
	| { type: 'rule' };

/** `checked` is set only for a task item (`- [ ]` and `- [x]`). */
export type ListItem = { checked?: boolean; children: Node[] };

export type OutlineOptions = {
	/** Where `[[Title]]` goes, and the document's current title; null shows plain text. */
	resolveLink?: (title: string) => ResolvedLink | null;
	/** The site's address, such as `https://kairan.example`: internal `/paths` become absolute. */
	origin?: string;
};

// Characters XML 1.0 (and so Word) cannot hold, and lone surrogates.
const XML_UNSAFE =
	// eslint-disable-next-line no-control-regex
	/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** Text with what XML cannot hold made a replacement character: a Word file would not open otherwise. */
export const clean = (text: string) => text.replace(XML_UNSAFE, '\ufffd');

export function toOutline(source: string, options: OutlineOptions = {}): Node[] {
	const tokens = parseMarkdown(source);
	const origin = (options.origin ?? '').replace(/\/+$/, '');

	const address = (href: string): string | undefined => {
		if (!isSafeUrl(href)) return undefined;
		const u = href.trim();
		return u.startsWith('/') ? origin + u : u;
	};

	function inline(token: Token | undefined): Run[] {
		const runs: Run[] = [];
		const marks = { bold: 0, italic: 0, strike: 0 };
		const links: (string | undefined)[] = [];
		const push = (text: string, extra: Partial<Run> = {}) => {
			if (text === '') return;
			const run: Run = { text: clean(text), ...extra };
			if (marks.bold > 0) run.bold = true;
			if (marks.italic > 0) run.italic = true;
			if (marks.strike > 0) run.strike = true;
			const href = links.at(-1);
			if (href) run.href = href;
			const last = runs.at(-1);
			const same =
				last &&
				last.text !== '\n' &&
				text !== '\n' &&
				last.bold === run.bold &&
				last.italic === run.italic &&
				last.strike === run.strike &&
				last.code === run.code &&
				last.href === run.href;
			if (same) last.text += run.text;
			else runs.push(run);
		};
		for (const child of token?.children ?? []) {
			switch (child.type) {
				case 'text':
					push(child.content);
					break;
				case 'softbreak':
					push(' ');
					break;
				case 'hardbreak':
					push('\n');
					break;
				case 'code_inline':
					push(child.content, { code: true });
					break;
				case 'strong_open':
					marks.bold++;
					break;
				case 'strong_close':
					marks.bold--;
					break;
				case 'em_open':
					marks.italic++;
					break;
				case 'em_close':
					marks.italic--;
					break;
				case 's_open':
					marks.strike++;
					break;
				case 's_close':
					marks.strike--;
					break;
				case 'link_open':
					links.push(address(String(child.attrGet('href') ?? '')));
					break;
				case 'link_close':
					links.pop();
					break;
				case 'image': {
					// Images are shown as links; none is ever loaded.
					const src = String(child.attrGet('src') ?? '');
					const href = address(src);
					const label = child.content.trim() || src || 'image';
					links.push(href);
					push(label);
					links.pop();
					break;
				}
				case 'wikilink': {
					const { title, alias } = child.meta as { title: string; alias?: string };
					const found = options.resolveLink?.(title) ?? null;
					const href = found ? address(found.href) : undefined;
					links.push(href);
					push(alias ?? (found && href ? found.title : title));
					links.pop();
					break;
				}
				// The task checkbox is read by the list item; nothing else makes inline HTML.
				default:
					break;
			}
		}
		return runs;
	}

	/** The index of the token that closes the one at `from`, which must open something. */
	function closing(from: number): number {
		let depth = 0;
		for (let i = from; i < tokens.length; i++) {
			depth += tokens[i]!.nesting;
			if (depth === 0) return i;
		}
		return tokens.length - 1;
	}

	function blocks(from: number, to: number): Node[] {
		const out: Node[] = [];
		let i = from;
		while (i < to) {
			const t = tokens[i]!;
			const end = t.nesting === 1 ? closing(i) : i;
			switch (t.type) {
				case 'heading_open':
					out.push({
						type: 'heading',
						level: Math.min(6, Math.max(1, Number(t.tag.slice(1)) || 1)),
						runs: inline(tokens[i + 1])
					});
					break;
				case 'paragraph_open':
					out.push({ type: 'paragraph', runs: inline(tokens[i + 1]) });
					break;
				case 'bullet_list_open':
				case 'ordered_list_open': {
					const items: ListItem[] = [];
					for (let j = i + 1; j < end;) {
						const itemEnd = closing(j);
						const item: ListItem = { children: blocks(j + 1, itemEnd) };
						if (/\btask-item\b/.test(String(tokens[j]!.attrGet('class') ?? ''))) {
							const box = tokens[j + 2]?.children?.[0];
							item.checked = !!box && box.type === 'html_inline' && /\schecked\b/.test(box.content);
						}
						items.push(item);
						j = itemEnd + 1;
					}
					const start = Number(t.attrGet('start') ?? 1);
					out.push({
						type: 'list',
						ordered: t.type === 'ordered_list_open',
						start: Number.isSafeInteger(start) ? start : 1,
						items
					});
					break;
				}
				case 'blockquote_open': {
					const kind = /\bcallout-([a-z0-9_-]+)/.exec(String(t.attrGet('class') ?? ''))?.[1];
					const body = blocks(i + 1, end);
					const first = body[0];
					if (kind && first?.type === 'paragraph') {
						out.push({ type: 'callout', kind, title: first.runs, children: body.slice(1) });
					} else out.push({ type: 'quote', children: body });
					break;
				}
				case 'fence':
				case 'code_block':
					out.push({
						type: 'code',
						text: clean(t.content.replace(/\n$/, '')),
						language: clean(t.info.trim().split(/\s+/)[0] ?? '')
					});
					break;
				case 'hr':
					out.push({ type: 'rule' });
					break;
				case 'table_open': {
					const header: Cell[] = [];
					const rows: Cell[][] = [];
					let row: Cell[] = [];
					let inHead = false;
					for (let j = i + 1; j < end; j++) {
						const c = tokens[j]!;
						if (c.type === 'thead_open') inHead = true;
						else if (c.type === 'thead_close') inHead = false;
						else if (c.type === 'tr_open') row = [];
						else if (c.type === 'th_open' || c.type === 'td_open') {
							// The tokens carry markdown-it's `style`; render() turns it into a class only as it draws.
							const align = /text-align:\s*(left|right|center)/.exec(
								String(c.attrGet('style') ?? '')
							)?.[1];
							row.push({
								runs: inline(tokens[j + 1]),
								...(align ? { align: align as Align } : {})
							});
						} else if (c.type === 'tr_close') {
							if (inHead) header.push(...row);
							else rows.push(row);
						}
					}
					out.push({ type: 'table', header, rows });
					break;
				}
				default:
					break;
			}
			i = end + 1;
		}
		return out;
	}

	return blocks(0, tokens.length);
}

/** The words of a run list, marks dropped. */
export function plainText(runs: Run[]): string {
	return runs.map((r) => r.text).join('');
}
