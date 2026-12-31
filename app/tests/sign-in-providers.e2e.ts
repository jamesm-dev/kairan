import { expect, test, type Page, type TestInfo } from '@playwright/test';

/**
 * TSK-35B451, TSK-1D4EB6, TSK-5C104C, TSK-009456 (ADR-0045): Google and GitHub sign-in, played by the local
 * stand-in (no real provider is called): the buttons show, a new address gets a solo account and its recovery
 * codes, GitHub is connected on Account, and the person signs in through it. Needs the stand-in, so only where
 * Google's and GitHub's settings are unset (as `playwright.config.ts` starts its servers).
 */

// Every test makes its own email, as the others do: tests in one browser run side by side.
const PASSWORD = 'correct horse battery';
const emailFor = (info: TestInfo) =>
	`${info.project.name}-${Math.random().toString(36).slice(2, 10)}@example.test`;

/** The stand-in's page: which email to sign in as, and whether the provider has verified it. */
async function playProvider(page: Page, name: 'Google' | 'GitHub', email: string, verified = true) {
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Sign in with ${name}`);
	await page.getByLabel('Which email do you sign in as?').fill(email);
	const box = page.getByLabel(`${name} has verified this email.`);
	if (!verified) await box.uncheck();
	await page.getByRole('button', { name: 'Sign in as this email' }).click();
}

/**
 * Lets the page finish loading before the test visits another address. On an iPhone, a visit made while a page's
 * scripts still load stops them, and SvelteKit then loads that page again, which cuts the visit short
 * ("interrupted by another navigation"), as public-link.e2e.ts and editor.e2e.ts wait for too.
 */
const settled = (page: Page) => page.waitForLoadState('networkidle');

async function signOut(page: Page) {
	// On a phone the sidebar is a panel behind the Menu button.
	const panel = page.locator('#app-sidebar');
	const menu = page.getByRole('button', { name: 'Menu' });
	await expect(panel).toHaveCount(1);
	if ((await menu.isVisible()) && !(await panel.evaluate((el) => el.matches(':popover-open')))) {
		await menu.click();
	}
	await panel.getByRole('button', { name: 'Sign out' }).click();
	await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
	await settled(page);
}

test('both buttons are real links, and "Coming soon" is gone', async ({ page }) => {
	await page.goto('/signin');
	await expect(page.getByRole('link', { name: 'Continue with Google' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Continue with GitHub' })).toBeVisible();
	await expect(page.getByText('Coming soon')).toHaveCount(0);
});

test('a new address signs in with Google: recovery codes, then a dashboard with no team', async ({
	page
}, info) => {
	const email = emailFor(info);
	await page.goto('/signin');
	await page.getByRole('link', { name: 'Continue with Google' }).click();
	await playProvider(page, 'Google', email);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	expect(await page.getByRole('listitem').allTextContents()).toHaveLength(10);
	// It sends no script, so it can never load itself again and find its one-time sign-in used (+page.ts).
	expect(await page.locator('script').count()).toBe(0);
	await expect(page.getByRole('banner')).toBeHidden();
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
	// Solo: no team page in the sidebar (ADR-0044).
	await expect(page.locator('#app-sidebar').getByRole('link', { name: 'Team' })).toHaveCount(0);
});

test('an unverified email is refused, and the stand-in cancelled sends the person back', async ({
	page
}, info) => {
	await page.goto('/signin/google');
	await playProvider(page, 'Google', emailFor(info), false);
	await expect(page.getByRole('alert')).toContainText('has not verified your email');
	await page.goto('/signin/github');
	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('alert')).toContainText('did not finish signing in with GitHub');
	await expect(page.getByRole('link', { name: 'Back to sign in' })).toBeVisible();
});

test('an address that already has an account is not joined to Google by itself', async ({
	page
}, info) => {
	const email = emailFor(info);
	// Made through GitHub first, so the address has an account (with no password).
	await page.goto('/signin/github');
	await playProvider(page, 'GitHub', email);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
	await signOut(page);
	// The same address through Google is another provider account: refused, not joined.
	await page.goto('/signin/google');
	await playProvider(page, 'Google', email);
	await expect(page.getByRole('alert')).toContainText('connect Google on your Account page');
});

test('connect GitHub on Account, sign out, and sign in with GitHub', async ({ page }, info) => {
	const email = emailFor(info);
	await page.goto('/signin/google');
	await playProvider(page, 'Google', email);
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
	await settled(page);

	await page.goto('/account/sign-in');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('How you sign in');
	await expect(page.getByText('You have no password')).toBeVisible();
	// A sign-in a moment ago is what an account with no password shows before it adds a way in (ADR-0049 rule 1).
	await page.getByRole('button', { name: 'Connect GitHub' }).click();
	await playProvider(page, 'GitHub', email);
	await expect(page).toHaveURL(/\/account\/sign-in$/);
	await expect(page.getByText('Connected', { exact: false }).first()).toBeVisible();

	// Google is one of two ways in: it can go. GitHub is then the only one: it cannot.
	await page.getByRole('button', { name: 'Disconnect' }).first().click();
	await expect(page.getByText('is disconnected.')).toBeVisible();
	await page.getByRole('button', { name: 'Disconnect' }).click();
	await expect(page.getByRole('alert')).toContainText('is your only way in');

	await signOut(page);
	await page.goto('/signin/github');
	await playProvider(page, 'GitHub', email);
	await expect(page).toHaveURL(/\/dashboard$/);
});

/** A new account made with a password, as the sign-in page makes one, signed in on the dashboard. */
async function withPassword(page: Page, email: string) {
	await page.goto('/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await expect(page.getByText(`No account for ${email} yet.`)).toBeVisible();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
	await settled(page);
}

test('an account with a password types it before connecting Google', async ({ page }, info) => {
	const email = emailFor(info);
	await withPassword(page, email);
	await page.goto('/account/sign-in');
	await settled(page);
	await page.getByRole('button', { name: 'Connect Google' }).click();
	await expect(page.getByText('Enter your password.')).toBeVisible();
	await page.getByLabel('Your password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Connect Google' }).click();
	await playProvider(page, 'Google', email);
	await expect(page).toHaveURL(/\/account\/sign-in$/);
	await expect(page.getByText('Connected', { exact: false }).first()).toBeVisible();
});

test('the old connect link connects nothing: it goes to the Account page', async ({ request }) => {
	const answer = await request.get('/signin/github?connect=1', { maxRedirects: 0 });
	expect(answer.status()).toBe(303);
	expect(answer.headers()['location']).toMatch(/\/account\/sign-in$/);
});

test('Google for an email made with a password asks first, then takes the account over', async ({
	page
}, info) => {
	const email = emailFor(info);
	await withPassword(page, email);
	await signOut(page);
	await page.goto('/signin/google');
	await playProvider(page, 'Google', email);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Is this account yours?');
	await expect(page.getByText(email)).toBeVisible();
	// Like the callback page, it sends no script, so its answer can never be sent twice by a reload.
	expect(await page.locator('script').count()).toBe(0);
	await page.getByRole('button', { name: 'Take over this account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	expect(await page.getByRole('listitem').allTextContents()).toHaveLength(10);
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
	await settled(page);
	// Its password is gone: it signs in with Google now.
	await page.goto('/account/sign-in');
	await expect(page.getByText('You have no password: you sign in with Google.')).toBeVisible();
	// The Account page's scripts start before the test leaves: a visit begun while they load stops them on
	// an iPhone, and SvelteKit then loads that page again, which called off this visit (a push, 2026-12-26).
	await settled(page);
	// Used once: the claim's page has nothing more to confirm.
	await page.goto('/signin/google/claim');
	await expect(page.getByRole('alert')).toContainText('nothing to confirm here');
});

test('an account with no password sets one on Account', async ({ page }, info) => {
	const email = emailFor(info);
	await page.goto('/signin/github');
	await playProvider(page, 'GitHub', email);
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
	await settled(page);
	await page.goto('/account/sign-in');
	await settled(page);
	await page.getByLabel('New password', { exact: true }).fill('a password of enough length');
	await page.getByLabel('Retype new password').fill('a password of enough length');
	await page.getByRole('button', { name: 'Set password' }).click();
	await expect(page.getByText('Your password is set.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Set password' })).toHaveCount(0);
});

test('the stand-in answers 404 for a name that is not a provider', async ({ request }) => {
	expect((await request.get('/dev/sign-in/nobody')).status()).toBe(404);
	expect((await request.get('/dev/sign-in/google/nothing')).status()).toBe(404);
});
