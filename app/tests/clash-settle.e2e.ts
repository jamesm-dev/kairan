import { expect, test } from '@playwright/test';
import {
	APPROVER,
	found,
	gatedDocument,
	history,
	LEAD,
	OWNER,
	SEVERAL_PEOPLE,
	signInAs,
	submit,
	TWO_DOORS,
	untilShown,
	waiting,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * Two things that need more than one person and the checker's worker: a clash the checker found, which
 * both sides keep, is settled by the team owner (ADR-0032 rule 6), and a finished round leads to a wording
 * pass offered to editors, which opens their private draft and changes nothing official (TSK-E37F0A).
 * On a laptop the checker is the free practice one.
 */
test.describe('settling a stuck clash, and the wording pass', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('both keep their own, and the owner settles it with a reason everyone then sees', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page, TWO_DOORS);
		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'closes', 'closes within 24 hours', 'It must be quick', 'Send for');
			await expect(waiting(writer)).toBeVisible();
			await lead.goto(`${path}/edit`);
			await submit(
				lead,
				'back door when the shop closes',
				'back door when the shop closes within 48 hours',
				'Two days is fairer',
				'Send for'
			);
			await expect(waiting(lead)).toBeVisible();
			for (const p of [writer, lead]) {
				await p.goto(`${path}/activity`);
				await untilShown(p, found(p).first());
				await p.waitForLoadState('networkidle');
				await found(p).getByRole('button', { name: 'Keep mine' }).click();
				await expect(found(p)).toContainText('you keep your own words');
			}

			// Both kept theirs: it is up to the owner, who is told why it is theirs to settle.
			await page.goto(`${path}/activity`);
			await page.waitForLoadState('networkidle');
			await expect(found(page)).toContainText('It is up to you.');
			await found(page).getByText('Settle it', { exact: true }).click();
			await found(page)
				.getByLabel('Why? (optional)')
				.fill('The front door is the one that matters');
			await found(page).getByRole('button', { name: /^Use / }).first().click();
			await expect(page.getByText('Settled.')).toBeVisible();
			await expect(found(page)).toHaveCount(0);

			await lead.goto(`${path}/activity`);
			await expect(history(lead).first()).toContainText('settled a clash over a step');
			await expect(history(lead).first()).toContainText('The front door is the one that matters');
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});

	test('a finished round offers editors a wording pass, which opens their draft and changes nothing official', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		// A step with a double space and no capital: what the practice suggester tidies.
		const { path } = await gatedDocument(page, '## Start\n\n1. first  step\n2. Second step\n');
		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info);
		const approver = await windowFor(browser, APPROVER, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'Second step', 'Second step, twice', 'Once was not enough', 'Send for');
			await expect(waiting(writer)).toBeVisible();
			for (const p of [lead, approver]) {
				await p.goto(`${path}/activity`);
				await p.waitForLoadState('networkidle');
				await p.getByRole('button', { name: 'Agree', exact: true }).click();
			}
			await expect(approver.getByText('Nothing is waiting.')).toBeVisible();

			// The round is over and one change became official: the worker offers a pass.
			const pass = lead.locator('[data-pass]');
			await lead.goto(`${path}/activity`);
			await untilShown(lead, pass);
			await expect(pass).toContainText('A wording pass is ready');
			await expect(pass).toContainText('practice');
			await lead.waitForLoadState('networkidle');
			await pass.getByRole('button', { name: 'Take it as my draft' }).click();
			await expect(lead).toHaveURL(new RegExp(`${path}/edit$`));
			await expect(lead.getByLabel('Markdown', { exact: true })).toHaveValue(/1\. First step/);

			// The official text is as it was.
			await lead.goto(path);
			await expect(lead.getByRole('listitem').filter({ hasText: /^first\s+step/ })).toBeVisible();
			await expect(lead.getByRole('listitem').filter({ hasText: /^First step/ })).toHaveCount(0);
		} finally {
			for (const p of [writer, lead, approver]) await p.context().close();
		}
	});
});
