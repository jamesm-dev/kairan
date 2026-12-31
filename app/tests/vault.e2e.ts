import { readFileSync } from 'node:fs';
import { expect, test, type Download, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { OWNER, VIEWER, signInAs, windowFor } from './agreeing.ts';

/** TSK-873A32: a department, or the whole team, downloads as a zip that opens as an Obsidian vault. */

async function names(file: Download): Promise<string[]> {
	const path = await file.path();
	const zip = await JSZip.loadAsync(readFileSync(path));
	return Object.values(zip.files)
		.filter((f) => !f.dir)
		.map((f) => f.name);
}

async function openSheet(page: Page) {
	await page.goto('/documents');
	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: 'Download as an Obsidian vault' }).click();
	const sheet = page.locator('#vault-sheet');
	await expect(sheet.getByRole('heading', { name: 'Download as a vault' })).toBeVisible();
	return sheet;
}

test('TSK-873A32 the owner downloads the whole team as a vault zip, in folders', async ({
	page
}) => {
	await signInAs(page, OWNER);
	const sheet = await openSheet(page);
	await expect(sheet.getByRole('radio', { name: /^The whole team/ })).toBeChecked();
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		sheet.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	expect(file.suggestedFilename()).toMatch(/\.zip$/);
	expect(file.url()).toMatch(/\/documents\/vault\?department=$/);
	const found = await names(file);
	expect(found).toContain('HR/Holiday requests.md');
	expect(found).toContain('Shared/Expense claims.md');
	expect(found).toContain('Office opening hours.md');
	await expect(sheet).toBeHidden();
});

test('TSK-873A32 without script, a department downloads from the same form', async ({
	browser
}, info) => {
	const page = await windowFor(browser, VIEWER, info, false);
	await page.goto('/documents');
	// No script: the button opens the sheet by itself (popovertarget), and the form is a plain GET.
	await page.getByRole('button', { name: 'Download as an Obsidian vault' }).click();
	const sheet = page.locator('#vault-sheet');
	await expect(sheet.getByRole('heading', { name: 'Download as a vault' })).toBeVisible();
	await sheet.getByRole('radio', { name: /Sales/ }).check();
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		sheet.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	expect(file.suggestedFilename()).toBe('Sales.zip');
	const found = await names(file);
	expect(found).toContain('Price list.md');
	expect(found.some((n) => n.includes('Holiday requests'))).toBe(false);
	await page.context().close();
});

test('TSK-873A32 every refusal is the same 404, and signed out leads to sign-in', async ({
	page,
	browser
}, info) => {
	await signInAs(page, OWNER);
	await page.goto('/documents');
	const hr = await page
		.locator('#vault-sheet')
		.locator('label', { hasText: /\bHR\b/ })
		.locator('input')
		.inputValue();

	const viewer = await windowFor(browser, VIEWER, info);
	const words = async (path: string) => {
		const response = await viewer.request.get(path);
		return {
			status: response.status(),
			body: (await response.text()).replace(/"requestId":"[^"]*"/g, '')
		};
	};
	const wrong = await words('/documents/vault?department=nope');
	expect(wrong.status).toBe(404);
	// A department of the team the viewer is not in, and one that is not there at all.
	expect(await words(`/documents/vault?department=${hr}`)).toEqual(wrong);
	expect(await words('/documents/vault?department=00000000-0000-4000-8000-0000000000aa')).toEqual(
		wrong
	);
	await viewer.context().close();

	const out = await page.context().browser()!.newContext({ baseURL: info.project.use.baseURL });
	const response = await out.request.get('/documents/vault', { maxRedirects: 0 });
	expect([302, 303]).toContain(response.status());
	expect(response.headers()['location']).toContain('/signin');
	await out.close();
});
