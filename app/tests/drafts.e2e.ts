import { expect, test, type Page, type TestInfo } from '@playwright/test';
import JSZip from 'jszip';

/**
 * Drafts of new documents (ADR-0017): what is typed saves itself, waits under "Your drafts", and goes
 * once the document is created; a file imports as such a draft, its title numbered when taken.
 */
const OWNER = { email: 'demo@kairan.test', password: 'demo-password' };

// The three projects share one database: every test makes its own titles. They start with "E2E",
// like every document the browser tests make, so the access tests leave them off the lists they check.
const unique = (info: TestInfo, what: string) =>
	`E2E ${what} ${info.project.name} ${Math.random().toString(36).slice(2, 8)}`;

async function signIn(page: Page, info: TestInfo) {
	const origin = new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;
	const response = await page.request.post('/signin?/password', {
		form: OWNER,
		headers: { origin }
	});
	expect(response.ok()).toBe(true);
}

async function newDocumentPage(page: Page) {
	await page.goto('/documents/new');
	await page.waitForLoadState('networkidle');
}

const saved = (page: Page) => page.getByRole('status').filter({ hasText: /^Saved$/ });
const drafts = (page: Page) =>
	page.getByRole('region', { name: 'Your drafts' }).getByRole('listitem');

/** A Word file holding the given paragraphs, with `title` as its title property. */
async function wordFile(title: string, paragraphs: string[]): Promise<Buffer> {
	const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
	const zip = new JSZip();
	zip.file(
		'[Content_Types].xml',
		'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
			'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
			'<Default Extension="xml" ContentType="application/xml"/>' +
			'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
	);
	zip.file(
		'_rels/.rels',
		'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
			'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
	);
	zip.file(
		'word/document.xml',
		`<?xml version="1.0"?><w:document ${w}><w:body>` +
			paragraphs.map((t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`).join('') +
			'</w:body></w:document>'
	);
	zip.file(
		'docProps/core.xml',
		'<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
			`xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title></cp:coreProperties>`
	);
	return Buffer.from(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}

/** A one-page PDF with one line per entry, and `title` as its title property when given. */
function pdfFile(title: string, lines: string[]): Buffer {
	const content = lines.map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 15} Td (${l}) Tj ET`).join('\n');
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
	return Buffer.from(out, 'latin1');
}

/** An import posts the file and the server makes the draft: on the busy shared test server that
 * can take longer than an assertion's usual 5 seconds. */
const IMPORTED = { timeout: 15_000 };

async function discard(page: Page, title: string) {
	await page.goto('/documents');
	await page.waitForLoadState('networkidle');
	page.once('dialog', (d) => void d.accept());
	await page.getByRole('button', { name: `Discard ${title}` }).click();
	await expect(drafts(page).filter({ hasText: title })).toHaveCount(0);
}

test.describe('TSK-74B8E4 what is typed on a new document saves itself as a draft', () => {
	test('it waits in Your drafts, opens again as it was, and creating the document removes it', async ({
		page
	}, info) => {
		const title = unique(info, 'Draft');
		await signIn(page, info);
		await newDocumentPage(page);
		await page.getByLabel('Title', { exact: true }).fill(title);
		await page
			.getByLabel('Markdown', { exact: true })
			.fill('1. Open the shop\n2. Count the till\n');
		await expect(saved(page)).toBeVisible();
		await expect(page).toHaveURL(/\/documents\/new\?draft=[0-9a-f-]{36}$/);

		await page.goto('/documents');
		const row = drafts(page).filter({ hasText: title });
		await expect(row).toContainText('Draft · saved');
		await row.getByRole('link').click();
		await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title);
		await expect(page.getByLabel('Markdown', { exact: true })).toHaveValue(
			'1. Open the shop\n2. Count the till\n'
		);

		await page.waitForLoadState('networkidle');
		await page
			.getByLabel('Markdown', { exact: true })
			.fill('1. Open the shop\n2. Count the till\n3. Lock up\n');
		await page.getByRole('button', { name: 'Create document' }).click();
		await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
		// Exactly: History beside the text also shows the step, as "3. Lock up".
		await expect(page.getByText('Lock up', { exact: true })).toBeVisible();

		await page.goto('/documents');
		await expect(page.getByRole('main').getByRole('link', { name: title })).toBeVisible();
		await expect(drafts(page).filter({ hasText: title })).toHaveCount(0);
	});

	test('leaving straight after typing still keeps it, and it can be discarded', async ({
		page
	}, info) => {
		const title = unique(info, 'Quick');
		await signIn(page, info);
		await newDocumentPage(page);
		await page.getByLabel('Title', { exact: true }).fill(title);
		await page.getByRole('link', { name: 'Close' }).click();
		await expect(page).toHaveURL(/\/documents$/);
		await expect(drafts(page).filter({ hasText: title })).toBeVisible();
		await discard(page, title);
	});

	test('clearing everything typed keeps nothing', async ({ page }, info) => {
		const title = unique(info, 'Cleared');
		await signIn(page, info);
		await newDocumentPage(page);
		await page.getByLabel('Title', { exact: true }).fill(title);
		await expect(saved(page)).toBeVisible();
		await page.getByLabel('Title', { exact: true }).fill('');
		await expect(page).toHaveURL(/\/documents\/new$/);
		await page.goto('/documents');
		await expect(drafts(page).filter({ hasText: title })).toHaveCount(0);
	});
});

test.describe('TSK-BD7756 TSK-7C6B81 importing a file', () => {
	async function importFile(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
		await page.goto('/documents');
		await page.waitForLoadState('networkidle');
		await page.getByRole('button', { name: 'Import', exact: true }).click();
		const sheet = page.locator('#import-sheet');
		await expect(sheet.getByRole('heading', { name: 'Import a file' })).toBeVisible();
		await sheet.locator('input[type="file"]').setInputFiles(file);
		await expect(sheet.getByText(file.name)).toBeVisible();
		return sheet;
	}

	test('a Markdown file opens as a draft with its title and text, the title numbered when taken', async ({
		page
	}, info) => {
		const title = unique(info, 'Imported');
		await signIn(page, info);
		const markdown = `# ${title}\n\n1. Ask the manager\n2. Book the days\n`;
		const file = { name: 'policy.md', mimeType: 'text/markdown', buffer: Buffer.from(markdown) };

		let sheet = await importFile(page, file);
		await sheet.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(page).toHaveURL(/\/documents\/new\?draft=[0-9a-f-]{36}$/, IMPORTED);
		await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title);
		await expect(page.getByLabel('Markdown', { exact: true })).toHaveValue(
			/1\. Ask the manager\n2\. Book the days/
		);
		await page.getByRole('link', { name: 'Close' }).click();
		await expect(drafts(page).filter({ hasText: title })).toContainText('Imported draft');

		// The same file again: its title is now taken by that draft, so it counts on.
		sheet = await importFile(page, file);
		await sheet.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(page).toHaveURL(/\/documents\/new\?draft=[0-9a-f-]{36}$/, IMPORTED);
		await expect(page.getByLabel('Title', { exact: true })).toHaveValue(`${title} 2.0`);

		await discard(page, `${title} 2.0`);
		await discard(page, title);
	});

	test('a Word file and a PDF are read in the browser, with no console or policy errors', async ({
		page
	}, info) => {
		// Policy refusals and script errors. A request cut short when the test moves on (Safari says
		// "Load failed") is not one: a reader that failed to load would fail the steps below.
		const problems: string[] = [];
		const cutShort = /^TypeError: (Load failed|Failed to fetch)/;
		const note = (text: string) => cutShort.test(text) || problems.push(text);
		page.on('console', (m) => m.type() === 'error' && note(m.text()));
		page.on('pageerror', (e) => note(e.message));
		await signIn(page, info);

		const wordTitle = unique(info, 'Word rota');
		let sheet = await importFile(page, {
			name: 'rota.docx',
			mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			buffer: await wordFile(wordTitle, ['Mondays: Ann', 'Tuesdays: Ben'])
		});
		await sheet.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(page).toHaveURL(/\/documents\/new\?draft=[0-9a-f-]{36}$/, IMPORTED);
		await expect(page.getByLabel('Title', { exact: true })).toHaveValue(wordTitle);
		await expect(page.getByLabel('Markdown', { exact: true })).toHaveValue(
			'Mondays: Ann\n\nTuesdays: Ben\n'
		);

		const pdfTitle = unique(info, 'PDF manual');
		sheet = await importFile(page, {
			name: 'manual.pdf',
			mimeType: 'application/pdf',
			buffer: pdfFile(pdfTitle, ['Check the exits.', 'Count everyone.'])
		});
		await sheet.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(page).toHaveURL(/\/documents\/new\?draft=[0-9a-f-]{36}$/, IMPORTED);
		await expect(page.getByLabel('Title', { exact: true })).toHaveValue(pdfTitle);
		await expect(page.getByLabel('Markdown', { exact: true })).toHaveValue(
			/Check the exits\.\s+Count everyone\./
		);
		await expect(page.getByText('PDFs keep their words but not always their layout')).toBeVisible();

		// A PDF with nothing in it is refused here, before anything is sent.
		sheet = await importFile(page, {
			name: 'empty.pdf',
			mimeType: 'application/pdf',
			buffer: pdfFile('', [])
		});
		await sheet.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(sheet.getByRole('alert')).toContainText('it may be a scan');
		await expect(page).toHaveURL(/\/documents$/);

		await discard(page, wordTitle);
		await discard(page, pdfTitle);
		expect(problems).toEqual([]);
	});

	test.describe('without JavaScript', () => {
		test.use({ javaScriptEnabled: false });

		test('a Word file is refused with a reason, as Kairan reads it in the browser', async ({
			page
		}, info) => {
			await signIn(page, info);
			await page.goto('/documents');
			await page.getByRole('button', { name: 'Import', exact: true }).click();
			const sheet = page.locator('#import-sheet');
			await sheet.locator('input[type="file"]').setInputFiles({
				name: 'rota.docx',
				mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
				buffer: await wordFile('Rota', ['Mondays'])
			});
			await sheet.getByRole('button', { name: 'Import', exact: true }).click();
			await expect(page.getByRole('alert')).toContainText('JavaScript is off');
		});
	});

	test('a file Kairan cannot read is refused in plain words, and one too big before it is sent', async ({
		page
	}, info) => {
		await signIn(page, info);
		let sheet = await importFile(page, {
			name: 'tool.exe',
			mimeType: 'application/octet-stream',
			buffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00])
		});
		await sheet.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(sheet.getByRole('alert')).toContainText('Kairan can import Word (.docx), PDF');
		await expect(page).toHaveURL(/\/documents$/);

		sheet = await importFile(page, {
			name: 'huge.txt',
			mimeType: 'text/plain',
			buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 'a')
		});
		await expect(sheet.getByRole('alert')).toContainText('This file is too big');
		await expect(sheet.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
	});
});
