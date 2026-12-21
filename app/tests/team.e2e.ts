import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { startTeam } from './start-team.ts';

const PASSWORD = 'correct horse battery';
const DEMO = { email: 'demo@kairan.test', password: 'demo-password' };
const VIEWER = { email: 'viewer@kairan.test', password: 'demo-password' };

// The three projects share one database and one address: every test makes its own names.
const unique = (info: TestInfo) => `${info.project.name}-${Math.random().toString(36).slice(2, 8)}`;

/** Straight to the password step: no email lookup, which is rate-limited. */
async function signInAs(page: Page, who: { email: string; password: string }) {
	const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost:4173').origin;
	const response = await page.request.post('/signin?/password', {
		form: who,
		headers: { origin }
	});
	expect(response.ok()).toBe(true);
}

/** A new account through the screen, ending where `to` (or the dashboard) says. Sign-ups are limited: few. */
async function signUp(page: Page, email: string, to?: string) {
	await page.goto(to ? `/signin?to=${encodeURIComponent(to)}` : '/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
}

/** The sidebar: on a laptop always there; on a phone a panel behind the Menu button. */
async function sidebar(page: Page) {
	const panel = page.locator('#app-sidebar');
	const menu = page.getByRole('button', { name: 'Menu' });
	await expect(panel).toHaveCount(1);
	if ((await menu.isVisible()) && !(await panel.evaluate((el) => el.matches(':popover-open')))) {
		await menu.click();
	}
	await expect(panel).toBeVisible();
	return panel;
}

async function closeSidebar(page: Page) {
	if (await page.getByRole('button', { name: 'Menu' }).isVisible()) {
		await page.keyboard.press('Escape');
		await expect(page.locator('#app-sidebar')).toBeHidden();
	}
}

test('TSK-3C608F TSK-A57FB4 an approved request starts a new team, and its owner manages roles and departments', async ({
	page
}, info) => {
	const email = `${unique(info)}@example.test`;
	await startTeam(page, { email, password: PASSWORD });
	await page.goto('/dashboard');

	const panel = await sidebar(page);
	await expect(panel.getByRole('link', { name: 'Team' })).toBeVisible();
	await panel.getByRole('link', { name: 'Team' }).click();
	await expect(page).toHaveURL(/\/team$/);
	const tabs = page.getByRole('navigation', { name: 'Team' });
	for (const name of ['Members', 'Roles', 'Departments'])
		await expect(tabs.getByRole('link', { name })).toBeVisible();
	const members = page.getByRole('region', { name: 'Members' });
	const you = members.getByRole('listitem').filter({ hasText: email });
	await expect(you.getByText('Owner', { exact: true })).toBeVisible();

	// Roles: a made role, then the built-in rule, then deleting the made one.
	await page.goto('/team/roles');
	// A form sent before the page's scripts are in comes back, if refused, without what was ticked.
	await page.waitForLoadState('networkidle');
	const role = `Checker ${unique(info)}`;
	const fresh = page.getByRole('form', { name: 'New role' });
	await fresh.getByLabel('Name').fill(role);
	await fresh.getByLabel('Edit documents').check();
	// The fifth permission is offered beside the others (ADR-0037).
	await expect(fresh.getByLabel('Override objections')).toBeVisible();
	await fresh.getByRole('button', { name: 'Create role' }).click();
	await expect(page.getByRole('heading', { name: role })).toBeVisible();

	const viewer = page.getByRole('form', { name: /Role viewer/i });
	await viewer.getByLabel('Edit documents').check();
	await viewer.getByRole('button', { name: 'Save role' }).click();
	await expect(viewer.getByRole('alert')).toContainText('can never be taken back');
	await viewer.getByLabel(/I understand/).check();
	await viewer.getByRole('button', { name: 'Save role' }).click();
	await expect(viewer.getByRole('status')).toHaveText('Saved.');
	await expect(viewer.getByLabel('Edit documents')).toBeDisabled();

	await page.getByRole('button', { name: `Delete ${role}` }).click();
	await expect(page.getByRole('heading', { name: role })).toHaveCount(0);

	// Departments: create, put the owner in it, delete.
	await page.goto('/team/departments');
	const department = `Ops ${unique(info)}`;
	await page.getByLabel('Name').fill(department);
	await page.getByRole('button', { name: 'Create department' }).click();
	const section = page.getByRole('region', { name: department });
	await expect(section).toBeVisible();
	await section.getByLabel('Add a member').selectOption({ label: email });
	await section.getByRole('button', { name: `Add to ${department}` }).click();
	await expect(section.getByRole('list').getByText(email, { exact: true })).toBeVisible();
	await section.getByRole('button', { name: `Delete ${department}` }).click();
	await expect(page.getByRole('region', { name: department })).toHaveCount(0);
});

test('TSK-5FB492 TSK-0610AC TSK-F90D18 an invite link brings a new person in; the owner changes their role and removes them', async ({
	page,
	browser
}, info) => {
	await signInAs(page, DEMO);
	await page.goto('/team');
	await page.getByLabel('Role they get').selectOption({ label: 'Viewer' });
	await page.getByRole('button', { name: 'Create invite link' }).click();
	const link = await page.getByLabel('Your invite link').inputValue();
	expect(link).toMatch(/\/invite\/[\w-]+$/);
	const path = new URL(link).pathname;

	const guest = await browser.newContext();
	const joiner = await guest.newPage();
	const email = `${unique(info)}@example.test`;
	try {
		await signUp(joiner, email, path);
		await expect(joiner).toHaveURL(new RegExp(`${path}$`));
		await joiner.getByRole('button', { name: /^Join / }).click();
		await expect(joiner).toHaveURL(/\/dashboard$/);
		const panel = await sidebar(joiner);
		await expect(panel.getByRole('link', { name: 'Dashboard' })).toBeVisible();
		await expect(panel.getByRole('link', { name: 'Team' })).toHaveCount(0);
		await closeSidebar(joiner);

		// The owner sets their role, then removes them.
		await page.goto('/team');
		const row = page.getByRole('listitem').filter({ hasText: email });
		await row.getByRole('combobox').selectOption({ label: 'Editor' });
		await row.getByRole('button', { name: 'Save role' }).click();
		await expect(row.getByRole('status')).toHaveText('Saved.');
		await row.getByText(`Remove ${email}`, { exact: true }).click();
		await row.getByRole('button', { name: /^Yes, remove/ }).click();
		await expect(page.getByRole('region', { name: 'Members' }).getByText(email)).toHaveCount(0);
	} finally {
		await guest.close();
	}
});

test('TSK-0610AC only the owner reaches /team; a signed-out visitor is sent to sign in', async ({
	page
}) => {
	await page.goto('/team');
	await expect(page).toHaveURL(/\/signin/);

	await signInAs(page, VIEWER);
	const response = await page.goto('/team');
	expect(response?.status()).toBe(404);
});
