import { expect, test, type Page } from '@playwright/test';
import { send } from './agreeing.ts';

/**
 * TSK-692F6B, TSK-C027E4, TSK-A6EA78 (ADR-0044 rule 8): a person with no team signs up, writes a document of their
 * own (its text is official from the start: a solo document has nobody to agree with), turns on its public link,
 * reads it signed out, and turns it off, after which the link is a 404.
 */
const PASSWORD = 'correct horse battery';

async function signUp(page: Page, email: string) {
	await page.goto('/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
}

test('TSK-692F6B a solo owner shares a document by link, it reads signed out, and turning it off makes it a 404', async ({
	page,
	browser
}, info) => {
	const tag = `${info.project.name}-${Math.random().toString(36).slice(2, 8)}`;
	await signUp(page, `solo-${tag}@example.test`);

	const title = `Public link ${tag}`;
	const made = await send(page, '/documents/new?/create', {
		title,
		text: '## Start\n\n1. Count the till, then see [[Closing]].\n2. Lock the door\n'
	});
	const doc = /\/documents\/([0-9a-f-]{36})/.exec(
		`${made.headers()['location'] ?? ''} ${await made.text()}`
	);
	expect(doc, 'the answer names the new document').not.toBeNull();
	const id = doc![1]!;

	await page.goto(`/documents/${id}/link`);
	// Pressed before the page has loaded, a button can send its form twice on the iPhone browser.
	await page.waitForLoadState('networkidle');
	await expect(page.getByText('Anyone with this link can read this document')).toBeVisible();
	await expect(page.getByText('No link is on.')).toBeVisible();
	await page.getByRole('button', { name: 'Turn on the link' }).click();
	const field = page.getByLabel('Your link');
	await expect(field).toBeVisible();
	const link = await field.inputValue();
	expect(link).toMatch(/\/s\/[A-Za-z0-9_-]{43}$/);

	// Signed out, in a window of its own.
	const guest = await browser.newContext({ ...info.project.use, storageState: undefined });
	try {
		const reader = await guest.newPage();
		const response = await reader.goto(link);
		expect(response?.status()).toBe(200);
		expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
		expect(response?.headers()['referrer-policy']).toBe('no-referrer');
		expect(response?.headers()['cache-control']).toContain('no-store');
		await expect(reader.getByRole('heading', { level: 1, name: title })).toBeVisible();
		await expect(reader.getByText('Count the till')).toBeVisible();
		await expect(reader.getByText('Shared from Kairan, read-only.')).toBeVisible();
		// A [[link]] is plain words, not a link.
		await expect(reader.getByRole('link', { name: 'Closing' })).toHaveCount(0);
		await expect(reader.getByText('Closing')).toBeVisible();

		// A new link stops the first at once. The page is opened again, not reloaded: on iPhone a reload sends
		// "Turn on the link" again, which makes a link this test never sees, and its field could be read as the new one.
		await page.goto(`/documents/${id}/link`);
		await page.waitForLoadState('networkidle');
		await page.getByRole('button', { name: 'Make a new link' }).click();
		const second = await page.getByLabel('Your link').inputValue();
		expect(second).not.toBe(link);
		expect((await reader.goto(link))?.status()).toBe(404);
		// Let the error page's script settle: on iPhone the next visit could otherwise be cut short by this page's own
		// start-up ("interrupted by another navigation").
		await reader.waitForLoadState('networkidle');
		expect((await reader.goto(second))?.status()).toBe(200);

		// Turned off, it is a 404.
		await page.getByRole('button', { name: 'Turn off the link' }).click();
		await expect(page.getByText('No link is on.')).toBeVisible();
		expect((await reader.goto(second))?.status()).toBe(404);
	} finally {
		await guest.close();
	}
});
