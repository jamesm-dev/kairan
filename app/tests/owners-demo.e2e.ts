import { expect, test } from '@playwright/test';
import { noSideways, OWNER, SEVERAL_PEOPLE, signInAs, windowFor } from './agreeing.ts';

/**
 * TSK-4A0F7A, TSK-95FD4C, TSK-82CBE9: the roadmap's Phase 4 demo. "This line was approved in December. Fay asks
 * to reopen it, sees why it says that, and gives her reason." Then the person asked confirms a step that
 * passed its time. All of it on the demo's own document "Visitor sign-in" (accounts/demo.ts), which no other
 * test reads: its line was changed in a December at least 30 days back, through a round the approvers answered.
 */
const VISITORS = '/documents/00000000-0000-4000-8000-000000000109';
const FAY = 'fay@kairan.test';

/** The year of that December, worked out as the demo does: the latest December whose 10th is 30 days back. */
function decemberYear(now = new Date()) {
	const limit = now.getTime() - 30 * 24 * 60 * 60 * 1000;
	const year = new Date(limit).getUTCFullYear();
	return Date.UTC(year, 11, 10) > limit ? year - 1 : year;
}

test.describe('TSK-4A0F7A the Phase 4 demo', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('Fay reads why a line from December says that, asks to reopen it, and the record shows her ask', async ({
		browser
	}, info) => {
		const fay = await windowFor(browser, FAY, info);
		try {
			await fay.goto(VISITORS);
			await fay.waitForLoadState('networkidle');
			await fay
				.getByRole('link', { name: /^Why it says this: Give every visitor a badge/ })
				.click();
			const record = fay.getByRole('region', { name: 'Why it says this' });
			await expect(record).toBeVisible();
			const line = new URL(fay.url()).search;

			// Who changed it, when (a December, a year back or more) and why, with what the approvers said.
			const entries = record
				.getByRole('list', { name: 'This line, oldest first' })
				.locator(':scope > li');
			// Fay is not the owner, so people show by their label in the team, not their address.
			const changed = entries.filter({ hasText: /Member \d+ changed it\./ });
			await expect(changed).toHaveCount(1);
			await expect(changed).toContainText('Why: Badges kept going home with visitors.');
			await expect(changed).toContainText(new RegExp(` Dec ${decemberYear()}`));
			await expect(
				changed.getByRole('list', { name: 'Answers' }).locator(':scope > li')
			).toHaveCount(3);

			// The owner reads the same entry with the address: the writer changed it.
			const owner = await windowFor(browser, OWNER, info);
			try {
				await owner.goto(`${VISITORS}${line}#line-record`);
				await expect(
					owner
						.getByRole('region', { name: 'Why it says this' })
						.getByText('writer@kairan.test changed it.')
				).toBeVisible();
			} finally {
				await owner.context().close();
			}

			await record.getByRole('link', { name: 'Ask to reopen' }).click();
			await expect(fay).toHaveURL(/\/reopen\?line=[0-9a-f-]{36}$/);
			await expect(fay.getByRole('heading', { level: 1 })).toHaveText('Ask to reopen a line');
			// The record comes before the question.
			const shown = await fay.getByRole('heading', { name: 'Why it says this' }).boundingBox();
			const form = await fay.getByLabel('Why should it change?').boundingBox();
			expect(shown!.y).toBeLessThan(form!.y);
			await expect(
				fay.getByRole('list', { name: 'This line, oldest first' }).locator(':scope > li')
			).toContainText([/wrote it when the document was made/, / changed it\./]);
			expect(await noSideways(fay)).toBeLessThanOrEqual(0);

			// The step's number and nearly its words stay: only an ending is added.
			await fay.waitForLoadState('networkidle');
			const words = fay.getByLabel('New words for this line');
			await words.fill(`${await words.inputValue()}, and write down the time`);
			await fay
				.getByLabel('Why should it change?')
				.fill('We could not tell who was still in the building.');
			await fay.getByRole('button', { name: 'Ask to reopen' }).click();
			await expect(fay).toHaveURL(new RegExp(`${VISITORS}/activity$`));
			await expect(fay.getByRole('list', { name: 'Waiting changes' })).toContainText(
				'We could not tell who was still in the building.'
			);

			// Her ask is now part of the line's record.
			await fay.goto(`${VISITORS}${line}#line-record`);
			const later = fay
				.getByRole('region', { name: 'Why it says this' })
				.getByRole('list', { name: 'This line, oldest first' })
				.locator(':scope > li');
			await expect(
				later.filter({ hasText: /reopened it, questioning what .* wrote\./ })
			).toHaveCount(1);
		} finally {
			await fay.context().close();
		}
	});

	test('the person asked confirms a step that passed its time, and its record says so', async ({
		page
	}) => {
		await signInAs(page, OWNER);
		await page.goto(`${VISITORS}/fresh`);
		await expect(page.getByRole('heading', { level: 1, name: 'Is it still right?' })).toBeVisible();
		const step = page.getByRole('checkbox', { name: /Walk visitors to their meeting/ });
		await expect(step).toHaveCount(1);
		await expect(page.getByText(/You were asked on/).first()).toBeVisible();
		const line = await step.getAttribute('value');
		expect(line).toMatch(/^[0-9a-f-]{36}$/);

		await step.check();
		await page.getByLabel('A note for the record (optional)').fill('Walked it through again.');
		await page.getByRole('button', { name: 'Confirm the ticked steps are still right' }).click();
		await expect(page.getByRole('status')).toContainText('Confirmed');
		await expect(step).toHaveCount(0);

		await page.goto(`${VISITORS}?line=${line}#line-record`);
		const entries = page
			.getByRole('region', { name: 'Why it says this' })
			.getByRole('list', { name: 'This line, oldest first' })
			.locator(':scope > li');
		const confirmed = entries.filter({ hasText: 'confirmed it is still right' });
		await expect(confirmed).toHaveCount(1);
		await expect(confirmed).toContainText('Walked it through again.');
	});
});
