import { expect, test, type Page } from '@playwright/test';
import { CHECKLIST, OWNER, signInAs } from './agreeing.ts';
import { startTeam } from './start-team.ts';

/**
 * A choice made, or text typed, before a page's script starts is kept (src/lib/early-picks.ts). On a slow phone
 * the page is there before its script: a tick made then used to be undone when the script started, and Save sent
 * the old choice while the page said it was saved (a push lost account-notices.e2e.ts to it, 2026-12-23).
 *
 * Each test holds the page's scripts back for three seconds, picks while they wait, then lets them start.
 */
const HELD = 3_000;

/** Opens `path` with its scripts held back, so the page is there and not yet started. */
async function openBeforeScript(page: Page, path: string) {
	await page.route(/\/_app\/immutable\/.*\.js/, async (route) => {
		await new Promise((wait) => setTimeout(wait, HELD));
		await route.continue();
	});
	await page.goto(path, { waitUntil: 'domcontentloaded' });
}

/** Lets the held scripts through and waits until the page has started. */
async function letScriptStart(page: Page) {
	await page.waitForLoadState('networkidle');
	await page.unrouteAll({ behavior: 'wait' });
}

test('a notice choice ticked before the script starts is kept, and saved', async ({
	page
}, info) => {
	await startTeam(page, {
		email: `${info.project.name}-${Math.random().toString(36).slice(2, 8)}@example.test`,
		password: 'correct horse battery'
	});
	await page.waitForLoadState('networkidle');
	await openBeforeScript(page, '/account/notices');
	const main = page.getByRole('main');
	const daily = main
		.getByRole('group', { name: 'A change was sent in' })
		.getByRole('radio', { name: 'In the daily summary' });
	const email = main
		.getByRole('group', { name: 'A clash with your change' })
		.getByRole('checkbox', { name: /Email me/ });

	await daily.check();
	await email.uncheck();
	await letScriptStart(page);
	await expect(daily).toBeChecked();
	await expect(email).not.toBeChecked();

	await main.getByRole('button', { name: 'Save my choices' }).click();
	await expect(main.getByText('Your choices are saved.')).toBeVisible();
	await page.reload();
	await expect(daily).toBeChecked();
	await expect(email).not.toBeChecked();
});

test('a choice from a list and a reason typed before the script starts are kept', async ({
	page
}) => {
	// The demo owner's own settings page for the checklist. Nothing is saved: other tests share this document.
	await signInAs(page, OWNER);
	await openBeforeScript(page, `${CHECKLIST}/owner`);
	const owner = page.locator('#owner');
	const reason = page.locator('#owner-reason');
	const now = await owner.inputValue();
	const values = await owner
		.locator('option')
		.evaluateAll((all) => all.map((option) => (option as HTMLOptionElement).value));
	const other = values.find((value) => value !== now);
	expect(other, 'the list has a choice besides the current one').toBeDefined();

	await owner.selectOption(other!);
	await reason.fill('Picked while the page was still loading');
	await letScriptStart(page);
	await expect(owner).toHaveValue(other!);
	await expect(reason).toHaveValue('Picked while the page was still loading');
});
