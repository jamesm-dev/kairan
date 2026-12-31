import { expect, test, type Page } from '@playwright/test';

const DEMO = { email: 'demo@kairan.test', password: 'demo-password' };

/** Straight to the password step: no email lookup, which is rate-limited. */
async function signIn(page: Page) {
	const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost:4173').origin;
	const response = await page.request.post('/signin?/password', {
		form: { email: DEMO.email, password: DEMO.password },
		headers: { origin }
	});
	expect(response.ok()).toBe(true);
}

const watch = (page: Page) => {
	const problems: string[] = [];
	page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
	page.on('pageerror', (e) => problems.push(e.message));
	return problems;
};

test.describe('TSK-AA9A8B the privacy page, with script off', () => {
	test.use({ javaScriptEnabled: false });

	test('signed out, it is there, with every part and working links', async ({ page }) => {
		const response = await page.goto('/privacy');
		expect(response?.status()).toBe(200);
		expect(response?.headers()['referrer-policy']).toBe('same-origin');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy');
		for (const part of [
			'Who runs Kairan',
			'What Kairan keeps',
			'What goes to an AI company',
			'Where it is kept',
			'How long it is kept',
			'A copy of a team’s data',
			'Cookies',
			'Live signals and email',
			'Who to ask'
		])
			await expect(page.getByRole('heading', { level: 2, name: part })).toBeVisible();
		await expect(page.getByRole('main')).toContainText('Anthropic');

		// Home, and sign in, both from the page's own foot; the Account page is for people signed in.
		const main = page.getByRole('main');
		await main.getByRole('link', { name: 'Home' }).click();
		await expect(page).toHaveURL(/\/$/);
		await page.goto('/privacy');
		await main.getByRole('link', { name: 'Sign in', exact: true }).click();
		await expect(page).toHaveURL(/\/signin$/);
		await page.goto('/privacy');
		await main.getByRole('link', { name: 'Account page' }).click();
		await expect(page).toHaveURL(`${new URL(page.url()).origin}/signin?to=%2Faccount`);

		// Signed out, the page is reached from sign in, and its first link goes back there.
		await page.goto('/privacy');
		await main.getByRole('link', { name: 'Back to sign in' }).click();
		await expect(page).toHaveURL(/\/signin$/);
	});

	test('the sign-in page links to it', async ({ page }) => {
		await page.goto('/signin');
		await page.getByRole('link', { name: 'How Kairan treats your data' }).click();
		await expect(page).toHaveURL(/\/privacy$/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy');
	});
});

test('the page runs clean with script on, and fits the screen', async ({ page }) => {
	const problems = watch(page);
	await page.goto('/privacy');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy');
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBe(0);
	expect(problems).toEqual([]);
});

test('signed in, the Account page leads to it', async ({ page }) => {
	const problems = watch(page);
	await signIn(page);

	await page.goto('/account');
	// Safari: leaving while the page's scripts still load cuts them off, and it reports that as an error.
	await page.waitForLoadState('networkidle');
	await page
		.getByRole('main')
		.getByRole('link', { name: /How Kairan treats your data/ })
		.click();
	await expect(page).toHaveURL(/\/privacy$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy');
	// Out of the app's shell, the public header offers the way back.
	await expect(page.getByRole('link', { name: 'Dashboard' })).toBeVisible();
	await expect(page.getByRole('main').getByRole('link', { name: 'Back to sign in' })).toHaveCount(
		0
	);

	// And the page's own first link goes back to the account page.
	await page.getByRole('main').getByRole('link', { name: 'Back to your account' }).click();
	await expect(page).toHaveURL(/\/account$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');

	await page.waitForLoadState('networkidle');
	expect(problems).toEqual([]);
});
