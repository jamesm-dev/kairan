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
export type RenderOptions = { resolveLink?: (title: string) => ResolvedLink | null };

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

/**
 * Markdown to safe HTML. Raw HTML in the source is shown as text. Output never has a `style`
 * attribute, an image, a script, or a link that is not web, email or internal. Pass `resolveLink`
 * to turn `[[Title]]` into a link; without a result it is plain text.
 */
export function render(source: string, options: RenderOptions = {}): SafeHtml {
	return md.render(source, { resolveLink: options.resolveLink }) as SafeHtml;
}

/**
 * The tokens render() draws from, after the same rules (callouts, task items, step numbers) have run.
 * For the downloads that are not HTML: they walk these instead of the page's HTML, so one parser feeds
 * every format. Changes nothing about what render() outputs.
 */
export function parseMarkdown(source: string): Token[] {
	return md.parse(source, {});
}
