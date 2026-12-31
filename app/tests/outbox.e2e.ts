import { expect, test } from '@playwright/test';
import {
	makeDepartment,
	makeDocument,
	OWNER,
	send,
	SEVERAL_PEOPLE,
	signInAs,
	submit,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * The one asked. No browser test signs in as the trainer, so no other test's open page picks up their notice
 * (which skips the email) before this test runs the job. Other tests sign the rest of the demo people in.
 */
const ASKED = 'trainer@kairan.test';

/**
 * TSK-6B9F1C, TSK-56963D, TSK-2A0386: the email nobody picked up. On a computer the email goes to the outbox
 * page, and the page can run the job as if some minutes had passed. Each project has its own server and
 * database, but the demo people are in every test of a project, so each email is told apart by the document's
 * own title, and the one asked is someone no other test signs in as.
 */
test.describe('an email goes out when a question is not picked up', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('Ben asks for an answer, and 16 minutes later the one asked gets exactly one email, never a second', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const department = await makeDepartment(page, [WRITER, ASKED]);
		const gate = { department: department.id, to: 'on' };
		expect((await send(page, '/team/departments?/gate', gate)).ok()).toBe(true);
		const { title, path } = await makeDocument(page, department.id);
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
		const toAsked = page
			.locator('[data-email]')
			.filter({ hasText: title })
			.filter({
				has: page.locator('[data-to]', { hasText: ASKED })
			});
		// Just now: nobody has waited 15 minutes yet.
		await page.getByRole('button', { name: 'Run the email job now' }).click();
		await expect(page.getByRole('status')).toContainText('Ran now');
		await expect(toAsked).toHaveCount(0);

		await page.getByLabel('As if this many minutes later').fill('16');
		await page.getByRole('button', { name: 'Run it as if later' }).click();
		await expect(page.getByRole('status')).toContainText('as if 16 minutes later');
		await expect(toAsked).toHaveCount(1);
		await expect(toAsked).toContainText('needs your answer');
		await expect(toAsked).not.toContainText(reason);
		// One email may carry several things that wait for them: it links to each document.
		await expect(toAsked).toContainText(path);
		await expect(toAsked.getByRole('link', { name: 'Open the document' })).toBeVisible();

		// Again: that email is not sent twice.
		await page.getByLabel('As if this many minutes later').fill('16');
		await page.getByRole('button', { name: 'Run it as if later' }).click();
		await expect(page.getByRole('status')).toContainText('as if 16 minutes later');
		await expect(toAsked).toHaveCount(1);
	});
});
