import MarkdownIt from 'markdown-it';
import { normalizeNewlines } from './blocks.ts';

export type WikiLink = { title: string; alias?: string };

// `\|` is how a table cell holds the pipe of an alias; markdown-it unescapes it before it parses the cell.

const parser = new MarkdownIt({ html: false, linkify: false });
const WIKI = /\[\[([^[\]\n|\\]+)(?:(\\?)\|([^[\]\n]*))?\]\]/y;

/** A document a link can lead to. `was`: titles it used to have that a text still links to it by. */
export type LinkTarget = { id: string; title: string; was?: string[] };

/**
 * Which document a link's title names, ignoring case: the one called that now, else the one that used to
 * be. So a rename keeps every link to the document working without touching the text it is written in.
 */
export function linkFinder<T extends LinkTarget>(
	targets: readonly T[]
): (title: string) => T | undefined {
	const byTitle = new Map<string, T>();
	for (const t of targets) for (const name of t.was ?? []) byTitle.set(name.toLowerCase(), t);
	for (const t of targets) byTitle.set(t.title.toLowerCase(), t);
	return (title) => byTitle.get(title.trim().toLowerCase());
}

/** A `[[Title]]` or `[[Title|text]]` that starts exactly at `pos`, or null. */
export function parseWikiAt(
	src: string,
	pos: number
): { title: string; alias?: string; escapedPipe: boolean; end: number } | null {
	if (src[pos] !== '[' || src[pos + 1] !== '[') return null;
	WIKI.lastIndex = pos;
	const m = WIKI.exec(src);
	if (!m) return null;
	const title = m[1]!.trim();
	if (title === '') return null;
	const alias = m[3]?.trim();
	return {
		title,
		...(alias ? { alias } : {}),
		escapedPipe: m[2] === '\\',
		end: pos + m[0].length
	};
}

type Found = WikiLink & { start: number; end: number; escapedPipe: boolean };

/** Every link in source order with its place, outside code spans, fences and code blocks. */
function scan(md: string): Found[] {
	// Line start offsets in the original text, so replacing never disturbs a `\r\n`.
	const lines: { start: number; text: string }[] = [];
	const lineEnd = /\r\n|\r|\n/g;
	let at = 0;
	for (let m = lineEnd.exec(md); m; m = lineEnd.exec(md)) {
		lines.push({ start: at, text: md.slice(at, m.index) });
		at = m.index + m[0].length;
	}
	lines.push({ start: at, text: md.slice(at) });

	// The same tokenisation render() uses: each inline run is scanned on its own, so a code span
	// never reaches into the next list item or paragraph, and code blocks and fences are never scanned.
	const found: Found[] = [];
	const seen = new Set<string>();
	let row: [number, number] | null = null; // table cells have no lines of their own, their row does
	for (const t of parser.parse(normalizeNewlines(md), {})) {
		if (t.type === 'tr_open') row = t.map;
		if (t.type !== 'inline') continue;
		const map = t.map ?? row;
		if (!map) continue;
		const key = `${map[0]}-${map[1]}`;
		if (seen.has(key)) continue; // table cells share their row
		seen.add(key);
		const part = lines.slice(map[0], map[1]);
		if (part.length > 0) scanParagraph(part, found);
	}
	return found.sort((x, y) => x.start - y.start);
}

function scanParagraph(lines: { start: number; text: string }[], found: Found[]): void {
	// Join with a single character per break; offsets map back through `lines`.
	const text = lines.map((l) => l.text).join('\n');
	// Places are asked for in order, so the line is never looked for from the top again: a paragraph of
	// thousands of lines and links would take that many times as long.
	let line = 0;
	let before = 0; // how much of `text` comes before `line`
	const offsetOf = (p: number) => {
		while (line < lines.length - 1 && p > before + lines[line]!.text.length) {
			before += lines[line]!.text.length + 1;
			line++;
		}
		return lines[line]!.start + (p - before);
	};
	let p = 0;
	while (p < text.length) {
		const c = text[p];
		if (c === '\\') {
			p += 2;
		} else if (c === '`') {
			let n = 0;
			while (text[p + n] === '`') n++;
			let q = p + n;
			let close = -1;
			while (q < text.length) {
				if (text[q] !== '`') {
					q++;
					continue;
				}
				let m = 0;
				while (text[q + m] === '`') m++;
				if (m === n) {
					close = q + m;
					break;
				}
				q += m;
			}
			p = close === -1 ? p + n : close;
		} else if (c === '[') {
			const w = parseWikiAt(text, p);
			if (w) {
				found.push({
					title: w.title,
					...(w.alias ? { alias: w.alias } : {}),
					start: offsetOf(p),
					end: offsetOf(w.end),
					escapedPipe: w.escapedPipe
				});
				p = w.end;
			} else p++;
		} else p++;
	}
}

/** The `[[links]]` in a document, in order, ignoring any inside code. */
export function extractLinks(md: string): WikiLink[] {
	return scan(md).map(({ title, alias }) => ({ title, ...(alias ? { alias } : {}) }));
}

/**
 * Rewrites links by title. `map` gives each title its new title, or null when the target is gone or
 * unreadable: then the link becomes plain text (its alias, else its title). Titles match ignoring
 * case, as titles are unique that way. A new title keeps the link's alias. Links not in `map`, and
 * everything else, stay byte for byte.
 */
export function rewriteLinks(
	md: string,
	map: Map<string, string | null> | Record<string, string | null>
): string {
	const entries = map instanceof Map ? [...map] : Object.entries(map);
	const lookup = new Map(entries.map(([k, v]) => [k.trim().toLowerCase(), v]));
	let out = '';
	let last = 0;
	for (const l of scan(md)) {
		const key = l.title.toLowerCase();
		if (!lookup.has(key)) continue;
		const to = lookup.get(key);
		const text =
			to == null
				? (l.alias ?? l.title)
				: `[[${to}${l.alias ? `${l.escapedPipe ? '\\|' : '|'}${l.alias}` : ''}]]`;
		out += md.slice(last, l.start) + text;
		last = l.end;
	}
	return out + md.slice(last);
}
