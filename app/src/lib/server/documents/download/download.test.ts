import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { frontmatter } from '#lib/documents/files/frontmatter.ts';
import { contentDisposition } from '#lib/documents/files/names.ts';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import {
	addToDepartment,
	createDepartment,
	createInvite,
	createTeam,
	joinWithInvite,
	teamOverview
} from '#lib/server/team/index.ts';
import { downloadDocument, FORMATS, parseFormat, parseLook, type Download } from './index.ts';
import { buildPdfDefinition } from './pdf.ts';

const T0 = new Date('2026-12-15T09:00:00Z');
const at = (n: number) => new Date(T0.getTime() + n * 1000);
const ORIGIN = 'https://kairan.example';

const EXPENSES = [
	'## Expenses',
	'',
	'1. Photograph every receipt',
	'   1. Keep the paper copy',
	'   2. Scan it **twice**',
	'2. File the claim, see [[opening THE shop]], [[Payroll|the payroll team]] and [[Gone away]]',
	'',
	'`[[Opening the shop]]` stays as it is in code.',
	''
].join('\n');

const RAW = [
	'<script>alert(1)</script> and <img src=x onerror=boom>',
	'',
	'[home](/dashboard) and [bad](javascript:alert(1))',
	''
].join('\n');

/** A zip file's entries by name: stored or deflated, nothing else. */
function unzip(zip: Uint8Array): Map<string, Buffer> {
	const buf = Buffer.from(zip);
	const out = new Map<string, Buffer>();
	let end = buf.length - 22;
	while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
	expect(end).toBeGreaterThanOrEqual(0);
	let at = buf.readUInt32LE(end + 16);
	for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
		const method = buf.readUInt16LE(at + 10);
		const size = buf.readUInt32LE(at + 20);
		const nameLength = buf.readUInt16LE(at + 28);
		const extra = buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
		const local = buf.readUInt32LE(at + 42);
		const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
		const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
		const data = buf.subarray(start, start + size);
		out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
		at += 46 + nameLength + extra;
	}
	return out;
}

describe('TSK-2CC8CC TSK-190DEE TSK-CE66E5 TSK-CAE17B TSK-532B65 downloading a document', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let n = 0;
	const person = async () => {
		const made = await createAccount(
			db(),
			{
				email: `download${++n}@example.com`,
				password: 'correct horse battery',
				confirm: 'correct horse battery'
			},
			T0,
			`d-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	let w: Awaited<ReturnType<typeof build>>;
	async function build() {
		const owner = await person();
		const made = await createTeam(db(), owner, 'Download team', T0);
		if (!made.ok) throw new Error(made.problem);
		const roleId = async (name: string) =>
			(await teamOverview(db(), owner, T0))!.roles.find((r) => r.name === name)!.id;
		const join = async (roleName: string) => {
			const id = await person();
			const link = await createInvite(db(), owner, await roleId(roleName), T0);
			if (!link.ok) throw new Error(link.problem);
			const joined = await joinWithInvite(db(), id, link.token, T0);
			if (!joined.ok) throw new Error(joined.problem);
			return id;
		};
		const dept = async (name: string, roleName: string) => {
			const d = await createDepartment(db(), owner, { name, roleId: await roleId(roleName) }, T0);
			if (!d.ok) throw new Error(d.problem);
			return d.departmentId;
		};
		const make = async (who: string, title: string, text: string, departmentId: string | null) => {
			const m = await createDocument(
				db(),
				who,
				{ title, text, departmentIds: departmentId ? [departmentId] : [] },
				at(++n)
			);
			if (!m.ok) throw new Error(m.problem);
			return { id: m.id, at: at(n) };
		};
		const editor = await join('Editor');
		const reader = await join('Viewer');
		const hr = await dept('HR', 'Viewer');
		const finance = await dept('Finance', 'Editor');
		await addToDepartment(db(), owner, hr, reader, T0);
		await addToDepartment(db(), owner, finance, editor, T0);
		const shop = await make(editor, 'Opening the shop', '1. Unlock the door\n', null);
		const payroll = await make(editor, 'Payroll', '1. Run payroll\n', finance);
		const expenses = await make(editor, 'Expenses', EXPENSES, null);
		const raw = await make(editor, "Tom & Jerry's", RAW, null);
		return { owner, editor, reader, hr, shop, payroll, expenses, raw };
	}
	beforeAll(async () => {
		opened = await openLocal('memory://');
		w = await build();
	});
	afterAll(() => opened.close());

	const get = async (who: string, id: string, format: string | null, look: string | null = null) =>
		downloadDocument(db(), who, id, format, look, ORIGIN);
	const text = (d: Download | null) => {
		expect(d).not.toBeNull();
		expect(typeof d!.body).toBe('string');
		return d!.body as string;
	};

	describe('who may download', () => {
		it('gives nothing to someone who cannot read the document, as for a missing one', async () => {
			const outsider = await person();
			for (const format of ['md', 'html', 'pdf', 'docx']) {
				expect(await get(outsider, w.expenses.id, format)).toBeNull();
				expect(await get(w.reader, w.payroll.id, format)).toBeNull(); // another department's
			}
			expect(await get(w.reader, '00000000-0000-4000-8000-0000000000ff', 'md')).toBeNull();
			expect(await get(w.reader, 'not-an-id', 'md')).toBeNull();
			expect(await get(w.reader, w.expenses.id, 'md')).not.toBeNull();
		});

		it('gives nothing for a format that is not one of the four', async () => {
			for (const format of [null, '', 'txt', 'MD', 'zip', 'toString', '__proto__', 'md,html']) {
				expect(await get(w.owner, w.expenses.id, format)).toBeNull();
			}
		});

		it('reads the look as the house style unless it is plain', () => {
			expect(parseLook('plain')).toBe('plain');
			for (const look of ['kairan', '', 'Plain', null, undefined, 'x']) {
				expect(parseLook(look)).toBe('kairan');
			}
			expect(parseFormat('docx')).toBe('docx');
			expect(parseFormat('constructor')).toBeNull();
		});
	});

	describe('Markdown (TSK-2CC8CC)', () => {
		it('is the official text under Obsidian frontmatter, with links written as the reader may see them', async () => {
			const file = await get(w.reader, w.expenses.id, 'md');
			expect(file?.name).toBe('Expenses.md');
			expect(file?.type).toBe('text/markdown; charset=utf-8');
			const expected =
				frontmatter({
					title: 'Expenses',
					departments: [],
					updated: w.expenses.at.toISOString(),
					url: `${ORIGIN}/documents/${w.expenses.id}`
				}) +
				[
					'## Expenses',
					'',
					'1. Photograph every receipt',
					'   1. Keep the paper copy',
					'   2. Scan it **twice**',
					// Readable: the current title. Not readable, and not there: the words only.
					'2. File the claim, see [[Opening the shop]], the payroll team and Gone away',
					'',
					'`[[Opening the shop]]` stays as it is in code.',
					''
				].join('\n');
			expect(file?.body).toBe(expected);
			expect(file?.body).toMatch(/^---\ntitle: "Expenses"\ndepartments: \[\]\ntags: \[\]\n/);
		});

		it('names the departments and is the same whatever the look', async () => {
			const placed = await get(w.owner, w.payroll.id, 'md', 'plain');
			expect(text(placed)).toContain('departments: ["Finance"]\ntags: ["department/finance"]\n');
			expect(text(placed)).toBe(text(await get(w.owner, w.payroll.id, 'md', 'kairan')));
		});

		it('is a file name every system accepts', async () => {
			const file = await get(w.owner, w.raw.id, 'md');
			expect(file?.name).toBe("Tom & Jerry's.md");
			expect(contentDisposition(file!.name)).toMatch(/^attachment; filename="Tom & Jerry's\.md"/);
		});
	});

	describe('HTML (TSK-190DEE, TSK-532B65)', () => {
		it('is one self-contained page in the house style', async () => {
			const file = await get(w.reader, w.expenses.id, 'html', 'kairan');
			const html = text(file);
			expect(file?.name).toBe('Expenses.html');
			expect(file?.type).toBe('text/html; charset=utf-8');
			expect(html).toContain('<title>Expenses</title>');
			expect(html).toContain('<div class="md-body md-kairan">\n<h1>Expenses</h1>');
			expect(html).not.toContain('md-plain">');
			expect(html).toMatch(/\.md-kairan > ol > li::before/);
			expect(html).toMatch(/:root \{[^}]*--color-mint: #b8f5d0;/);
			expect(html).not.toContain('light-dark(');
			expect(html).not.toMatch(/<script/i);
			expect(html).toMatch(
				/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:;/
			);
			expect(html).toContain('data:font/woff2;base64,');
			// Nothing it loads from outside.
			expect(html).not.toMatch(/(src|href)="https?:[^"]*\.(css|js|woff2?)"/);
			expect(Buffer.byteLength(html)).toBeLessThan(300 * 1024);
		});

		it('in the plain look wraps the body in the plain class', async () => {
			const html = text(await get(w.reader, w.expenses.id, 'html', 'plain'));
			expect(html).toContain('<div class="md-body md-plain">');
			expect(html).not.toContain('class="md-body md-kairan"');
		});

		it('links only documents the reader can read, with absolute addresses', async () => {
			const html = text(await get(w.reader, w.expenses.id, 'html'));
			expect(html).toContain(
				`<a class="wikilink" href="${ORIGIN}/documents/${w.shop.id}">Opening the shop</a>`
			);
			expect(html).toContain('the payroll team');
			expect(html).not.toContain(w.payroll.id);
			expect(html).not.toContain('Gone away</a>');
			// The owner reads Payroll too.
			expect(text(await get(w.owner, w.expenses.id, 'html'))).toContain(
				`href="${ORIGIN}/documents/${w.payroll.id}">the payroll team</a>`
			);
		});

		it('shows raw HTML as text and keeps only safe links', async () => {
			const html = text(await get(w.owner, w.raw.id, 'html'));
			expect(html).not.toMatch(/<script/i);
			expect(html).not.toContain('<img');
			expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
			expect(html).toContain(`href="${ORIGIN}/dashboard"`);
			expect(html).not.toContain('href="javascript');
			// The title is escaped.
			expect(html).toContain('<title>Tom &amp; Jerry&#39;s</title>');
		});
	});

	describe('PDF (TSK-CE66E5)', () => {
		it('is a PDF, built without a browser', async () => {
			const file = await get(w.reader, w.expenses.id, 'pdf');
			expect(file?.name).toBe('Expenses.pdf');
			expect(file?.type).toBe(FORMATS.pdf.type);
			const bytes = Buffer.from(file!.body as Uint8Array);
			expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
			expect(bytes.subarray(-8).toString('latin1')).toContain('%%EOF');
			expect(bytes.toString('latin1')).toContain('/FontFile2'); // the fonts are embedded
		});

		const definition = (look: 'kairan' | 'plain') =>
			buildPdfDefinition({
				title: 'Expenses',
				markdown: EXPENSES,
				look,
				origin: ORIGIN,
				resolveLink: (t) =>
					t.toLowerCase() === 'opening the shop'
						? { href: `${ORIGIN}/documents/${w.shop.id}`, title: 'Opening the shop' }
						: null
			});

		it('holds the text, with numbered steps on mint squares and lettered sub-steps in the Kairan look', () => {
			const json = JSON.stringify(definition('kairan'));
			for (const words of ['Photograph every receipt', 'Keep the paper copy', 'Scan it', 'twice']) {
				expect(json).toContain(words);
			}
			expect(json).toContain('#b8f5d0');
			expect(json).toContain('"type":"lower-alpha"');
			expect(json).toContain('"font":"Display"');
			expect(json).toContain(`${ORIGIN}/documents/${w.shop.id}`);
			expect(json).toContain('the payroll team');
		});

		it('is plain in the plain look: ordinary numbers, no colour', () => {
			const json = JSON.stringify(definition('plain'));
			expect(json).toContain('Photograph every receipt');
			expect(json).not.toContain('#b8f5d0');
			expect(json).not.toContain('lower-alpha');
			expect(json).not.toContain('"font":"Display"');
			expect(json).not.toMatch(/"color":"#(?!000000|555|0b0b0b)/i);
			expect(json).toContain('"ol":');
		});

		it('draws every kind of block without failing', async () => {
			const everything = [
				'# One',
				'## Two',
				'#### Four',
				'',
				'Text with *italic*, **bold**, ~~strike~~, `code`, a [link](https://example.com), a line  ',
				'break, and ![an image](https://example.com/x.png).',
				'',
				'- [ ] open task',
				'- [x] done task',
				'',
				'- bullet',
				'  - nested bullet',
				'    1. numbered inside',
				'',
				'3. three',
				'4. four',
				'',
				'> quoted',
				'',
				'> [!warning] Careful',
				'> body text',
				'',
				'> [!tip]',
				'',
				'```js',
				'  let x = 1 < 2;',
				'```',
				'',
				'| a | b |',
				'|:--|--:|',
				'| 1 | 2 |',
				'',
				'---',
				'',
				'last'
			].join('\n');
			for (const look of ['kairan', 'plain'] as const) {
				const bytes = await (
					await import('./pdf.ts')
				).buildPdf({
					title: 'Everything',
					markdown: everything,
					look,
					origin: ORIGIN,
					resolveLink: () => null
				});
				expect(Buffer.from(bytes.subarray(0, 5)).toString('latin1')).toBe('%PDF-');
			}
		});

		it('draws each weight in its own font, whichever comes first', async () => {
			// Every weight of a variable font has the same name inside the file; if the PDF kept that
			// name, the first weight used would draw all the others.
			const { buildPdf } = await import('./pdf.ts');
			for (const markdown of ['plain, then **bold**', '**bold**, then plain']) {
				const bytes = await buildPdf({
					title: 'Weights',
					markdown: markdown + ', then *slanted* and ***both***',
					look: 'kairan',
					origin: ORIGIN,
					resolveLink: () => null
				});
				const fonts = new Set(
					Buffer.from(bytes)
						.toString('latin1')
						.match(/(?<=BaseFont \/[A-Z]{6}\+)[\w-]+/g)
				);
				for (const name of [
					'Inter-Regular',
					'Inter-SemiBold',
					'Inter-Italic',
					'Inter-SemiBoldItalic'
				]) {
					expect(fonts).toContain(name);
				}
			}
		});
	});

	describe('Word (TSK-CAE17B)', () => {
		it('is a zip holding the text, with lettered nested steps in the Kairan look', async () => {
			const file = await get(w.reader, w.expenses.id, 'docx', 'kairan');
			expect(file?.name).toBe('Expenses.docx');
			expect(file?.type).toBe(FORMATS.docx.type);
			const zip = unzip(file!.body as Uint8Array);
			const xml = zip.get('word/document.xml')!.toString('utf8');
			for (const words of ['Photograph every receipt', 'Keep the paper copy', 'Opening the shop']) {
				expect(xml).toContain(words);
			}
			expect(xml).toContain('w:val="Title"');
			expect(xml).toContain('w:val="Heading2"');
			expect(xml).toContain('<w:numPr>');
			const numbering = zip.get('word/numbering.xml')!.toString('utf8');
			expect(numbering).toContain('w:val="lowerLetter"');
			expect(zip.get('word/styles.xml')!.toString('utf8')).toContain('Space Grotesk');
			expect(zip.get('word/styles.xml')!.toString('utf8')).toContain('Inter');
		});

		it('links only what the reader may read, and is plain in the plain look', async () => {
			const file = await get(w.reader, w.expenses.id, 'docx', 'plain');
			const zip = unzip(file!.body as Uint8Array);
			const xml = zip.get('word/document.xml')!.toString('utf8');
			const rels = zip.get('word/_rels/document.xml.rels')!.toString('utf8');
			expect(rels).toContain(`${ORIGIN}/documents/${w.shop.id}`);
			expect(rels).not.toContain(w.payroll.id);
			expect(xml).toContain('the payroll team');
			expect(zip.get('word/numbering.xml')!.toString('utf8')).not.toContain('lowerLetter');
			expect(zip.get('word/styles.xml')!.toString('utf8')).not.toContain('Space Grotesk');
		});

		it('survives characters Word cannot hold', async () => {
			const bad = await makeBad();
			const file = await get(w.owner, bad, 'docx');
			expect(file).not.toBeNull();
			const xml = unzip(file!.body as Uint8Array)
				.get('word/document.xml')!
				.toString('utf8');
			expect([...xml].filter((c) => c < ' ' && !'\t\n\r'.includes(c))).toEqual([]);
		});
	});

	async function makeBad(): Promise<string> {
		const m = await createDocument(
			db(),
			w.editor,
			{ title: 'Bad bytes', text: 'a\u0001b \u0008 c\n', departmentIds: [] },
			at(++n)
		);
		if (!m.ok) throw new Error(m.problem);
		return m.id;
	}
});
