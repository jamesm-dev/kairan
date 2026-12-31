import MarkdownIt from 'markdown-it';
import type { Token } from 'markdown-it';
import { parseWikiAt } from './links.ts';

/**
 * HTML made by {@link render}. The brand means a plain string cannot be passed where this is
 * expected, so HTML that did not come from render() fails the type check.
 */
export type SafeHtml = string & { readonly __safeHtml: unique symbol };

/** What a `[[link]]` resolves to: where it goes and the document's current title. */
export type ResolvedLink = { href: string; title: string };
/**
 * Makes each top-level block (a heading, a paragraph, a step...) selectable: a link beside it that, without
 * script, opens the record of why it says what it says. `sections`: the document's steps and blocks in
 * order, so a block is named by its section's id; `href` is the link's address for one id (written as the
 * caller trusts it: it is escaped, not checked); `selected`: the one shown now.
 */
export type SelectableLines = {
	sections: { id: string; text: string }[];
	href: (id: string) => string;
	selected?: string | null;
};
export type RenderOptions = {
	resolveLink?: (title: string) => ResolvedLink | null;
	/** Off unless given, so the preview, the example and the downloads never carry the links. */
	lines?: SelectableLines;
};

/** Obsidian's callout types; anything else shows as a note. */
export const CALLOUT_TYPES = [
	'note',
	'abstract',
	'summary',
	'tldr',
	'info',
	'todo',
	'tip',
	'hint',
	'important',
	'success',
	'check',
	'done',
	'question',
	'help',
	'faq',
	'warning',
	'caution',
	'attention',
	'failure',
	'fail',
	'missing',
	'danger',
	'error',
	'bug',
	'example',
	'quote',
	'cite'
] as const;

/**
 * Only web, email and internal addresses work. Internal means one path starting with a single `/`
 * (`//host` and `/\host` are other sites). Whatever else (`javascript:`, `data:`, `vbscript:`, a
 * scheme spelled with tabs, entities or odd case, or no scheme at all) is refused.
 */
export function isSafeUrl(url: string): boolean {
	const u = url.trim();
	if ([...u].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return false;
	if (/^https?:\/\/[^\s/]/i.test(u) || /^mailto:[^\s]/i.test(u)) return true;
	return u.startsWith('/') && !u.startsWith('//') && !u.startsWith('/\\');
}

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
md.validateLink = isSafeUrl;

const esc = md.utils.escapeHtml;
const calloutType = (raw: string) =>
	(CALLOUT_TYPES as readonly string[]).includes(raw.toLowerCase()) ? raw.toLowerCase() : 'note';

// [[Title]] and [[Title|text]]
md.inline.ruler.before('link', 'wikilink', (state, silent) => {
	const w = parseWikiAt(state.src, state.pos);
	if (!w || w.end > state.posMax) return false;
	if (!silent) {
		const token = state.push('wikilink', '', 0);
		token.meta = { title: w.title, alias: w.alias };
	}
	state.pos = w.end;
	return true;
});

md.renderer.rules['wikilink'] = (tokens, idx, _options, env?: unknown) => {
	const { title, alias } = tokens[idx]!.meta as { title: string; alias?: string };
	const found = (env as RenderOptions | undefined)?.resolveLink?.(title) ?? null;
	if (!found || !isSafeUrl(found.href)) return esc(alias ?? title);
	return `<a class="wikilink" href="${esc(found.href)}">${esc(alias ?? found.title)}</a>`;
};

// Images become links: no image is ever loaded.
md.renderer.rules.image = (tokens, idx) => {
	const token = tokens[idx]!;
	const href = String(token.attrGet('src') ?? '');
	const label = token.content.trim() || href || 'image';
	if (!href || !isSafeUrl(href)) return esc(label);
	return `<a class="image-link" href="${esc(href)}" rel="nofollow noopener noreferrer">${esc(label)}</a>`;
};

// Links to other sites open safely.
md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
	const token = tokens[idx]!;
	if (/^https?:/i.test(String(token.attrGet('href') ?? ''))) {
		token.attrSet('rel', 'nofollow noopener noreferrer');
	}
	return self.renderToken(tokens, idx, options);
};

// A link whose address is refused (markdown-it blanks it, as in `[x]()`) keeps its text, not its tag.
md.core.ruler.after('inline', 'unwrap-unsafe-links', (state) => {
	for (const token of state.tokens) {
		if (token.type !== 'inline' || !token.children) continue;
		const open: number[] = [];
		const drop = new Set<number>();
		token.children.forEach((child, i) => {
			if (child.type === 'link_open') open.push(i);
			else if (child.type === 'link_close') {
				const at = open.pop();
				if (at !== undefined && !isSafeUrl(String(token.children![at]!.attrGet('href') ?? ''))) {
					drop.add(at).add(i);
				}
			}
		});
		if (drop.size > 0) token.children = token.children.filter((_, i) => !drop.has(i));
	}
});

// Tables sit in a wrapper that scrolls sideways, so a wide one never widens the page.
md.renderer.rules.table_open = (tokens, idx, options, _env, self) =>
	`<div class="table-wrap">\n${self.renderToken(tokens, idx, options)}`;
md.renderer.rules.table_close = (tokens, idx, options, _env, self) =>
	`${self.renderToken(tokens, idx, options)}</div>\n`;

// Table alignment: markdown-it writes style="text-align:…", which is never allowed; use a class.
for (const name of ['th_open', 'td_open']) {
	md.renderer.rules[name] = (tokens, idx, options, _env, self) => {
		const token = tokens[idx]!;
		const style = String(token.attrGet('style') ?? '');
		token.attrs = (token.attrs ?? []).filter(([k]) => k !== 'style');
		const align = /text-align:\s*(left|right|center)/.exec(style)?.[1];
		if (align) token.attrSet('class', `align-${align}`);
		return self.renderToken(tokens, idx, options);
	};
}

// > [!note] Title  →  <aside class="callout callout-note">
md.core.ruler.after('block', 'callouts', (state) => {
	const tokens = state.tokens;
	for (let i = 0; i < tokens.length; i++) {
		const open = tokens[i]!;
		if (open.type !== 'blockquote_open') continue;
		const inline = tokens[i + 2];
		if (tokens[i + 1]?.type !== 'paragraph_open' || inline?.type !== 'inline') continue;
		const m = /^\[!([A-Za-z0-9_-]+)\][+-]?[ \t]*([^\n]*)(?:\n([\s\S]*))?$/.exec(inline.content);
		if (!m) continue;
		const type = calloutType(m[1]!);
		const title = m[2]!.trim() || type.charAt(0).toUpperCase() + type.slice(1);
		const body = m[3] ?? '';
		open.tag = 'aside';
		open.attrSet('class', `callout callout-${type}`);
		for (let j = i + 1; j < tokens.length; j++) {
			if (tokens[j]!.type === 'blockquote_close' && tokens[j]!.level === open.level) {
				tokens[j]!.tag = 'aside';
				break;
			}
		}
		tokens[i + 1]!.attrSet('class', 'callout-title');
		inline.content = title;
		if (body.trim() !== '') {
			const Tok = state.Token as new (type: string, tag: string, nesting: 1 | 0 | -1) => Token;
			const p = new Tok('paragraph_open', 'p', 1);
			const text = new Tok('inline', '', 0);
			const end = new Tok('paragraph_close', 'p', -1);
			p.level = end.level = tokens[i + 1]!.level;
			text.level = inline.level;
			text.content = body;
			text.children = [];
			p.block = end.block = text.block = true;
			p.map = text.map = inline.map;
			tokens.splice(i + 4, 0, p, text, end);
		}
	}
});

// - [ ] and - [x]  →  disabled checkboxes
md.core.ruler.after('inline', 'task-items', (state) => {
	const tokens = state.tokens;
	for (let i = 0; i + 2 < tokens.length; i++) {
		if (tokens[i]!.type !== 'list_item_open') continue;
		const inline = tokens[i + 2];
		if (tokens[i + 1]!.type !== 'paragraph_open' || inline?.type !== 'inline') continue;
		const first = inline.children?.[0];
		const m = first?.type === 'text' ? /^\[([ xX])\](?:\s+|$)/.exec(first.content) : null;
		if (!first || !m) continue;
		first.content = first.content.slice(m[0].length);
		const box = new state.Token('html_inline', '', 0);
		box.content = `<input class="task-checkbox" type="checkbox" disabled${m[1] === ' ' ? '' : ' checked'}> `;
		inline.children!.unshift(box);
		tokens[i]!.attrJoin('class', 'task-item');
	}
});

// Each item of a numbered list carries its number (`<li value="3">`), so the page can draw it in a
// square: `1. 1. 1.` and a list that starts at 4 show the numbers a reader expects.
md.core.ruler.push('step-numbers', (state) => {
	const next: (number | null)[] = [];
	for (const token of state.tokens) {
		if (token.type === 'ordered_list_open') {
			const start = Number(token.attrGet('start') ?? 1);
			next.push(Number.isSafeInteger(start) ? start : 1);
		} else if (token.type === 'bullet_list_open') next.push(null);
		else if (token.type === 'ordered_list_close' || token.type === 'bullet_list_close') next.pop();
		else if (token.type === 'list_item_open') {
			const n = next.at(-1);
			if (n === null || n === undefined) continue;
			token.attrSet('value', String(n));
			next[next.length - 1] = n + 1;
		}
	}
});

const linesOf = (text: string) => (text === '' ? 0 : text.split(/(?<=\n)/).length);

/** What a block says, for the name of its link: the words of its first line, cut by whole characters. */
function wordsOf(inline: Token | undefined, fallback: string): string {
	let said = '';
	for (const c of inline?.children ?? []) {
		if (c.type === 'text' || c.type === 'code_inline') said += c.content;
		else if (c.type === 'softbreak' || c.type === 'hardbreak') said += ' ';
		else if (c.type === 'wikilink') {
			const { title, alias } = c.meta as { title: string; alias?: string };
			said += alias ?? title;
		}
	}
	const chars = Array.from(said.replace(/\s+/g, ' ').trim());
	if (chars.length === 0) return fallback;
	return chars.length > 40 ? `${chars.slice(0, 40).join('')}...` : chars.join('');
}

// Only when asked for (`lines`): every top-level block, and every step of a top-level list, gets a link to
// its record, drawn by markdown.css. A heading, a quote, a table or a code block gets the link after it,
// so its own name stays its words. The block carries `data-line` where HTML allows, so a tap on it works.
const SELF_CLOSING = new Set(['fence', 'code_block', 'hr', 'html_block']);
const BLOCKS = new Set([
	...SELF_CLOSING,
	'heading_open',
	'paragraph_open',
	'list_item_open',
	'blockquote_open',
	'table_open'
]);
const NAMES: Record<string, string> = {
	fence: 'the code',
	code_block: 'the code',
	hr: 'the line',
	html_block: 'the text',
	table_open: 'the table',
	blockquote_open: 'the quote',
	heading_open: 'the heading',
	list_item_open: 'the step'
};
md.core.ruler.push('selectable-lines', (state) => {
	const lines = (state.env as RenderOptions).lines;
	if (!lines || lines.sections.length === 0) return;
	// Where each section starts, counted in lines, so a block's first line says which section it is.
	const starts: number[] = [];
	let at = 0;
	for (const s of lines.sections) {
		starts.push(at);
		at += linesOf(s.text);
	}
	const sectionAt = (line: number) => {
		let found = 0;
		while (found + 1 < starts.length && starts[found + 1]! <= line) found++;
		return lines.sections[found]!;
	};
	const linked = new Set<string>();
	const out: Token[] = [];
	const tokens = state.tokens;
	const Tok = state.Token as new (type: string, tag: string, nesting: 1 | 0 | -1) => Token;
	const linkFor = (id: string, label: string) =>
		`<a class="line-why" data-line="${esc(id)}" href="${esc(lines.href(id))}"${
			lines.selected === id ? ' aria-current="true"' : ''
		} aria-label="${esc(`Why it says this: ${label}`)}">Why?</a>`;
	const rowFor = (id: string, label: string, anchor: boolean) => {
		const row = new Tok('html_block', '', 0);
		row.content = `<p class="line-why-row"${anchor ? ` id="line-${esc(id)}"` : ''}>${linkFor(id, label)}</p>\n`;
		row.block = true;
		return row;
	};
	const closeIndex = (from: number) => {
		const open = tokens[from]!;
		const close = open.type.replace('_open', '_close');
		let j = from + 1;
		while (j < tokens.length && !(tokens[j]!.type === close && tokens[j]!.level === open.level))
			j++;
		return j;
	};
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i]!;
		out.push(token);
		const top = token.level === 0 || (token.level === 1 && token.type === 'list_item_open');
		if (!top || !token.map || !BLOCKS.has(token.type)) continue;
		const owner = sectionAt(token.map[0]);
		if (linked.has(owner.id)) continue;
		linked.add(owner.id);
		const first = tokens[i + 1];
		const inline =
			first?.type === 'inline'
				? first
				: first?.type === 'paragraph_open' && tokens[i + 2]?.type === 'inline'
					? tokens[i + 2]
					: undefined;
		const label = wordsOf(
			token.type === 'blockquote_open'
				? tokens.slice(i + 1, closeIndex(i)).find((t) => t.type === 'inline')
				: inline,
			NAMES[token.type] ?? 'the line'
		);
		// Words that end in a link of their own: a paragraph, or a step whose first thing is words. The
		// words keep an element of their own, so the line is still just its words beside its link.
		if (inline?.children && token.type !== 'heading_open' && token.type !== 'blockquote_open') {
			token.attrSet('data-line', owner.id);
			token.attrSet('id', `line-${owner.id}`);
			const html = (content: string) => {
				const t = new Tok('html_inline', '', 0);
				t.content = content;
				return t;
			};
			inline.children.unshift(html('<span class="line-words">'));
			inline.children.push(html('</span>'), html(linkFor(owner.id, label)));
			continue;
		}
		if (token.type === 'list_item_open') {
			// A step that starts with a code block, a table...: the link ends the step.
			const end = closeIndex(i);
			token.attrSet('data-line', owner.id);
			token.attrSet('id', `line-${owner.id}`);
			for (let j = i + 1; j < end; j++) out.push(tokens[j]!);
			out.push(rowFor(owner.id, label, false));
			i = end - 1;
			continue;
		}
		// Anything else: the link comes right after the block, as a line of its own.
		const carries =
			token.type !== 'fence' && token.type !== 'code_block' && !SELF_CLOSING.has(token.type);
		if (carries) {
			token.attrSet('data-line', owner.id);
			token.attrSet('id', `line-${owner.id}`);
		}
		const end = SELF_CLOSING.has(token.type) ? i : closeIndex(i);
		for (; i < end;) out.push(tokens[++i]!);
		out.push(rowFor(owner.id, label, !carries));
	}
	state.tokens = out;
});

/**
 * Markdown to safe HTML. Raw HTML in the source is shown as text. Output never has a `style`
 * attribute, an image, a script, or a link that is not web, email or internal. Pass `resolveLink`
 * to turn `[[Title]]` into a link; without a result it is plain text.
 */
export function render(source: string, options: RenderOptions = {}): SafeHtml {
	return md.render(source, { ...options }) as SafeHtml;
}

/**
 * The tokens render() draws from, after the same rules (callouts, task items, step numbers) have run.
 * For the downloads that are not HTML: they walk these instead of the page's HTML, so one parser feeds
 * every format. Changes nothing about what render() outputs.
 */
export function parseMarkdown(source: string): Token[] {
	return md.parse(source, {});
}
