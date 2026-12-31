import JSZip from 'jszip';
import pdfmake from 'pdfmake';
import { describe, expect, it } from 'vitest';
import { stemOf } from '#lib/documents/import/notes.ts';
import {
	checkInflatedSize,
	MAX_INFLATED_BYTES,
	readInBrowser
} from '#lib/documents/import/read.ts';
import { IMPORT_ACCEPT, IMPORT_MAX_BYTES, importFile, type ImportInput } from './import.ts';

const enc = new TextEncoder();
const text = (name: string, body: string | Uint8Array, type = ''): ImportInput => ({
	name,
	type,
	bytes: typeof body === 'string' ? enc.encode(body) : body
});

async function ok(file: ImportInput) {
	const result = await importFile(file);
	if (!result.ok) throw new Error(`refused: ${result.problem}`);
	return result;
}
async function refused(file: ImportInput) {
	const result = await importFile(file);
	if (result.ok) throw new Error('expected a refusal');
	return result.problem;
}

/** What the import sheet does: read the file in the browser, then send its Markdown. */
async function viaBrowser(file: ImportInput) {
	const read = await readInBrowser(file.name, file.bytes);
	if (read === null) return importFile(file);
	if (!read.ok) return read;
	return importFile({
		name: `${stemOf(file.name)}.md`,
		type: 'text/markdown',
		bytes: enc.encode(read.markdown),
		read: { from: read.from, title: read.title ?? '', notes: read.notes }
	});
}
async function okInBrowser(file: ImportInput) {
	const result = await viaBrowser(file);
	if (!result.ok) throw new Error(`refused: ${result.problem}`);
	return result;
}
async function refusedInBrowser(file: ImportInput) {
	const result = await viaBrowser(file);
	if (result.ok) throw new Error('expected a refusal');
	return result.problem;
}
/** How long reading a file takes, in milliseconds, and what came of it. */
async function timed(file: ImportInput) {
	const started = performance.now();
	const result = await viaBrowser(file);
	return { ms: performance.now() - started, result };
}

async function docx(bodyXml: string, title?: string, extra: Record<string, string> = {}) {
	const zip = new JSZip();
	zip.file(
		'[Content_Types].xml',
		'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
			'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
			'<Default Extension="xml" ContentType="application/xml"/>' +
			'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
			'<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
			'</Types>'
	);
	zip.file(
		'_rels/.rels',
		'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
			'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
	);
	zip.file(
		'word/_rels/document.xml.rels',
		'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
			'<Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/a" TargetMode="External"/>' +
			'<Relationship Id="rIdBad" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>' +
			'</Relationships>'
	);
	zip.file(
		'word/styles.xml',
		'<?xml version="1.0"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
			'<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>' +
			'<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>' +
			'</w:styles>'
	);
	zip.file(
		'word/document.xml',
		'<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
			'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>' +
			bodyXml +
			'</w:body></w:document>'
	);
	if (title !== undefined) {
		zip.file(
			'docProps/core.xml',
			'<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
				`xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title></cp:coreProperties>`
		);
	}
	for (const [path, body] of Object.entries(extra)) zip.file(path, body);
	return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
const p = (t: string, style?: string) =>
	`<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;

/** A one-page PDF with the given lines, each at its own height. */
function pdf(lines: { text: string; y: number }[], title?: string): Uint8Array {
	const content = lines
		.map((l) => `BT /F1 12 Tf 72 ${l.y} Td (${l.text.replace(/[\\()]/g, '\\$&')}) Tj ET`)
		.join('\n');
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
		`<< ${title ? `/Title (${title})` : ''} >>`
	];
	let out = '%PDF-1.4\n';
	const offsets: number[] = [];
	objects.forEach((o, i) => {
		offsets.push(out.length);
		out += `${i + 1} 0 obj\n${o}\nendobj\n`;
	});
	const xref = out.length;
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
	out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return enc.encode(out);
}

describe('importFile: Markdown and text', () => {
	it('takes the title from the first level-1 heading and removes it', async () => {
		const r = await ok(
			text('whatever.md', '# Fire drill\n\nWalk out.\n\n## Steps\n\n- one\n  - nested\n')
		);
		expect(r.title).toBe('Fire drill');
		expect(r.markdown).toBe('Walk out.\n\n## Steps\n\n- one\n  - nested\n');
		expect(r.notes).toEqual([]);
	});

	it('falls back to the file name, and strips a BOM and CRLF', async () => {
		const r = await ok(
			text('Opening_checklist.txt', '\ufeffOpen the doors.\r\nTurn on lights.\r\n')
		);
		expect(r.title).toBe('Opening checklist');
		expect(r.markdown).toBe('Open the doors.\nTurn on lights.\n');
	});

	it('uses a cleaned file name when the heading is not a valid title', async () => {
		const r = await ok(text('plan.md', '# What? Why: now\n\nBody\n'));
		expect(r.title).toBe('plan');
		expect(r.markdown).toContain('# What? Why: now');
	});

	it('uses "Imported document" when nothing else works', async () => {
		const r = await ok(text('CON.txt', 'hello'));
		expect(r.title).toBe('Imported document');
	});

	it('refuses bytes that are not UTF-8, and binary files', async () => {
		expect(await refused(text('a.txt', new Uint8Array([0x68, 0xe9, 0x6c, 0x6c, 0x6f])))).toMatch(
			/UTF-8/
		);
		expect(await refused(text('a.txt', new Uint8Array([0x61, 0, 0x62])))).toMatch(/not text/);
		expect(await refused(text('a.md', new Uint8Array([0x50, 0x4b, 3, 4, 1, 2])))).toMatch(
			/not what its name/
		);
	});
});

describe('importFile: the server never opens Word files, PDFs or web pages', () => {
	it('asks for JavaScript when one arrives unread, without opening it', async () => {
		const big = new JSZip();
		big.file('word/document.xml', '0'.repeat(60 * 1024 * 1024));
		const bomb = await big.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
		for (const file of [
			text('bomb.docx', bomb),
			text('a.pdf', pdf([{ text: 'Hello', y: 700 }])),
			text('page.html', '<p>Hello</p>'),
			text('PAGE.HTM', '<p>Hello</p>')
		]) {
			expect(await refused(file)).toMatch(/in your browser, and JavaScript is off/);
		}
		expect(await refused(text('a.doc', 'x'))).toMatch(/Save it as \.docx/);
	});

	it('checks what the browser sent like any other Markdown, and trusts none of its claims', async () => {
		const sent = (name: string, body: string | Uint8Array, from: string, notes: string[] = []) => ({
			...text(name, body),
			read: { from, title: '', notes }
		});
		// Only the notes it knows, in its own words.
		const r = await ok(sent('Rota.md', 'Words', 'docx', ['links', '<b>made up</b>', 'pictures']));
		expect(r.notes).toEqual([
			'Pictures were left out: Kairan documents hold text.',
			'Some links were kept as plain words because they were not web or email addresses.'
		]);
		expect((await ok(sent('Rota.md', 'Words', 'pdf'))).notes[0]).toMatch(/layout/);
		// A file that is not the Markdown the browser makes.
		expect(await refused(sent('Rota.md', 'Words', 'exe'))).toMatch(/could not read/);
		expect(await refused(sent('Rota.docx', 'Words', 'docx'))).toMatch(/could not read/);
		expect(await refused(sent('Rota.md', await docx(p('x')), 'docx'))).toMatch(/not what its name/);
		expect(await refused(sent('Rota.md', new Uint8Array([0x68, 0xe9]), 'html'))).toMatch(/UTF-8/);
	});

	it('takes a title property only when it is a valid title', async () => {
		const titled = (title: string) => ({
			...text('Fallback.md', 'Words'),
			read: { from: 'pdf', title, notes: [] }
		});
		expect((await ok(titled('Safety *manual*'))).title).toBe('Safety manual');
		expect((await ok(titled('a/b'))).title).toBe('Fallback');
		expect((await ok(titled('x'.repeat(5000)))).title).toBe('Fallback');
	});
});

describe('reading in the browser: web pages', () => {
	const html = `<!doctype html><html><head><title>Page title</title><style>p{}</style><script>alert(1)</script></head>
<body><!-- hidden --><h1>Onboarding</h1><p>Hello <strong>bold</strong> and <em>soft</em> with a
<a href="https://example.com/x">link</a> and a <a href="javascript:alert(1)">bad link</a>.</p>
<h2>Steps</h2><ul><li>One<ul><li>Nested</li></ul></li><li>Two</li></ul><ol><li>First</li><li>Second</li></ol>
<table><tr><th>Name</th><th>Role</th></tr><tr><td>Ann</td><td>Lead | boss</td></tr></table>
<img src="a.png" alt="pic"><iframe src="https://evil.example"></iframe><form><input name=x><button>Go</button></form>
<p>a &lt;b&gt; tag</p></body></html>`;

	it('converts to Markdown and notes what it dropped', async () => {
		const r = await okInBrowser(text('page.html', html, 'text/html'));
		expect(r.title).toBe('Onboarding');
		const md = r.markdown;
		expect(md).toContain('**bold**');
		expect(md).toContain('*soft*');
		expect(md).toContain('[link](https://example.com/x)');
		expect(md).toContain('bad link');
		expect(md).not.toMatch(/javascript:/);
		expect(md).toContain('## Steps');
		expect(md).toMatch(/^- One\n {2}- Nested\n- Two$/m);
		expect(md).toMatch(/^1\. First\n2\. Second$/m);
		expect(md).toContain('| Name | Role |');
		expect(md).toContain('| --- | --- |');
		expect(md).toContain('Lead \\| boss');
		expect(md).not.toMatch(/alert|hidden|evil|Go|<script|<img|<iframe/);
		expect(md).toContain('a \\<b> tag');
		expect(r.notes).toContain('Pictures were left out: Kairan documents hold text.');
		expect(r.notes.join(' ')).toMatch(/links/);
	});

	it('uses the page title when there is no heading', async () => {
		const r = await okInBrowser(text('x.htm', '<title>Safety &amp; you</title><p>Body</p>'));
		expect(r.title).toBe('Safety & you');
		expect(r.markdown).toBe('Body\n');
	});

	it('keeps quotes, code, numbered lists and tables with spans and captions', async () => {
		const r = await okInBrowser(
			text(
				'x.html',
				'<blockquote><p>One</p><p>Two</p></blockquote><p>Run <code>a`b</code> and <code> spaced </code></p>' +
					'<ol start="3"><li>Three</li><li>Four</li></ol>' +
					'<table><caption>Rota</caption><thead><tr><th colspan="2">Who</th></tr></thead>' +
					'<tbody><tr><td>Ann</td><td><p>Mon</p><p>Tue</p></td></tr></tbody></table>'
			)
		);
		expect(r.markdown).toContain('> One\n> \n> Two');
		expect(r.markdown).toContain('Run ``a`b`` and `spaced`');
		expect(r.markdown).toMatch(/^3\. Three\n4\. Four$/m);
		expect(r.markdown).toContain('Rota\n\n| Who |  |\n| --- | --- |\n| Ann | Mon Tue |');
	});

	it('turns a table inside a table into the words of its cell', async () => {
		const r = await okInBrowser(
			text(
				'x.html',
				'<table><tr><td>Outer</td><td><table><tr><td>in 1</td><td>in 2</td></tr></table></td></tr></table>'
			)
		);
		expect(r.markdown).toContain('| Outer | in 1 in 2 |');
	});

	// The attacks below took minutes or hours before (the security review of 2026-12-16).
	it('reads deeply nested tables in linear time', async () => {
		// Depth 12 took 15 seconds before; 14 is as deep as the depth limit allows.
		const depth = 14;
		const html = '<table><tr><td>'.repeat(depth) + 'x' + '</td></tr></table>'.repeat(depth);
		const { ms, result } = await timed(text('n.html', html));
		expect(ms).toBeLessThan(3000);
		expect(result.ok ? result.markdown : result.problem).toContain('x');
	});

	it('refuses HTML nested deeper than a document ever is', async () => {
		const html = '<div>'.repeat(200) + 'deep' + '</div>'.repeat(200);
		expect(await refusedInBrowser(text('deep.html', html))).toMatch(/too many layers/);
	});

	it('finds the title without slowing down on unclosed tags', async () => {
		for (const html of [
			'<p>x</p>' + '<title>'.repeat(100_000),
			'<title>' + '['.repeat(100_000) + '</title><p>x</p>',
			'<p>x</p>' + '<title '.repeat(100_000)
		]) {
			const { ms, result } = await timed(text('a.html', html));
			expect(ms).toBeLessThan(3000);
			expect(result.ok).toBe(true);
		}
	});

	it('does not slow down on long runs inside quotes, code and list items', async () => {
		const runs = [
			`<blockquote><pre>${'\n'.repeat(200_000)}x</pre>y</blockquote>`,
			`<p><code> ${'a'.repeat(200_000)}</code></p>`,
			`<ul><li><pre>${'\n'.repeat(200_000)}x</pre>y</li></ul>`,
			`<table><tr><td><pre>${' '.repeat(200_000)}x</pre></td></tr></table>`
		];
		for (const html of runs) {
			const { ms } = await timed(text('a.html', html));
			expect(ms).toBeLessThan(3000);
		}
	});

	// The next two build large pages, and GitHub's two-core machine, reading four test files at once,
	// has taken up to 14 times as long as a laptop over them: 4.5 and 6.4 seconds. Their limit is set
	// against the attack instead, which still fails it by far.
	it('refuses a table that would grow far past what it holds', async () => {
		const wide = '<td colspan="100"></td>'.repeat(200);
		const html = `<table><tr>${wide}</tr>${'<tr></tr>'.repeat(20_000)}</table>`;
		const { ms, result } = await timed(text('wide.html', html));
		expect(ms).toBeLessThan(20_000);
		expect(result.ok ? '' : result.problem).toMatch(/too many layers|too long/);
	});

	it('refuses a table whose rows times columns pass what it may hold, before writing it', async () => {
		// As wide as a table may be, and empty, so the rows it would write stay under every other
		// limit of the reading: only the count of rows times columns refuses it. (The server's own
		// length limit would refuse it later, so the browser's answer is checked on its own.)
		const row = `<tr>${'<td></td>'.repeat(100)}</tr>`;
		const read = await readInBrowser(
			'long.html',
			enc.encode(`<table>${row.repeat(2_600)}</table>`)
		);
		expect(read?.ok === false ? read.problem : '').toMatch(/too long/);
	});

	it('numbers a long list in linear time', async () => {
		// Numbering each item by searching its list again, as Turndown does, took 37 seconds on a
		// laptop for these 100,000 items. Counting each list once takes about 1.3.
		const html = `<ol>${'<li>i</li>'.repeat(100_000)}</ol>`;
		const { ms, result } = await timed(text('list.html', html));
		expect(ms).toBeLessThan(20_000);
		expect(result.ok ? '' : result.problem).toMatch(/too long/);
	});
});

describe('reading in the browser: Word', () => {
	const body =
		p('Quarterly review', 'Heading1') +
		p('Intro text.') +
		p('Goals', 'Heading2') +
		'<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Bold</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> italic </w:t></w:r>' +
		'<w:hyperlink r:id="rIdLink"><w:r><w:t>good</w:t></w:r></w:hyperlink><w:r><w:t xml:space="preserve"> </w:t></w:r>' +
		'<w:hyperlink r:id="rIdBad"><w:r><w:t>bad</w:t></w:r></w:hyperlink></w:p>' +
		'<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr>' +
		'<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
		p('End.');

	it('keeps headings, emphasis, links and tables, and takes the title from the first heading', async () => {
		const r = await okInBrowser(text('review.docx', await docx(body, 'Core title')));
		expect(r.title).toBe('Quarterly review');
		expect(r.markdown).toContain('Intro text.');
		expect(r.markdown).toContain('## Goals');
		expect(r.markdown).toContain('**Bold**');
		expect(r.markdown).toContain('*italic*');
		expect(r.markdown).toContain('[good](https://example.com/a)');
		expect(r.markdown).not.toMatch(/javascript/);
		expect(r.markdown).toContain('| A | B |');
		expect(r.markdown).toContain('| 1 | 2 |');
	});

	it('uses the core title property, then the file name', async () => {
		const withTitle = await okInBrowser(
			text('x.docx', await docx(p('Just text'), 'From properties'))
		);
		expect(withTitle.title).toBe('From properties');
		const without = await okInBrowser(text('Team rota.docx', await docx(p('Just text'))));
		expect(without.title).toBe('Team rota');
	});

	it('keeps nested lists', async () => {
		const item = (t: string, level: number) =>
			`<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`;
		const numbering =
			'<?xml version="1.0"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
			'<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>' +
			'<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
		const bytes = await docx(item('Top', 0) + item('Child', 1) + item('Next', 0), undefined, {
			'word/numbering.xml': numbering
		});
		const r = await okInBrowser(text('list.docx', bytes));
		expect(r.markdown).toMatch(/^- Top\n {2}- Child\n- Next$/m);
	});

	it('notes pictures that were left out', async () => {
		const png =
			'<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
			'<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
			'<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
		const zip = await JSZip.loadAsync(await docx(p('Text') + png));
		zip.file(
			'word/_rels/document.xml.rels',
			'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
				'<Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/a.png"/></Relationships>'
		);
		zip.file('word/media/a.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
		const r = await okInBrowser(
			text('pic.docx', await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }))
		);
		expect(r.markdown).toContain('Text');
		expect(r.notes).toContain('Pictures were left out: Kairan documents hold text.');
	});

	it('refuses a fake .docx, a password-protected file and a zip without a document', async () => {
		expect(await refusedInBrowser(text('a.docx', 'just words'))).toMatch(/could not read/);
		const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
		expect(await refusedInBrowser(text('a.docx', ole))).toMatch(/password/);
		const zip = new JSZip();
		zip.file('xl/workbook.xml', '<x/>');
		const bytes = await zip.generateAsync({ type: 'uint8array' });
		expect(await refusedInBrowser(text('a.docx', bytes))).toMatch(/not look like a Word/);
	});
	it('refuses a Word zip bomb before inflating more than a fixed amount (TSK-7C6B81)', async () => {
		const zip = new JSZip();
		zip.file('word/document.xml', new Uint8Array(MAX_INFLATED_BYTES * 2).fill(32));
		const bomb = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
		expect(bomb.length).toBeLessThan(IMPORT_MAX_BYTES);
		const { ms, result } = await timed(text('bomb.docx', bomb));
		expect(result.ok).toBe(false);
		expect(result.ok ? '' : result.problem).toMatch(/too long for one document/);
		expect(ms).toBeLessThan(10_000);
	});

	it('inflates no more than the limit and one block of a zip bomb (TSK-7C6B81)', async () => {
		const zip = new JSZip();
		zip.file('word/document.xml', new Uint8Array(MAX_INFLATED_BYTES * 3).fill(32));
		const bomb = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
		const counted = { bytes: 0 };
		await expect(checkInflatedSize(await JSZip.loadAsync(bomb), counted)).rejects.toThrow(
			/too long for one document/
		);
		// Stopped as soon as the count passed the limit, not after inflating all of it.
		expect(counted.bytes).toBeGreaterThan(MAX_INFLATED_BYTES);
		expect(counted.bytes).toBeLessThanOrEqual(MAX_INFLATED_BYTES + 1024 * 1024);
	});
});

describe('reading in the browser: PDF', () => {
	it('extracts paragraphs, bullets and numbered lines, and takes the title from metadata', async () => {
		const bytes = pdf(
			[
				{ text: 'The first paragraph runs over', y: 720 },
				{ text: 'two lines of text.', y: 705 },
				{ text: 'A second paragraph after a gap.', y: 660 },
				{ text: '- Bullet one', y: 630 },
				{ text: '- Bullet two', y: 615 },
				{ text: '1. Step one', y: 590 },
				{ text: '2) Step two', y: 575 }
			],
			'Safety manual'
		);
		const r = await okInBrowser(text('scan.pdf', bytes, 'application/pdf'));
		expect(r.title).toBe('Safety manual');
		expect(r.markdown).toContain('The first paragraph runs over two lines of text.\n\n');
		expect(r.markdown).toContain('A second paragraph after a gap.');
		expect(r.markdown).toContain('- Bullet one\n- Bullet two');
		expect(r.markdown).toContain('1. Step one\n2. Step two');
		expect(r.notes[0]).toMatch(/layout/);
	});

	it('uses the file name without metadata, and escapes Markdown characters', async () => {
		const r = await okInBrowser(text('Fire plan.pdf', pdf([{ text: '*not bold* <b>', y: 700 }])));
		expect(r.title).toBe('Fire plan');
		expect(r.markdown).toBe('\\*not bold\\* \\<b>\n');
	});

	it('refuses a fake .pdf, a PDF with no text, and a broken one', async () => {
		expect(await refusedInBrowser(text('a.pdf', 'hello'))).toMatch(/could not read/);
		expect(await refusedInBrowser(text('a.pdf', pdf([])))).toMatch(/may be a scan/);
		expect(await refusedInBrowser(text('a.pdf', '%PDF-1.4\nnot really'))).toMatch(/could not read/);
	});
	it('refuses a password-protected PDF (TSK-7C6B81)', async () => {
		pdfmake.addFonts({
			Courier: {
				normal: 'Courier',
				bold: 'Courier-Bold',
				italics: 'Courier-Oblique',
				bolditalics: 'Courier-BoldOblique'
			}
		});
		pdfmake.setLocalAccessPolicy((path) => path.startsWith('Courier'));
		pdfmake.setUrlAccessPolicy(() => false);
		const locked = await pdfmake
			.createPdf({
				content: 'Secret fire plan',
				defaultStyle: { font: 'Courier' },
				userPassword: 'open-sesame',
				ownerPassword: 'owner-secret'
			})
			.getBuffer();
		expect(
			await refusedInBrowser(text('locked.pdf', new Uint8Array(locked), 'application/pdf'))
		).toMatch(/password-protected/);
	});
});

describe('importFile: limits and types', () => {
	it('refuses an empty file, an unsupported type and a too-big upload', async () => {
		expect(await refused(text('a.md', ''))).toMatch(/empty/);
		expect(await refused(text('a.md', '   \n\n'))).toMatch(/no text/);
		expect(await refused(text('a.rtf', 'x', 'text/plain'))).toMatch(/Word \(\.docx\), PDF/);
		expect(await refused(text('noextension', 'x', 'text/markdown'))).toMatch(
			/Word \(\.docx\), PDF/
		);
		const big = new Uint8Array(IMPORT_MAX_BYTES + 1).fill(97);
		expect(await refused(text('a.txt', big))).toMatch(/too big/);
	});

	it('refuses a conversion that is too long rather than cutting it', async () => {
		const long = ('word '.repeat(40) + '\n\n').repeat(1500);
		expect(await refused(text('long.md', long))).toMatch(/too long for one document/);
		const many = Array.from({ length: 2100 }, (_, i) => `p${i}`).join('\n\n');
		expect(await refused(text('many.md', many))).toMatch(/too long for one document/);
	});

	// The attacks below took minutes before (the security review of 2026-12-16).
	it('does not slow down on long headings, titles or file names', async () => {
		const files = [
			text('a.md', '# a' + ' '.repeat(100_000) + 'x\n\nbody\n'),
			text('a.md', '# ' + ' #'.repeat(50_000) + 'x\n\nbody\n'),
			text('a' + ' .'.repeat(100_000) + 'b.md', 'body'),
			{ ...text('a.md', 'body'), read: { from: 'html', title: '['.repeat(100_000), notes: [] } }
		];
		for (const file of files) {
			const started = performance.now();
			const result = await importFile(file);
			expect(performance.now() - started).toBeLessThan(3000);
			expect(result.ok).toBe(true);
		}
	});

	it('does not slow down on headings built to make a pattern backtrack', async () => {
		// The second security review of 2026-12-16: 200 of these took 51 seconds through a pattern.
		const heading = '#' + ' '.repeat(995) + '\u2028x';
		const started = performance.now();
		const result = await importFile(text('a.md', Array(200).fill(heading).join('\n\n')));
		expect(performance.now() - started).toBeLessThan(1000);
		expect(result.ok).toBe(true);
	});

	it('takes the title from the first level-1 heading only, in either form', async () => {
		const title = async (body: string) => (await ok(text('Name.md', body))).title;
		expect(await title('# Rota ##\n\nWords')).toBe('Rota');
		expect(await title('#\tRota\n\nWords')).toBe('Rota');
		expect(await title('Rota\n====\n\nWords')).toBe('Rota');
		expect(await title('## Two\n\n# One\n\nWords')).toBe('One');
		// A first level-1 heading that cannot be a title: no later one is taken instead.
		expect(await title('# a/b\n\n# Second\n\nWords')).toBe('Name');
		expect(await title('Two\nlines\n===\n\n# Second\n\nWords')).toBe('Name');
	});

	it('lists what it accepts', () => {
		expect(IMPORT_ACCEPT).toContain('.docx');
		expect(IMPORT_ACCEPT).toContain('application/pdf');
	});
});
