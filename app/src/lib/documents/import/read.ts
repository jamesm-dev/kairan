import type JSZip from 'jszip';
import { coreTitle, htmlTitle, htmlToMarkdown, notesOf, type Dropped } from './html.ts';
import { browserReader, type ImportNote, type ReadInBrowser } from './notes.ts';
import { MAX_PDF_CHARACTERS, pdfToMarkdown, type PdfItem } from './pdf-text.ts';
import {
	BROKEN,
	LOCKED_PDF,
	LOCKED_WORD,
	NOT_WORD,
	ReadProblem,
	refuse,
	SCANNED_PDF,
	TOO_LONG
} from './problems.ts';
import { decodeText, isOle, isZip } from './text.ts';

/**
 * Word files, PDFs and web pages are read here, in the browser of the person importing them
 * (ADR-0017): the server only ever receives Markdown. A booby-trapped file can then slow down or
 * crash only the tab of the person who chose it. The readers load only when a file needs them.
 */

export type BrowserRead =
	| {
			ok: true;
			from: ReadInBrowser;
			markdown: string;
			title: string | undefined;
			notes: ImportNote[];
	  }
	| { ok: false; problem: string };

type Read = { markdown: string; title: string | undefined; notes: ImportNote[] };

const MAX_PDF_PAGES = 400;

/** Null for a file the server reads as it is: Markdown and text. Never throws. */
export async function readInBrowser(name: string, bytes: Uint8Array): Promise<BrowserRead | null> {
	const from = browserReader(name);
	if (from === null) return null;
	try {
		const read =
			from === 'docx'
				? await fromDocx(bytes)
				: from === 'html'
					? fromHtml(bytes)
					: await fromPdf(bytes);
		return { ok: true, from, ...read };
	} catch (error) {
		return { ok: false, problem: error instanceof ReadProblem ? error.message : BROKEN };
	}
}

function fromHtml(bytes: Uint8Array): Read {
	const html = decodeText(bytes, true);
	const dropped: Dropped = { pictures: false, links: false };
	const markdown = htmlToMarkdown(html, dropped);
	return { markdown, title: htmlTitle(html), notes: notesOf(dropped) };
}

/** The most a Word file may inflate to, all its parts together: a zip bomb is stopped here. */
export const MAX_INFLATED_BYTES = 48 * 1024 * 1024;

/**
 * Inflates every part of the file once, counting, and stops the moment the count passes the limit:
 * a zip says how big its parts are, but only inflating them shows it, and the converter would
 * inflate all of them in memory.
 */
/** The part of JSZip's own stream (undocumented in its types) used here. */
type Stream = {
	on(event: 'data', run: (chunk: Uint8Array) => void): Stream;
	on(event: 'error' | 'end', run: () => void): Stream;
	pause(): void;
	resume(): void;
};

/** `counted.bytes` is kept up to date, so a test can see how much was really inflated. */
export async function checkInflatedSize(
	zip: JSZip,
	counted: { bytes: number } = { bytes: 0 }
): Promise<void> {
	let total = 0;
	for (const entry of Object.values(zip.files)) {
		if (entry.dir) continue;
		await new Promise<void>((resolve, reject) => {
			const stream = (entry as unknown as { internalStream(type: string): Stream }).internalStream(
				'uint8array'
			);
			stream
				.on('data', (chunk: Uint8Array) => {
					total += chunk.length;
					counted.bytes = total;
					if (total > MAX_INFLATED_BYTES) {
						stream.pause();
						reject(new ReadProblem(TOO_LONG));
					}
				})
				.on('error', () => reject(new ReadProblem(BROKEN)))
				.on('end', () => resolve())
				.resume();
		});
	}
}

async function fromDocx(bytes: Uint8Array): Promise<Read> {
	if (isOle(bytes)) refuse(LOCKED_WORD);
	if (!isZip(bytes)) refuse(BROKEN);
	const [{ default: JSZip }, { default: mammoth }] = await Promise.all([
		import('jszip'),
		import('mammoth')
	]);
	const zip = await JSZip.loadAsync(bytes).catch(() => refuse(BROKEN));
	if (zip.file('word/document.xml') === null) refuse(NOT_WORD);
	await checkInflatedSize(zip);
	const data = bytes.slice().buffer;
	const { value: html } = await mammoth.convertToHtml(
		// Mammoth reads `arrayBuffer` in a browser and `buffer` under Node, where the tests run.
		{ arrayBuffer: data, buffer: data } as unknown as { arrayBuffer: ArrayBuffer },
		{ convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })) }
	);
	const dropped: Dropped = { pictures: false, links: false };
	const markdown = htmlToMarkdown(html, dropped);
	let title: string | undefined;
	try {
		const core = await zip.file('docProps/core.xml')?.async('string');
		if (core) title = coreTitle(core);
	} catch {
		// the title property is a nicety
	}
	return { markdown, title, notes: notesOf(dropped) };
}

async function fromPdf(bytes: Uint8Array): Promise<Read> {
	if (!new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) refuse(BROKEN);
	const { getDocument } = await import('unpdf/pdfjs');
	// No WebAssembly, no fonts loaded into the page and no system fonts: words are all Kairan reads,
	// and the page's security policy allows nothing more.
	const task = getDocument({
		data: bytes.slice(),
		useWasm: false,
		useSystemFonts: false,
		disableFontFace: true,
		verbosity: 0
	});
	try {
		const pdf = await task.promise.catch((error: unknown) =>
			refuse((error as { name?: string }).name === 'PasswordException' ? LOCKED_PDF : BROKEN)
		);
		if (pdf.numPages > MAX_PDF_PAGES) refuse(TOO_LONG);
		let title: string | undefined;
		try {
			const found = ((await pdf.getMetadata()).info as { Title?: unknown }).Title;
			if (typeof found === 'string') title = found.slice(0, 1000);
		} catch {
			// the title property is a nicety
		}
		const pages: PdfItem[][] = [];
		let size = 0;
		for (let number = 1; number <= pdf.numPages; number++) {
			const page = await pdf.getPage(number);
			const items: PdfItem[] = [];
			for (const item of (await page.getTextContent()).items) {
				if (!('str' in item)) continue;
				const [, , c, d, x, y] = item.transform as number[];
				items.push({
					str: item.str,
					x: x ?? 0,
					y: y ?? 0,
					width: item.width,
					fontSize: Math.hypot(c ?? 0, d ?? 0),
					hasEOL: item.hasEOL
				});
				size += item.str.length;
			}
			page.cleanup();
			if (size > MAX_PDF_CHARACTERS) refuse(TOO_LONG);
			pages.push(items);
		}
		const text = pdfToMarkdown(pages);
		if (!text.ok) return refuse(text.problem === 'too-long' ? TOO_LONG : SCANNED_PDF);
		return { markdown: text.markdown, title, notes: ['pdf'] };
	} finally {
		await task.destroy().catch(() => {});
	}
}
