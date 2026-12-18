import { expect, test } from '@playwright/test';
import {
	CHECKLIST,
	noSideways,
	OWNER,
	signInAs,
	untilShown,
	VIEWER,
	windowFor
} from './agreeing.ts';

/**
 * TSK-B808FA Selecting a line shows why it says that. The demo document "New starter checklist": the lead
 * changed "Meet at reception" to 9:30, after the approver agreed, the trainer objected and the owner (who
 * is reading) said nothing before the deadline. Only read here, never saved.
 */
const LINK = /^Why it says this: Meet at reception at 9:30$/;

test.describe('TSK-B808FA the record of one line', () => {
	test('a tap on a step shows its author, answers, silent answer and reason, nothing sideways', async ({
		page
	}) => {
		const problems: string[] = [];
		page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
		page.on('pageerror', (e) => problems.push(e.message));
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		await page.waitForLoadState('networkidle');
		await expect(page.getByRole('region', { name: 'Why it says this' })).toHaveCount(0);
		await page.getByRole('link', { name: LINK }).click();

		await expect(page).toHaveURL(/\?line=[0-9a-f-]{36}#line-record$/);
		const record = page.getByRole('region', { name: 'Why it says this' });
		await expect(record).toBeVisible();
		const entries = record
			.getByRole('list', { name: 'This line, oldest first' })
			.locator(':scope > li');
		// The practice checker (the default on a laptop) flags 9:30 against the 9:00 it replaces, and the line's
		// record says so, in two more entries that come a moment after the server starts.
		await untilShown(page, entries.nth(3));
		await expect(entries).toHaveCount(4);
		await expect(entries.nth(0)).toContainText('You wrote it when the document was made.');
		await expect(entries.nth(1)).toContainText('lead@kairan.test changed it.');
		await expect(entries.nth(1)).toContainText('Why: Reception opens at 9:30 now');
		await expect(entries.nth(2)).toContainText(
			'Kairan practice checker found a clash over it with another line.'
		);
		await expect(entries.nth(3)).toContainText(
			'Kairan practice checker asked a person to answer a clash over it.'
		);
		const answers = entries.nth(1).getByRole('list', { name: 'Answers' }).locator(':scope > li');
		await expect(answers).toHaveText([
			/^trainer@kairan\.test objected: The training room is only free until 10:00/,
			'approver@kairan.test agreed.',
			'You did not answer by the deadline, counted as agreeing.'
		]);
		expect(await noSideways(page)).toBeLessThanOrEqual(0);
		expect(problems).toEqual([]);

		await page.getByRole('link', { name: 'Close' }).click();
		await expect(page.getByRole('region', { name: 'Why it says this' })).toHaveCount(0);
	});

	test('works without script, and the same 404 for anyone who cannot read the document', async ({
		browser
	}, info) => {
		const owner = await windowFor(browser, OWNER, info, false);
		await owner.goto(CHECKLIST);
		await owner.getByRole('link', { name: LINK }).click();
		await expect(owner.getByRole('region', { name: 'Why it says this' })).toBeVisible();
		const line = new URL(owner.url()).search;
		await owner.context().close();

		const viewer = await windowFor(browser, VIEWER, info);
		const response = await viewer.goto(`${CHECKLIST}${line}`);
		expect(response?.status()).toBe(404);
		const missing = await viewer.goto('/documents/00000000-0000-4000-8000-0000000009ff' + line);
		expect(missing?.status()).toBe(404);
		await viewer.context().close();
	});

	test("a tap on the step's words, and Enter on its link, each open the record", async ({
		page
	}) => {
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		await page.waitForLoadState('networkidle');
		await page
			.getByRole('listitem')
			.filter({ hasText: 'Meet at reception at 9:30' })
			.first()
			.click({ position: { x: 20, y: 6 } });
		await expect(page).toHaveURL(/\?line=[0-9a-f-]{36}#line-record$/);
		await expect(page.getByRole('region', { name: 'Why it says this' })).toBeVisible();

		// Closing comes back to the line, not the top of the page.
		await page.getByRole('link', { name: 'Close' }).click();
		await expect(page).toHaveURL(/#line-[0-9a-f-]{36}$/);
		await expect(page.getByRole('region', { name: 'Why it says this' })).toHaveCount(0);

		await page.getByRole('link', { name: LINK }).focus();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('region', { name: 'Why it says this' })).toBeVisible();
		expect(await noSideways(page)).toBeLessThanOrEqual(0);
	});
});
