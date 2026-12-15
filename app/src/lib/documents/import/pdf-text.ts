/**
 * A PDF's text, as the PDF reader gives it (one item per run of text, with its place on the page),
 * turned into Markdown: lines joined into paragraphs, bullets and numbered lines kept as lists, and
 * every character that means something in Markdown escaped. Pure, so it runs where the PDF is read:
 * in the person's own browser (ADR-0017), never on the server.
 */

/** One run of text on a page, as pdf.js reports it. */
export type PdfItem = {
	str: string;
	x: number;
	y: number;
	width: number;
	fontSize: number;
	hasEOL: boolean;
};

/** The words a PDF may hold before it is too long for one document: more is refused, not cut. */
export const MAX_PDF_CHARACTERS = 400_000;

export type PdfText =
	{ ok: true; markdown: string } | { ok: false; problem: 'too-long' | 'no-text' };

type Line = { text: string; y: number; page: number; width: number };

const BULLET = /^[•●◦▪▫‣∙·■□–—*-]\s+(\S.*)$/u;
const NUMBERED = /^(\d{1,3})[.)]\s+(\S.*)$/;

/** A line of a PDF as Markdown text: nothing in it may turn into formatting or a link. */
export function escapeLine(text: string): string {
	return text
		.replace(/[\\`*<[\]]/g, '\\$&')
		.replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, '\\_')
		.replace(/^([#>+=-])/, '\\$1');
}

export function pdfToMarkdown(pages: PdfItem[][]): PdfText {
	const lines: Line[] = [];
	let size = 0;
	type Open = { text: string; y: number; font: number; end: number };
	for (let p = 0; p < pages.length; p++) {
		let open: Open | null = null;
		const flush = () => {
			if (open && open.text.trim() !== '') {
				const text = open.text.replace(/\s+/g, ' ').trim();
				lines.push({ text, y: open.y, page: p, width: open.end });
				size += text.length;
			}
			open = null;
		};
		for (const item of pages[p]!) {
			if (item.str === '' && !item.hasEOL) continue;
			const font = item.fontSize || 10;
			if (open && Math.abs(item.y - open.y) > Math.max(font, open.font) * 0.5) flush();
			const current: Open | null = open;
			if (current === null) {
				open = { text: item.str, y: item.y, font, end: item.x + item.width };
			} else {
				const gap = item.x - current.end;
				// The last character only: a test over the whole line would grow with every word.
				const joined = /\s/.test(current.text.at(-1) ?? '') || /^\s/.test(item.str);
				current.text += (!joined && gap > font * 0.15 ? ' ' : '') + item.str;
				current.end = item.x + item.width;
			}
			if (item.hasEOL) flush();
			if (size > MAX_PDF_CHARACTERS) return { ok: false, problem: 'too-long' };
		}
		flush();
		if (size > MAX_PDF_CHARACTERS) return { ok: false, problem: 'too-long' };
	}
	if (lines.length === 0) return { ok: false, problem: 'no-text' };

	// Typical gap between lines of one paragraph, and the longest line, per whole document.
	const gaps: number[] = [];
	for (let i = 1; i < lines.length; i++) {
		if (lines[i]!.page === lines[i - 1]!.page) gaps.push(lines[i - 1]!.y - lines[i]!.y);
	}
	gaps.sort((a, b) => a - b);
	const typical = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)]! : 0;
	let longest = 0;
	for (const line of lines) longest = Math.max(longest, line.width);

	type Piece = { kind: 'p' | 'li'; text: string };
	const pieces: Piece[] = [];
	lines.forEach((line, i) => {
		const prev = lines[i - 1];
		const bullet = BULLET.exec(line.text);
		const numbered = NUMBERED.exec(line.text);
		let paragraphBreak = prev === undefined;
		if (prev) {
			if (prev.page === line.page && typical > 0 && prev.y - line.y > typical * 1.5) {
				paragraphBreak = true;
			}
			// A short last line that ends a sentence also ends the paragraph.
			if (/[.!?:]["')\]]?$/.test(prev.text) && prev.width < longest * 0.7) paragraphBreak = true;
		}
		if (bullet) {
			pieces.push({ kind: 'li', text: '- ' + escapeLine(bullet[1]!) });
		} else if (numbered) {
			pieces.push({ kind: 'li', text: `${numbered[1]}. ` + escapeLine(numbered[2]!) });
		} else if (!paragraphBreak && pieces.length > 0) {
			pieces[pieces.length - 1]!.text += ' ' + escapeLine(line.text);
		} else {
			pieces.push({ kind: 'p', text: escapeLine(line.text) });
		}
	});
	const parts: string[] = [];
	pieces.forEach((piece, i) => {
		if (i > 0) parts.push(piece.kind === 'li' && pieces[i - 1]!.kind === 'li' ? '\n' : '\n\n');
		parts.push(piece.text);
	});
	return { ok: true, markdown: parts.join('') };
}
