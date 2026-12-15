import TurndownService from 'turndown';
import { strikethrough } from 'turndown-plugin-gfm';
import { refuse, TOO_COMPLEX, TOO_LONG } from './problems.ts';

/**
 * HTML, from a web page or from a Word file, to Markdown (ADR-0017). Runs in the person's browser.
 * Every step is linear in the size of the HTML times its depth, and the depth is capped, so a
 * booby-trapped file costs seconds at worst, and only in the tab of the person who chose it.
 */

/** What a conversion left out, for the notes the person reads. */
export type Dropped = { pictures: boolean; links: boolean };

/** HTML nested deeper than this is refused: each level is converted again inside the next. */
const MAX_DEPTH = 64;
/** A table wider than this is not one a document holds. */
const MAX_COLUMNS = 100;
/** No piece of the conversion may grow past this, nor all of them together past MAX_WORK. */
const MAX_PIECE = 1_000_000;
const MAX_WORK = 30_000_000;
/** Titles are short: only this much after a title's tag is ever read. */
const TITLE_WINDOW = 4096;

// Private-use characters mark table cells and rows while a table is converted. They are taken out of
// the HTML first, so no file can bring its own.
const CELL = '\uE000';
const CELL_END = '\uE001';
const ROW = '\uE002';
const ROW_END = '\uE003';
const MARKS = /[\uE000-\uE003]/g;

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function safeHref(href: string): string | null {
	try {
		const url = new URL(href.trim());
		if (!SAFE_PROTOCOLS.has(url.protocol)) return null;
		return url.href.replace(/[()<>\s]/g, (c) => encodeURIComponent(c));
	} catch {
		return null;
	}
}

/** Newlines off both ends, without a pattern that slows down on long runs of them. */
function trimNewlines(text: string): string {
	let start = 0;
	let end = text.length;
	while (start < end && text[start] === '\n') start++;
	while (end > start && text[end - 1] === '\n') end--;
	return text.slice(start, end);
}

/** Markdown on one line, as a table cell needs: each line trimmed, blank ones dropped. */
function oneLine(text: string): string {
	return text
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '')
		.join(' ');
}

function between(text: string, open: string, close: string): string[] {
	const found: string[] = [];
	let at = 0;
	for (;;) {
		const start = text.indexOf(open, at);
		const end = start < 0 ? -1 : text.indexOf(close, start);
		if (start < 0 || end < 0) return found;
		found.push(text.slice(start + 1, end));
		at = end + 1;
	}
}

/** The rows of a converted table, each a list of cells, and the words outside any row. */
function tableOf(content: string): { rows: string[][]; outside: string } {
	const rows = between(content, ROW, ROW_END).map((row) => between(row, CELL, CELL_END));
	let outside = '';
	let at = 0;
	for (;;) {
		const start = content.indexOf(ROW, at);
		const end = start < 0 ? -1 : content.indexOf(ROW_END, start);
		if (start < 0 || end < 0) return { rows, outside: outside + content.slice(at) };
		outside += content.slice(at, start);
		at = end + 1;
	}
}

function insideCell(node: Node): boolean {
	for (let at = node.parentNode; at !== null; at = at.parentNode) {
		if (at.nodeName === 'TD' || at.nodeName === 'TH') return true;
	}
	return false;
}

/** Web page HTML to Markdown: no scripts, styles, forms, pictures or raw HTML, and only safe links. */
export function htmlToMarkdown(html: string, dropped: Dropped): string {
	let work = 0;
	const guard = (out: string): string => {
		work += out.length;
		if (out.length > MAX_PIECE || work > MAX_WORK) refuse(TOO_LONG);
		return out;
	};

	const service = new TurndownService({
		headingStyle: 'atx',
		hr: '---',
		bulletListMarker: '-',
		codeBlockStyle: 'fenced',
		emDelimiter: '*',
		strongDelimiter: '**'
	});
	service.use(strikethrough);
	const defaultEscape = service.escape.bind(service);
	service.escape = (text: string) => defaultEscape(text).replace(/</g, '\\<');
	service.remove([
		'script',
		'style',
		'iframe',
		'form',
		'noscript',
		'object',
		'embed',
		'button',
		'select',
		'textarea',
		'head',
		'title',
		'meta',
		'link'
	]);

	// A rule added later is tried first.
	service.addRule('pictures', {
		filter: (node) => ['IMG', 'SVG', 'PICTURE', 'CANVAS'].includes(node.nodeName.toUpperCase()),
		replacement: () => {
			dropped.pictures = true;
			return '';
		}
	});
	service.addRule('safeLink', {
		filter: (node) => node.nodeName === 'A' && node.hasAttribute('href'),
		replacement: (content, node) => {
			const text = content.trim();
			if (text === '') return '';
			const href = safeHref(node.getAttribute('href') ?? '');
			if (href === null) {
				dropped.links = true;
				return text;
			}
			return guard(`[${text}](${href})`);
		}
	});

	// Each item's place in its list, counted once per list rather than once per item.
	const places = new WeakMap<Node, number>();
	service.addRule('listItem', {
		filter: 'li',
		replacement: (content, node) => {
			const parent = node.parentNode as HTMLElement | null;
			let marker = '- ';
			if (parent?.nodeName === 'OL') {
				if (!places.has(node)) {
					let place = 0;
					for (const child of Array.from(parent.children)) places.set(child, place++);
				}
				const given = Number(parent.getAttribute('start'));
				const start = Number.isSafeInteger(given) && given > 0 ? given : 1;
				marker = `${start + (places.get(node) ?? 0)}. `;
			}
			const first = node.firstElementChild;
			if (first?.nodeName === 'INPUT' && first.getAttribute('type') === 'checkbox') {
				marker += first.hasAttribute('checked') ? '[x] ' : '[ ] ';
			}
			const text = trimNewlines(content).replace(/\n/g, '\n' + ' '.repeat(marker.length));
			return guard(marker + text + (node.nextSibling && !content.endsWith('\n') ? '\n' : ''));
		}
	});

	// Turndown's own quote and inline-code rules use patterns that slow down on long runs of newlines
	// or spaces: these do the same without them.
	service.addRule('quote', {
		filter: 'blockquote',
		replacement: (content) =>
			guard(
				'\n\n' +
					trimNewlines(content)
						.split('\n')
						.map((line) => '> ' + line)
						.join('\n') +
					'\n\n'
			)
	});
	service.addRule('inlineCode', {
		filter: (node) => {
			const block =
				node.parentNode?.nodeName === 'PRE' && !node.previousSibling && !node.nextSibling;
			return node.nodeName === 'CODE' && !block;
		},
		replacement: (content) => {
			if (content === '') return '';
			const text = content.replace(/\r\n|\r|\n/g, ' ');
			let run = 0;
			let longest = 0;
			for (let i = 0; i < text.length; i++) {
				run = text[i] === '`' ? run + 1 : 0;
				if (run > longest) longest = run;
			}
			const fence = '`'.repeat(longest + 1);
			const pad =
				text.startsWith('`') ||
				text.endsWith('`') ||
				(text.startsWith(' ') && text.endsWith(' ') && text.trim() !== '')
					? ' '
					: '';
			return guard(fence + pad + text + pad + fence);
		}
	});

	// Tables: each cell is converted once and marked, each row marks its cells, and the table reads the
	// marks. A table inside a cell becomes that cell's words.
	service.addRule('tableCell', {
		filter: ['th', 'td'],
		replacement: (content, node) => {
			const span = Math.min(Math.max(Number(node.getAttribute('colspan')) || 1, 1), MAX_COLUMNS);
			const cell = oneLine(content).replace(/\|/g, '\\|');
			return guard(CELL + cell + CELL_END + (CELL + CELL_END).repeat(span - 1));
		}
	});
	service.addRule('tableRow', {
		filter: 'tr',
		replacement: (content) => guard(ROW + content + ROW_END)
	});
	service.addRule('table', {
		filter: 'table',
		replacement: (content, node) => {
			const { rows, outside } = tableOf(content);
			const words = oneLine(outside);
			let width = 0;
			for (const row of rows) width = Math.max(width, row.length);
			if (width > MAX_COLUMNS) refuse(TOO_COMPLEX);
			if (rows.length * width * 4 > MAX_PIECE) refuse(TOO_LONG);
			if (insideCell(node)) return guard([words, ...rows.flat()].filter(Boolean).join(' '));
			if (width === 0) return words === '' ? '' : `\n\n${words}\n\n`;
			const line = (cells: string[]) =>
				'| ' + Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ') + ' |';
			const [head, ...rest] = rows;
			return guard(
				'\n\n' +
					(words === '' ? '' : `${words}\n\n`) +
					[line(head!), line(Array<string>(width).fill('---')), ...rest.map(line)].join('\n') +
					'\n\n'
			);
		}
	});

	// Tried before every other rule: HTML nested too deep is refused before it is converted.
	service.addRule('depth', {
		filter: (node) => {
			let depth = 0;
			for (let at: Node | null = node; at !== null; at = at.parentNode) {
				if (++depth > MAX_DEPTH) refuse(TOO_COMPLEX);
			}
			return false;
		},
		replacement: () => ''
	});

	return service.turndown(html.replace(MARKS, '')).replace(MARKS, '');
}

export function notesOf(dropped: Dropped): ('pictures' | 'links')[] {
	const notes: ('pictures' | 'links')[] = [];
	if (dropped.pictures) notes.push('pictures');
	if (dropped.links) notes.push('links');
	return notes;
}

function safeChar(code: number): string {
	try {
		return String.fromCodePoint(code);
	} catch {
		return '';
	}
}

export function decodeEntities(xml: string): string {
	return xml
		.replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeChar(parseInt(h, 16)))
		.replace(/&#(\d+);/g, (_, d: string) => safeChar(Number(d)))
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, '&');
}

/**
 * The text of the first element that `open` finds, up to `close`, read from a short window after
 * the tag: a search that cannot slow down however many unclosed tags a file holds.
 */
function firstElementText(source: string, open: RegExp, close: RegExp): string | undefined {
	const start = source.search(open);
	if (start < 0) return undefined;
	const end = source.indexOf('>', start);
	if (end < 0 || source[end - 1] === '/') return undefined;
	const window = source.slice(end + 1, end + 1 + TITLE_WINDOW);
	const stop = window.search(close);
	return stop < 0 ? undefined : decodeEntities(window.slice(0, stop));
}

/** A web page's `<title>`. */
export const htmlTitle = (html: string) => firstElementText(html, /<title[\s>]/i, /<\/title[\s>]/i);

/** A Word file's title property, from `docProps/core.xml`. */
export const coreTitle = (xml: string) =>
	firstElementText(xml, /<dc:title[\s>/]/, /<\/dc:title[\s>]/);
