import { expect, test, type Page, type TestInfo } from '@playwright/test';

const OWNER = { email: 'demo@kairan.test', password: 'demo-password' };
const HOLIDAY = 'Holiday requests';

const originOf = (info: TestInfo) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

async function signIn(page: Page, info: TestInfo) {
	const response = await page.request.post('/signin?/password', {
		form: OWNER,
		headers: { origin: originOf(info) }
	});
	expect(response.ok()).toBe(true);
}

test('the documents list narrows as a title is typed, with and without script', async ({
	page,
	browser
}, info) => {
	await signIn(page, info);
	await page.goto('/documents');
	await page.waitForLoadState('networkidle');
	const search = page.getByRole('searchbox', { name: 'Search documents' });
	const rows = page.getByRole('main').getByRole('listitem');
	await search.fill('holiday');
	await expect(rows.filter({ hasText: HOLIDAY })).toBeVisible();
	await expect(rows.filter({ hasText: 'Expense claims' })).toHaveCount(0);
	await search.fill('nothing is called this');
	await expect(page.getByRole('status')).toHaveText(
		'No document is called “nothing is called this”.'
	);

	// Without script the form asks the page again, and it comes back narrowed.
	const context = await browser.newContext({
		baseURL: info.project.use.baseURL,
		javaScriptEnabled: false
	});
	const plain = await context.newPage();
	await signIn(plain, info);
	await plain.goto('/documents?q=holiday');
	await expect(
		plain.getByRole('main').getByRole('listitem').filter({ hasText: HOLIDAY })
	).toBeVisible();
	await expect(
		plain.getByRole('main').getByRole('listitem').filter({ hasText: 'Expense claims' })
	).toHaveCount(0);
	await context.close();
});

test('TSK-532B65 the download sheet asks the format and the style, and the file arrives', async ({
	page
}, info) => {
	await signIn(page, info);
	await page.goto('/documents');
	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: `Download ${HOLIDAY}` }).click();
	const sheet = page.locator('#download-sheet');
	await expect(sheet.getByRole('heading', { name: 'Download' })).toBeVisible();
	await expect(sheet.getByText(HOLIDAY)).toBeVisible();

	// Markdown is plain text: the style does not apply to it.
	const style = sheet.getByRole('switch', { name: 'Kairan style' });
	await sheet.getByRole('radio', { name: /^Markdown/ }).check();
	await expect(style).toBeDisabled();

	await sheet.getByRole('radio', { name: /^Word/ }).check();
	await expect(style).toBeEnabled();
	await expect(style).toHaveAttribute('aria-checked', 'true');
	await style.click();
	await expect(style).toHaveAttribute('aria-checked', 'false');
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		sheet.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	expect(file.suggestedFilename()).toBe(`${HOLIDAY}.docx`);
	expect(file.url()).toMatch(/\/download\?format=docx&look=plain$/);
	await expect(sheet).toBeHidden();
});
