import { expect, test } from '@playwright/test';
import {
	APPROVER,
	gatedDocument,
	OWNER,
	SEVERAL_PEOPLE,
	signInAs,
	submit,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * TSK-6B9F1C, TSK-56963D, TSK-2A0386: the email nobody picked up. On a computer the email goes to the outbox
 * page, and the page can run the job as if some minutes had passed. Each project has its own server and
 * database, but the demo people are in every test of a project, so each email is told apart by the document's
 * own title.
 */
test.describe('an email goes out when a question is not picked up', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('Ben asks Ana, and 16 minutes later she gets exactly one email, never a second', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { title, path } = await gatedDocument(page);
		const ben = await windowFor(browser, WRITER, info);
		const reason = 'Reason words that stay out of every email';
		try {
			await ben.goto(`${path}/edit`);
			await submit(ben, 'Second step', 'Second step, twice', reason, 'Send for');
			await expect(ben).toHaveURL(new RegExp(`${path}/activity$`));
		} finally {
			await ben.context().close();
		}

		await page.goto('/dev/outbox');
		await page.waitForLoadState('networkidle');
		const toAna = page
			.locator('[data-email]')
			.filter({ hasText: title })
			.filter({
				has: page.locator('[data-to]', { hasText: APPROVER })
			});
		// Just now: nobody has waited 15 minutes yet.
		await page.getByRole('button', { name: 'Run the email job now' }).click();
		await expect(page.getByRole('status')).toContainText('Ran now');
		await expect(toAna).toHaveCount(0);

		await page.getByLabel('As if this many minutes later').fill('16');
		await page.getByRole('button', { name: 'Run it as if later' }).click();
		await expect(page.getByRole('status')).toContainText('as if 16 minutes later');
		await expect(toAna).toHaveCount(1);
		await expect(toAna).toContainText('needs your answer');
		await expect(toAna).not.toContainText(reason);
		// One email may carry several things that wait for her: it links to each document.
		await expect(toAna).toContainText(path);
		await expect(toAna.getByRole('link', { name: 'Open the document' })).toBeVisible();

		// Again: that email is not sent twice.
		await page.getByLabel('As if this many minutes later').fill('16');
		await page.getByRole('button', { name: 'Run it as if later' }).click();
		await expect(page.getByRole('status')).toContainText('as if 16 minutes later');
		await expect(toAna).toHaveCount(1);
	});
});
