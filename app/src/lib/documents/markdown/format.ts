/**
 * What the editor's toolbar and shortcuts do to the Markdown, as pure functions of the text and the
 * selection. Each answers with one replacement (from, to, insert) and the selection to leave after
 * it, so the page can apply it as a single typed edit that the browser's undo takes back in one step.
 * Pressing a button twice takes the formatting off again.
 */
export type Action = 'heading' | 'bold' | 'italic' | 'bullets' | 'numbers' | 'link' | 'document';

export type Edit = {
	/** The range of the old text to replace. */
	from: number;
	to: number;
	insert: string;
	/** The selection afterwards, in the new text. */
	select: [number, number];
};

/** What an empty selection becomes, selected, so typing replaces it. */
export const PLACEHOLDER: Record<'bold' | 'italic' | 'link', string> = {
	bold: 'bold text',
	italic: 'italic text',
	link: 'link text'
};
const ADDRESS = 'https://';

export function format(text: string, start: number, end: number, action: Action): Edit {
	const [a, b] = start <= end ? [start, end] : [end, start];
	switch (action) {
		case 'bold':
			return wrap(text, a, b, '**', PLACEHOLDER.bold);
		case 'italic':
			return wrap(text, a, b, '*', PLACEHOLDER.italic);
		case 'link':
			return link(text, a, b);
		case 'document':
			return documentLink(text, a, b);
		case 'heading':
			return lines(text, a, b, toggleHeading);
		case 'bullets':
			return lines(text, a, b, (ls) => toggleList(ls, false));
		case 'numbers':
			return lines(text, a, b, (ls) => toggleList(ls, true));
	}
}

/** How many stars end the text (a loop: /\**$/ costs the square of a long run of them). */
export function endStars(text: string): number {
	let end = text.length;
	while (end > 0 && text[end - 1] === '*') end--;
	return text.length - end;
}

/**
 * `**x**` around the selection, or taken off when it is already there, inside the selection or just
 * outside it. Stars are counted, so italic (`*`) never takes half of a bold (`**`); `***x***` is both.
 */
function wrap(text: string, a: number, b: number, mark: string, placeholder: string): Edit {
	const n = mark.length;
	const has = (count: number) => count === n || count === 3;
	const inner = text.slice(a, b);
	const lead = /^\**/.exec(inner)![0].length;
	const trail = endStars(inner);
	// The marks are part of the selection: "**x**" selected.
	if (inner.length > lead && lead === trail && has(lead)) {
		const bare = inner.slice(n, -n);
		return { from: a, to: b, insert: bare, select: [a, a + bare.length] };
	}
	// The marks are just outside it: "**" + selection + "**".
	const before = endStars(text.slice(0, a));
	const after = /^\**/.exec(text.slice(b))![0].length;
	if (before === after && has(before)) {
		return { from: a - n, to: b + n, insert: inner, select: [a - n, b - n] };
	}
	const body = inner === '' ? placeholder : inner;
	return {
		from: a,
		to: b,
		insert: mark + body + mark,
		select: [a + n, a + n + body.length]
	};
}

/** `[text](https://)`, with the address selected to type over (or the text, when none was chosen). */
function link(text: string, a: number, b: number): Edit {
	const inner = text.slice(a, b);
	if (inner === '') {
		const label = PLACEHOLDER.link;
		return {
			from: a,
			to: b,
			insert: `[${label}](${ADDRESS})`,
			select: [a + 1, a + 1 + label.length]
		};
	}
	const at = a + inner.length + 3;
	return { from: a, to: b, insert: `[${inner}](${ADDRESS})`, select: [at, at + ADDRESS.length] };
}

/** `[[` and `]]` around the selection, or an empty pair with the caret between, for suggestions. */
function documentLink(text: string, a: number, b: number): Edit {
	const inner = text.slice(a, b).replace(/[[\]\n]/g, '');
	return {
		from: a,
		to: b,
		insert: `[[${inner}]]`,
		select: [a + 2 + inner.length, a + 2 + inner.length]
	};
}

/** The whole lines the selection touches, changed together. */
function lines(text: string, a: number, b: number, change: (lines: string[]) => string[]): Edit {
	const from = text.lastIndexOf('\n', a - 1) + 1;
	// A selection that ends at the very start of a line does not take that line.
	const last = b > a && text[b - 1] === '\n' ? b - 1 : b;
	const nl = text.indexOf('\n', last);
	const to = nl === -1 ? text.length : nl;
	const old = text.slice(from, to);
	const insert = change(old.split('\n')).join('\n');
	if (a === b && old === '')
		return { from, to, insert, select: [from + insert.length, from + insert.length] };
	// One line and no selection: the caret keeps its place in the words.
	if (a === b && !old.includes('\n')) {
		const at = Math.max(from, a + insert.length - old.length);
		return { from, to, insert, select: [at, at] };
	}
	return { from, to, insert, select: [from, from + insert.length] };
}

const HEADING = /^#{1,6}[ \t]+/;
const BULLET = /^([ \t]*)[-*+][ \t]+(\[[ xX]\][ \t]+)?/;
const NUMBER = /^([ \t]*)\d{1,9}[.)][ \t]+/;

function toggleHeading(ls: string[]): string[] {
	const all = ls.filter((l) => l.trim() !== '').every((l) => HEADING.test(l));
	return ls.map((l) => {
		if (l.trim() === '' && ls.length > 1) return l;
		if (all) return l.replace(HEADING, '');
		const bare = l.replace(HEADING, '').replace(BULLET, '$1').replace(NUMBER, '$1').trimStart();
		return `## ${bare}`;
	});
}

function toggleList(ls: string[], numbered: boolean): string[] {
	const own = numbered ? NUMBER : BULLET;
	const filled = ls.filter((l) => l.trim() !== '');
	const all = filled.length > 0 && filled.every((l) => own.test(l));
	let n = 0;
	return ls.map((l) => {
		if (l.trim() === '' && ls.length > 1) return l;
		if (all) return l.replace(own, '$1');
		const indent = /^[ \t]*/.exec(l)![0];
		const bare = l.replace(HEADING, '').replace(BULLET, '$1').replace(NUMBER, '$1').trimStart();
		n++;
		return `${indent}${numbered ? `${n}.` : '-'} ${bare}`;
	});
}

/**
 * The `[[` being typed just before the caret, or null: where its words start, and the words so far.
 * Stops at a line break, a bracket, `|` and `#` (Obsidian's alias and heading marks).
 */
export function linkQuery(text: string, caret: number): { start: number; query: string } | null {
	const before = text.slice(Math.max(0, caret - 120), caret);
	const m = /\[\[([^[\]\n|#^]*)$/.exec(before);
	if (!m) return null;
	return { start: caret - m[1]!.length, query: m[1]! };
}

/** Picking a title for the `[[` being typed: its words become the title, closed with `]]` once. */
export function pickLink(text: string, start: number, caret: number, title: string): Edit {
	const closed = text.startsWith(']]', caret);
	const to = closed ? caret + 2 : caret;
	const insert = `${title}]]`;
	return { from: start, to, insert, select: [start + insert.length, start + insert.length] };
}

/** Titles that match what was typed: starting with it first, then containing it; A to Z within each. */
export function suggest<T extends { title: string }>(targets: T[], query: string, most = 8): T[] {
	const q = query.trim().toLocaleLowerCase('en');
	const scored = targets
		.map((t) => ({ t, at: t.title.toLocaleLowerCase('en').indexOf(q) }))
		.filter((s) => s.at !== -1)
		.sort(
			(x, y) => Number(x.at !== 0) - Number(y.at !== 0) || x.t.title.localeCompare(y.t.title, 'en')
		);
	return scored.slice(0, most).map((s) => s.t);
}

// ---- Lists that keep going ----

/** A list item: indent, marker (`-`, `*`, `+`, `3.` or `3)`), the gap after it, a task box, words. */
const ITEM = /^([ \t]*)([-*+]|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\][ \t]+)?(.*)$/;
/** A quote or callout line: its `>` marks, then words. */
const QUOTE = /^((?:[ \t]*>)+[ \t]?)(.*)$/;

const lineAround = (text: string, at: number) => {
	const start = text.lastIndexOf('\n', at - 1) + 1;
	const nl = text.indexOf('\n', at);
	return { start, end: nl === -1 ? text.length : nl };
};

/** Whether a position is inside a fenced code block, where Enter is only Enter. */
function inCode(text: string, at: number): boolean {
	return ((text.slice(0, at).match(/^[ \t]*(```|~~~)/gm) ?? []).length & 1) === 1;
}

/**
 * Enter in a list item or a quote: the new line starts with the next marker (`2.` after `1.`, the
 * same bullet, an empty task box, the quote's `>`), and the numbered items after it move up by one.
 * Enter on an item with no words ends the list instead, taking its marker away. Null where Enter
 * should be an ordinary line break.
 */
export function continueList(text: string, caret: number): Edit | null {
	if (inCode(text, caret)) return null;
	const { start, end } = lineAround(text, caret);
	const line = text.slice(start, end);
	const item = ITEM.exec(line);
	if (item) {
		const [, indent, marker, num, delim, gap, task, words] = item as unknown as string[];
		const head = indent!.length + marker!.length + gap!.length + (task?.length ?? 0);
		if (caret - start < head) return null;
		if (words!.trim() === '') return { from: start, to: end, insert: '', select: [start, start] };
		const n = num === undefined ? null : Number(num);
		const next = n === null ? marker! : `${n + 1}${delim}`;
		const opening = `\n${indent}${next}${gap}${task ? '[ ] ' : ''}`;
		// The numbered items after this one, at the same indent, each move up by one.
		let to = end;
		let after = '';
		if (n !== null) {
			let k = n + 1;
			let at = end;
			while (at < text.length) {
				const { end: e } = lineAround(text, at + 1);
				const l = text.slice(at + 1, e);
				const m = ITEM.exec(l);
				const depth = /^[ \t]*/.exec(l)![0].length;
				if (l.trim() === '') break;
				if (m && m[3] !== undefined && depth === indent!.length) {
					after += `\n${m[1]}${++k}${m[4]}${l.slice(m[1]!.length + m[2]!.length)}`;
				} else if (depth > indent!.length) {
					after += `\n${l}`;
				} else break;
				to = e;
				at = e;
			}
		}
		const insert = opening + text.slice(caret, end) + after;
		return {
			from: caret,
			to: after ? to : caret + (end - caret),
			insert,
			select: [caret + opening.length, caret + opening.length]
		};
	}
	const quote = QUOTE.exec(line);
	if (quote) {
		const [, marks, words] = quote as unknown as string[];
		if (caret - start < marks!.length) return null;
		if (words!.trim() === '') return { from: start, to: end, insert: '', select: [start, start] };
		const opening = `\n${marks!.trimEnd()} `;
		return {
			from: caret,
			to: caret,
			insert: opening,
			select: [caret + opening.length, caret + opening.length]
		};
	}
	return null;
}

/**
 * Tab and Shift+Tab on list items: one level in (under the item above, numbered from 1, or after the
 * item above at that level) or one level out. Null when a line touched is not a list item, so Tab
 * still moves on to the next control.
 */
export function indentItems(text: string, a: number, b: number, out: boolean): Edit | null {
	const from = lineAround(text, a).start;
	const to = lineAround(text, b > a && text[b - 1] === '\n' ? b - 1 : b).end;
	const old = text.slice(from, to).split('\n');
	if (!old.every((l) => l.trim() === '' || ITEM.test(l))) return null;
	const above = text
		.slice(0, Math.max(0, from - 1))
		.split('\n')
		.reverse();
	const lines = old.map((l, i) => {
		const m = ITEM.exec(l);
		if (!m) return l;
		const depth = m[1]!.length;
		// Lines already changed come first in what is "above" the next one.
		const before = [...old.slice(0, i).reverse(), ...above];
		let level: number;
		if (out) {
			const parent = before.map((x) => ITEM.exec(x)).find((x) => x && x[1]!.length < depth);
			if (!parent && depth === 0) return l;
			level = parent ? parent[1]!.length : 0;
		} else {
			const sibling = before.map((x) => ITEM.exec(x)).find((x) => x && x[1]!.length <= depth);
			if (!sibling || sibling[1]!.length < depth) return l;
			level = depth + sibling[2]!.length + sibling[5]!.length;
		}
		let marker = m[2]!;
		if (m[3] !== undefined) {
			// Numbered: after the item above at the new level, or 1 when it starts a new list.
			let n = 1;
			for (const x of before) {
				const p = ITEM.exec(x);
				if (x.trim() === '' || !p) break;
				if (p[1]!.length < level) break;
				if (p[1]!.length === level && p[3] !== undefined) {
					n = Number(p[3]) + 1;
					break;
				}
			}
			marker = `${n}${m[4]}`;
		}
		const changed = `${' '.repeat(level)}${marker}${l.slice(m[1]!.length + m[2]!.length)}`;
		old[i] = changed;
		return changed;
	});
	const insert = lines.join('\n');
	if (insert === text.slice(from, to)) return null;
	if (a === b && old.length === 1) {
		const at = Math.max(from, a + insert.length - (to - from));
		return { from, to, insert, select: [at, at] };
	}
	return { from, to, insert, select: [from, from + insert.length] };
}

/** Pasting a web address over chosen words makes them a link to it. Null for any other paste. */
export function linkOnPaste(text: string, a: number, b: number, pasted: string): Edit | null {
	const url = pasted.trim();
	const words = text.slice(a, b);
	if (a === b || words.includes('\n') || !/^https?:\/\/[^\s<>()]+$/i.test(url)) return null;
	const insert = `[${words}](${url})`;
	return { from: a, to: b, insert, select: [a + insert.length, a + insert.length] };
}
