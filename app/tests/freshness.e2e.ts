import { expect, test } from '@playwright/test';
import { OWNER, signInAs } from './agreeing.ts';

/**
 * A step past its window, asked about (accounts/demo.ts), is confirmed on the Fresh page by the person asked
 * (TSK-82CBE9, ADR-0038). The demo asks its owner about the Board meeting notes, which nobody else reads.
 */
const BOARD = '/documents/00000000-0000-4000-8000-000000000106';

test.describe('TSK-82CBE9 freshness', () => {
	test('the asked person sees the steps past their time and confirms one, with a note, without script', async ({
		page
	}) => {
		await signInAs(page, OWNER);
		await page.goto(`${BOARD}/fresh`);
		await expect(page.getByRole('heading', { level: 1, name: 'Is it still right?' })).toBeVisible();
		const steps = page.getByRole('checkbox', {
			name: /Review the quarter|Agree the hiring budget|Keep these notes/
		});
		const before = await steps.count();
		expect(before).toBeGreaterThan(0);
		await expect(page.getByText(/You were asked on/).first()).toBeVisible();

		await steps.first().check();
		await page.getByLabel('A note for the record (optional)').fill('Read again at the meeting.');
		await page.getByRole('button', { name: 'Confirm the ticked steps are still right' }).click();
		await expect(page.getByRole('status')).toContainText('Confirmed');
		await expect(steps).toHaveCount(before - 1);

		// The owner may set the window; the time is saved.
		await page.getByLabel('Ask again after').selectOption('180');
		await page.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByRole('status')).toContainText('The time is saved');
	});

	test('a reader without the right sees the same page as for a missing document', async ({
		browser
	}, info) => {
		const context = await browser.newContext({ ...info.project.use });
		const other = await context.newPage();
		// The other team's owner: no test ever lets anyone outside the demo team read this document.
		await signInAs(other, 'other@kairan.test', info);
		const response = await other.goto(`${BOARD}/fresh`);
		expect(response?.status()).toBe(404);
		await context.close();
	});
});
