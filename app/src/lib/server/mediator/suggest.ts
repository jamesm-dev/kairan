/**
 * Suggested wording and combined versions (ADR-0031). A suggester only proposes text; people choose.
 * The practice suggester is free and deterministic, and says so through `practice`.
 */
import { practiceTokens } from '../checks/prices.ts';

export type SuggestContext = {
	title: string;
	/** The official steps around the one in question. */
	steps?: { id: string; text: string }[];
};

export type Step = { id: string; text: string };

export type Suggester = {
	/** A short name pages can show beside the suggestion. */
	name: string;
	/** True when the suggestion is the free built-in kind and not real AI. */
	practice: boolean;
	/** Better wording for one step, or null when it needs none. */
	wording(stepText: string, context: SuggestContext): Promise<string | null>;
	/** One proposed step that brings the versions together. */
	combine(versions: string[], context: SuggestContext): Promise<string>;
	/** A tidied copy of every step, with the same ids. */
	pass(steps: Step[], context?: SuggestContext): Promise<Step[]>;
	/** Tokens spent so far by this suggester; the practice one always reports 0. */
	usage(): { tokensIn: number; tokensOut: number };
};

export const PRACTICE_SUGGESTER = 'kairan-practice';

/** Blocks that are not sentences: code, tables, rules, headings, quotes and raw HTML. */
const NOT_PROSE = /^(?:```|~~~| {4}|\t|\||#{1,6}(?:\s|$)|>|<|(?:[-*_]\s*){3,}$)/;
const MARKER = /^(\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/;
const FENCE = /^\s*(`{3,}|~{3,})/;
/** A line inside a step that is not prose: a table row, a quote, a heading, a rule or raw HTML. */
const OTHER = /^\s*(?:\||>|<|#{1,6}(?:\s|$)|(?:[-*_]\s*){3,}$)/;
/** End punctuation, ignoring closing marks such as `**`, `)` and quotes. */
const ENDS = /[.!?:][*_`)"'\u2019\u201d]*$/;

/** How many spaces end the line (a loop, for the same reason). */
function endSpaces(line: string): number {
	let end = line.length;
	while (end > 0 && line[end - 1] === ' ') end--;
	return line.length - end;
}

/**
 * Replaces each code span with a placeholder and pushes the span onto `spans`. One pass over the runs
 * of backticks, so a long run costs its length, not its square (a lazy regex did the latter). As in
 * CommonMark, a span opens at a run of k backticks and closes at the next run of exactly k; a run with
 * no such partner is plain text. (The old pattern closed at the first k backticks even inside a longer
 * run, so "`a``b`" was two spans; now it is one. Ordinary text reads the same either way.)
 */
export function setCodeSpansAside(text: string, spans: string[]): string {
	const starts: number[] = [];
	const sizes: number[] = [];
	for (let i = 0; i < text.length;) {
		if (text[i] !== '`') {
			i++;
			continue;
		}
		let j = i;
		while (j < text.length && text[j] === '`') j++;
		starts.push(i);
		sizes.push(j - i);
		i = j;
	}
	const partner: number[] = new Array<number>(starts.length).fill(-1);
	const later = new Map<number, number>();
	for (let r = starts.length - 1; r >= 0; r--) {
		partner[r] = later.get(sizes[r] ?? 0) ?? -1;
		later.set(sizes[r] ?? 0, r);
	}
	let out = '';
	let at = 0;
	for (let r = 0; r < starts.length; r++) {
		const close = partner[r] ?? -1;
		if (close < 0) continue;
		const from = starts[r] ?? 0;
		const to = (starts[close] ?? 0) + (sizes[close] ?? 0);
		out += text.slice(at, from) + `\uE000${spans.push(text.slice(from, to)) - 1}\uE000`;
		at = to;
		r = close;
	}
	return out + text.slice(at);
}

/** The text without its final line breaks. A loop, not /\n+$/, which costs the square of a long run inside. */
function withoutEndBreaks(s: string): string {
	let end = s.length;
	while (end > 0 && s[end - 1] === '\n') end--;
	return s.slice(0, end);
}

const columns = (s: string) =>
	s.replace(/\t/g, '    ').length - s.replace(/\t/g, '    ').trimStart().length;

/**
 * Tidies spacing, the first capital and the end punctuation, line by line. A section's text is the
 * block's exact Markdown, so the list marker, nested lines and final line break stay as they are.
 * Code (fenced or indented), tables, quotes, rules, headings and `code spans` are left alone.
 * Never changes the meaning.
 */
export function tidy(text: string): string {
	if (text.trim() === '' || NOT_PROSE.test(text.replace(/^\n+/, ''))) return text;
	const lines = text.split(/(?<=\n)/);
	const last = lines.map((l) => l.trim() !== '').lastIndexOf(true);
	const indent = MARKER.exec(lines[0] ?? '')?.[1];
	const base = indent ? columns(indent) + indent.trimStart().length : 0;
	let fence: string | null = null;
	let sentenceEnded = true;
	let afterBlank = false;
	return lines
		.map((raw, i) => {
			const eol = /\r?\n$/.exec(raw)?.[0] ?? '';
			const line = raw.slice(0, raw.length - eol.length);
			if (line.trim() === '') {
				afterBlank = true;
				return raw;
			}
			const opener = FENCE.exec(line)?.[1];
			if (fence) {
				if (opener && opener[0] === fence[0] && opener.length >= fence.length) fence = null;
				return raw;
			}
			if (opener) {
				fence = opener;
				return raw;
			}
			const code = i > 0 && afterBlank && columns(line) >= base + 4;
			afterBlank = false;
			if (code || OTHER.test(line)) {
				sentenceEnded = true;
				return raw;
			}
			const found = MARKER.exec(line)?.[1];
			const marker = found ?? (i === 0 ? '' : (/^\s*/.exec(line)?.[0] ?? ''));
			const hardBreak = endSpaces(line) >= 2 && eol !== '';
			// Code spans go aside so their spacing and case survive.
			const spans: string[] = [];
			const body = setCodeSpansAside(line.slice(marker.length), spans)
				.replace(/\s+/g, ' ')
				.replace(/\s+([,.;:!?])/g, (m, c: string, at: number, whole: string) =>
					c === ':' && /\d$/.test(whole.slice(0, at)) && /^\s*\d/.test(whole.slice(at + m.length))
						? m
						: c
				)
				.trim();
			if (body === '') return raw;
			let t = body.replace(/\uE000(\d+)\uE000/g, (_, n: string) => spans[Number(n)] ?? '');
			// Capitals only where a sentence starts, never inside a word like "iPhone".
			if ((i === 0 || found || sentenceEnded) && !/^[a-z]+[A-Z]/.test(t)) {
				t = t.charAt(0).toUpperCase() + t.slice(1);
			}
			if (i === last && !ENDS.test(t)) t += '.';
			sentenceEnded = ENDS.test(t);
			return marker + t + (hardBreak ? '  ' : '') + eol;
		})
		.join('');
}

export function practiceSuggester(): Suggester {
	let spentIn = 0;
	let spentOut = 0;
	const counted = <T extends string | null>(read: string, out: T): T => {
		spentIn += practiceTokens(read);
		spentOut += out === null ? 0 : practiceTokens(out);
		return out;
	};
	const plain = practiceSuggesterWork();
	return {
		name: PRACTICE_SUGGESTER,
		practice: true,
		usage: () => ({ tokensIn: spentIn, tokensOut: spentOut }),
		async wording(stepText, c) {
			return counted(stepText, await plain.wording(stepText, c));
		},
		async combine(versions, c) {
			return counted(versions.join('\n'), await plain.combine(versions, c));
		},
		async pass(steps, c) {
			const out = await plain.pass(steps, c);
			counted(steps.map((s) => s.text).join('\n'), out.map((s) => s.text).join('\n'));
			return out;
		}
	};
}

function practiceSuggesterWork(): Pick<Suggester, 'wording' | 'combine' | 'pass'> {
	return {
		wording(stepText) {
			const tidied = tidy(stepText);
			return Promise.resolve(tidied === stepText ? null : tidied);
		},
		combine(versions) {
			const parts = [...new Set(versions.map(tidy).filter((v) => v.trim() !== ''))];
			// One list item stays one list item: keep the first marker, join the bodies on one line.
			const marked = parts.map((v) => MARKER.exec(v)?.[1]);
			const first = marked[0];
			if (first && marked.every(Boolean)) {
				const bodies = parts.map((v, i) => withoutEndBreaks(v.slice((marked[i] ?? '').length)));
				if (bodies.every((b) => !b.includes('\n'))) {
					return Promise.resolve(`${first}${bodies.join(' — or — ')}\n`);
				}
				// Several lines: the divider and the later versions stay inside the same item.
				const pad = ' '.repeat(first.length);
				const later = bodies
					.slice(1)
					.map((b) => b.replace(/^(?=.)/gm, pad))
					.map((b) => `${pad}— or —\n${b}`);
				return Promise.resolve(`${first}${[bodies[0], ...later].join('\n')}\n`);
			}
			const blocks = parts.some((v) => v.includes('\n'));
			return Promise.resolve(
				blocks ? parts.map(withoutEndBreaks).join('\n\n— or —\n\n') + '\n' : parts.join(' — or — ')
			);
		},
		pass(steps) {
			return Promise.resolve(steps.map(({ id, text }) => ({ id, text: tidy(text) })));
		}
	};
}
