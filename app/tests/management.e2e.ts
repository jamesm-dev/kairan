import { expect, test, type Page } from '@playwright/test';

/**
 * The /management dashboard in the built test app, which reads the contract's fixture plan and keeps
 * its board in memory (playwright.config.ts). It is development only: the Netlify smoke test checks
 * that the published site answers 404.
 */
function watch(page: Page) {
	const problems: string[] = [];
	page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
	page.on('pageerror', (e) => problems.push(e.message));
	return problems;
}

const overflow = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('the dashboard opens with no console or policy errors and nothing running off the side', async ({
	page
}) => {
	const problems = watch(page);
	const response = await page.goto('/management');
	expect(response?.headers()['x-robots-tag']).toContain('noindex');
	await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
	await expect(page.getByRole('heading', { level: 2, name: 'Board' })).toBeVisible();
	await expect(page.getByRole('link', { name: /^Board/ })).toHaveAttribute('aria-current', 'page');

	// Five columns, Parked first. The counts depend on what other tests have done to the shared board.
	const headings = await page.getByRole('heading', { level: 3 }).allTextContents();
	expect(headings.map((h) => h.replace(/ — \d+$/, ''))).toEqual([
		'Parked',
		'Blocked',
		'In progress',
		'Next up',
		'Done'
	]);
	expect(await overflow(page)).toBe(0);
	await page.waitForLoadState('networkidle');
	expect(problems).toEqual([]);
});

test('every section opens from the sidebar', async ({ page }, testInfo) => {
	const problems = watch(page);
	await page.goto('/management');
	for (const [name, heading] of [
		['Specs', 'Specs'],
		['Team', 'Team'],
		['Status', 'Status']
	]) {
		await page.getByRole('link', { name: new RegExp(`^${name}`) }).click();
		await expect(page.getByRole('heading', { level: 2, name: heading })).toBeVisible();
		expect(await overflow(page), `${testInfo.project.name} ${name}`).toBe(0);
	}
	await expect(page.getByRole('heading', { level: 3, name: 'Needs attention' })).toBeVisible();
	await expect(
		page.getByText('No burndown, no velocity, no projected completion date.')
	).toBeVisible();
	await page.waitForLoadState('networkidle');
	expect(problems).toEqual([]);
});

test('a task is created, opened, moved and found again, and each write is read back', async ({
	page
}, testInfo) => {
	const problems = watch(page);
	const title = `Seed local data on ${testInfo.project.name}`;
	await page.goto('/management');
	// Controls only work once the page has loaded its script.
	await page.waitForLoadState('networkidle');

	await page.getByRole('button', { name: 'Create task' }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Create task' }).click();
	await expect(dialog.getByText('A task needs a title.')).toBeVisible();
	await expect(dialog.getByText('Pick the epic this belongs to.')).toBeVisible();
	await dialog.getByLabel('Title').fill(title);
	await dialog.getByLabel('Epic').selectOption({ label: 'Phase 0 — Beta Epic' });
	await dialog.getByRole('button', { name: 'Create task' }).click();
	await expect(dialog).toBeHidden();

	const card = page.getByRole('listitem').filter({ hasText: title });
	await expect(card).toContainText('ADH-');
	await card.getByRole('button', { name: `Open ${title}` }).click();
	await expect(page).toHaveURL(/\?task=ADH-/);
	await expect(page.getByRole('dialog')).toBeVisible();

	await page.getByRole('dialog').getByLabel('Status').selectOption('blocked');
	await expect(page.getByRole('status').filter({ hasText: 'Moved' })).toBeVisible();
	// Escape closes it, and focus goes back to the card.
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toBeHidden();
	await expect(page).not.toHaveURL(/task=/);
	await expect(
		page
			.locator('section[aria-labelledby="col-blocked"]')
			.getByRole('listitem')
			.filter({ hasText: title })
	).toBeVisible();

	// A search lives in the URL and narrows the board without hiding a column.
	await page.getByPlaceholder('Search title, epic, assignee, TSK-…').fill('Persist');
	await expect(page).toHaveURL(/q=Persist/);
	await expect(page.getByRole('button', { name: /^Clear 1 filter · showing 1 of/ })).toBeVisible();
	await expect(page.getByRole('heading', { level: 3 })).toHaveCount(5);
	await page.getByRole('button', { name: /^Clear 1 filter/ }).click();
	await expect(page).not.toHaveURL(/q=/);
	await page.waitForLoadState('networkidle');
	expect(problems).toEqual([]);
});

test.describe('on a laptop', () => {
	test('dragging a card records a status, and dragging it home clears the override', async ({
		page
	}, testInfo) => {
		test.skip(testInfo.project.name !== 'laptop', 'a pointer drag is a mouse gesture');
		await page.goto('/management');
		await page.waitForLoadState('networkidle');
		const column = (status: string) => page.locator(`section[aria-labelledby="col-${status}"]`);
		const inColumn = (status: string) =>
			column(status).getByRole('listitem').filter({ hasText: 'Test it' });
		// The drag events themselves: a real pointer drag in a short window scrolls the page under
		// the cursor, which tests the window and not the board.
		async function drag(to: string) {
			const data = await page.evaluateHandle(() => new DataTransfer());
			await page
				.getByRole('listitem')
				.filter({ hasText: 'Test it' })
				.dispatchEvent('dragstart', { dataTransfer: data });
			await column(to).dispatchEvent('dragover', { dataTransfer: data });
			await column(to).dispatchEvent('drop', { dataTransfer: data });
		}

		await drag('parked');
		await expect(inColumn('parked')).toContainText('parked');
		await expect(
			page.getByRole('status').filter({ hasText: 'Test it moved to Parked' })
		).toBeAttached();
		// Home is Next up: the override is cleared, not replaced by the opposite status.
		await drag('next-up');
		await expect(inColumn('next-up')).toBeVisible();
		await expect(inColumn('next-up')).not.toContainText('parked');
		await expect(inColumn('next-up')).not.toContainText('moved');
	});
});
