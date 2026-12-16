import { browserReader, extensionOf, IMPORT_NOTES, stemOf } from '#lib/documents/import/notes.ts';
import {
	BROKEN,
	NEEDS_SCRIPT,
	NO_TEXT,
	OLD_WORD,
	ReadProblem,
	refuse,
	TOO_LONG,
	UNSUPPORTED
} from '#lib/documents/import/problems.ts';
import { decodeText } from '#lib/documents/import/text.ts';
import {
	MAX_BLOCKS,
	MAX_DOCUMENT_BYTES,
	normalizeNewlines,
	splitBlocks,
	validateTitle
} from '#lib/documents/markdown/index.ts';

/** The biggest file Kairan imports, in bytes: under the host's request cap of about 6 MB (ADR-0017). */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

/** For `<input type="file" accept>`: the extensions and MIME types Kairan imports. */
export const IMPORT_ACCEPT = [
	'.md',
	'.markdown',
	'.txt',
	'.html',
	'.htm',
	'.docx',
	'.pdf',
	'text/markdown',
	'text/plain',
	'text/html',
	'application/pdf',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
].join(',');

export type ImportResult =
	{ ok: true; title: string; markdown: string; notes: string[] } | { ok: false; problem: string };

/**
 * What the browser says it did to a file before sending it (ADR-0017): which kind of file it read
 * into the Markdown it sent, that file's own title property, and the codes of what it left out. It
 * is only ever a claim: the Markdown is checked like any other, and unknown codes are ignored.
 */
export type ReadInBrowserClaim = { from: string; title: string; notes: string[] };

export type ImportInput = {
	name: string;
	type: string;
	bytes: Uint8Array;
	read?: ReadInBrowserClaim | undefined;
};

/** Titles and headings are short: only this much of one is ever looked at. */
const TITLE_SCAN = 1_000;
/** A file name longer than this is cut before it is made into a title. */
const NAME_SCAN = 200;
/** Room for a title heading, which is measured with the text and taken out of it afterwards. */
const HEADING_ROOM = 4_096;

const encoder = new TextEncoder();

/**
 * Turns an uploaded file into a document title and Markdown. The server reads Markdown and text
 * only: Word files, PDFs and web pages arrive already read into Markdown by the person's browser.
 * Never throws: a file that cannot be read comes back as `{ ok: false, problem }` in plain words.
 * The type is decided by the file's extension and its first bytes, never by the browser's MIME type.
 */
export async function importFile(input: ImportInput): Promise<ImportResult> {
	try {
		return await Promise.resolve(run(input));
	} catch (error) {
		if (error instanceof ReadProblem) return { ok: false, problem: error.message };
		return { ok: false, problem: BROKEN };
	}
}

function run({ name, bytes, read }: ImportInput): ImportResult {
	const extension = extensionOf(name);
	if (bytes.length === 0) return { ok: false, problem: 'This file is empty.' };
	if (bytes.length > IMPORT_MAX_BYTES) {
		return {
			ok: false,
			problem: `This file is too big. Kairan reads files up to ${IMPORT_MAX_BYTES / 1024 / 1024} MB: split it or remove what it does not need.`
		};
	}

	const notes: string[] = [];
	let claimedTitle: string | undefined;
	if (read) {
		// The browser read a Word file, PDF or web page and sent its Markdown, named `.md`.
		if (browserReader(`x.${read.from}`) === null || extension !== 'md') {
			return { ok: false, problem: BROKEN };
		}
		claimedTitle = read.title === '' ? undefined : read.title;
		for (const code of ['pictures', 'links'] as const) {
			if (read.notes.includes(code)) notes.push(IMPORT_NOTES[code]);
		}
		if (read.from === 'pdf') notes.push(IMPORT_NOTES.pdf);
	} else if (extension === 'doc') {
		return { ok: false, problem: OLD_WORD };
	} else if (browserReader(name) !== null) {
		return { ok: false, problem: NEEDS_SCRIPT };
	} else if (!['md', 'markdown', 'txt'].includes(extension)) {
		return { ok: false, problem: UNSUPPORTED };
	}

	let markdown = tidy(decodeText(bytes, false));
	// Measured before anything else reads it: a title heading taken out later cannot make room.
	if (encoder.encode(markdown).length > MAX_DOCUMENT_BYTES + HEADING_ROOM) refuse(TOO_LONG);

	// The document's own title: its first level-1 heading (taken out of the text), then the file's
	// own title property, then the file name.
	let title: string | null = null;
	const heading = findHeading(markdown);
	if (heading) {
		const checked = validateTitle(heading.text);
		if (checked.ok) {
			title = checked.title;
			markdown = tidy(heading.without);
		}
	}
	if (title === null && claimedTitle) {
		const checked = validateTitle(plainText(claimedTitle.slice(0, TITLE_SCAN)));
		if (checked.ok) title = checked.title;
	}
	if (title === null) title = fileNameTitle(stemOf(name));

	if (markdown.trim() === '') return { ok: false, problem: NO_TEXT };
	markdown = markdown + '\n';
	if (encoder.encode(markdown).length > MAX_DOCUMENT_BYTES) refuse(TOO_LONG);
	if (splitBlocks(markdown).length > MAX_BLOCKS) refuse(TOO_LONG);
	return { ok: true, title, markdown, notes };
}

/** Normalised, no control characters, at most one blank line in a row, no blank edges. */
function tidy(source: string): string {
	return (
		normalizeNewlines(source)
			// eslint-disable-next-line no-control-regex
			.replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
			.replace(/\n{3,}/g, '\n\n')
			.replace(/^\n+/, '')
			.trimEnd()
	);
}

function fileNameTitle(stem: string): string {
	const cleaned = stem
		.slice(0, NAME_SCAN)
		.normalize('NFC')
		.replace(/[_]+/g, ' ')
		.replace(/[\\/:*?"<>|#^[\]]/g, ' ')
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f]/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/^[\s.]+|[\s.]+$/g, '');
	const checked = validateTitle(cleaned);
	if (checked.ok) return checked.title;
	const short = validateTitle(cleaned.slice(0, 60).trim());
	return short.ok ? short.title : 'Imported document';
}

/** The words of a short piece of inline Markdown: no emphasis marks, escapes or link syntax. */
function plainText(source: string): string {
	return source
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1')
		.replace(/(\*\*|__|~~|[*_`])/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * A heading's words if it is level 1, read by plain string steps: a pattern here could be made to
 * backtrack for seconds by a heading built for it (the security review of 2026-12-16). Undefined for a
 * heading of another level; null for a level-1 heading that cannot be a title (empty, or not one line).
 */
function levelOneText(body: string): string | null | undefined {
	if (body.startsWith('#')) {
		const rest = body.slice(1);
		// "## Steps" is level 2; "#" alone is an empty level-1 heading.
		if (rest !== '' && rest[0] !== ' ' && rest[0] !== '\t') return undefined;
		if (rest.includes('\n')) return null;
		let text = rest.trim();
		// An optional closing run of #, after a space or tab: "# Title ##".
		let end = text.length;
		while (end > 0 && text[end - 1] === '#') end--;
		if (end < text.length && (end === 0 || text[end - 1] === ' ' || text[end - 1] === '\t')) {
			text = text.slice(0, end).trimEnd();
		}
		return text === '' ? null : text;
	}
	// Words underlined by "=" on the last line. More than one line of words is no title.
	const newline = body.lastIndexOf('\n');
	if (newline < 0 || !/^=+$/.test(body.slice(newline + 1))) return undefined;
	const text = body.slice(0, newline).trim();
	return text === '' || text.includes('\n') ? null : text;
}

/** The first level-1 heading outside code, and the Markdown without it: only the first is looked at. */
function findHeading(markdown: string): { text: string; without: string } | null {
	const blocks = splitBlocks(markdown);
	for (let i = 0; i < blocks.length; i++) {
		const block = blocks[i]!;
		if (block.kind !== 'heading') continue;
		const text = levelOneText(block.text.trim());
		if (text === undefined) continue;
		// Far longer than any title: there is no title to take from it.
		if (text === null || text.length > TITLE_SCAN) return null;
		const without = blocks
			.filter((_, j) => j !== i)
			.map((b) => b.text)
			.join('');
		return { text: plainText(text), without };
	}
	return null;
}
