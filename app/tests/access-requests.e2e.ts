import { expect, test, type Page, type TestInfo } from '@playwright/test';

// TSK-25FB86, TSK-50F90E, TSK-8FA1B2, TSK-FF1499 (ADR-0044): asking for access, approving, the approval link, and
// what a plain sign-up gets.
const PASSWORD = 'correct horse battery';
const DEMO = { email: 'demo@kairan.test', password: 'demo-password' };
const SOLO = { email: 'solo@kairan.test', password: 'demo-password' };

// The projects share one database and one address: every test makes its own names.
const unique = (info: TestInfo) => `${info.project.name}-${Math.random().toString(36).slice(2, 8)}`;

async function signInAs(page: Page, who: { email: string; password: string }) {
	const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost:4173').origin;
	const response = await page.request.post('/signin?/password', { form: who, headers: { origin } });
	expect(response.ok()).toBe(true);
}

async function signUp(page: Page, email: string) {
	await page.goto('/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
}

test('TSK-8FA1B2 someone asks for access, the demo owner approves, and the link signs them up as owner of a new team', async ({
	page,
	browser
}, info) => {
	const email = `${unique(info)}@example.test`;
	const teamName = `Team ${unique(info)}`;

	// Anyone asks, signed out. The thank-you is the same whoever asks.
	const asker = await browser.newContext();
	const askPage = await asker.newPage();
	try {
		await askPage.goto('/request-access');
		// Typed before the page has loaded, the iPhone browser can lose what was typed.
		await askPage.waitForLoadState('networkidle');
		await askPage.getByLabel('Email').fill(email);
		await askPage.getByLabel('Your role').fill('Operations lead');
		await askPage.getByLabel('Company or team name').fill(teamName);
		await askPage.getByRole('button', { name: 'Ask for access' }).click();
		await expect(askPage.getByRole('heading', { name: 'Thank you' })).toBeVisible();
	} finally {
		await asker.close();
	}

	// The site admin sees it, and approves: the link is shown once.
	await signInAs(page, DEMO);
	await page.goto('/admin/requests');
	const item = page.getByRole('listitem').filter({ hasText: email });
	await expect(item).toContainText(teamName);
	await expect(item).toContainText('Operations lead');
	await item.getByRole('button', { name: /^Approve/ }).click();
	const link = await page.getByLabel('Link to copy').inputValue();
	expect(link).toMatch(/\/join\/[\w-]{43}$/);
	await page.goto('/admin/requests');
	await expect(page.getByText(link)).toHaveCount(0);
	await expect(
		page
			.getByRole('listitem')
			.filter({ hasText: email })
			.getByText(/The link is open until/)
	).toBeVisible();

	// The address opens it signed out, signs up, and starts the team.
	const guest = await browser.newContext();
	const joiner = await guest.newPage();
	try {
		const response = await joiner.goto(new URL(link).pathname);
		expect(response?.headers()['cache-control']).toContain('no-store');
		await expect(joiner.getByLabel('Email')).toHaveValue(email);
		await expect(joiner.getByLabel('Email')).not.toBeEditable();
		await joiner.getByLabel('Password', { exact: true }).fill(PASSWORD);
		await joiner.getByLabel('Retype password').fill(PASSWORD);
		await joiner.getByRole('button', { name: 'Create account' }).click();
		await expect(joiner.getByRole('heading', { name: 'Your recovery codes' })).toBeVisible();
		await joiner.getByRole('button', { name: `Start ${teamName}` }).click();
		await expect(joiner).toHaveURL(/\/team$/);
		await expect(joiner.getByText(teamName).first()).toBeVisible();

		// Used once: the same link now gives the plain answer. WebKit may still be finishing the move to
		// the team page, so let it settle before leaving.
		await joiner.waitForLoadState('networkidle');
		await joiner.goto(new URL(link).pathname);
		await expect(joiner.getByRole('heading', { name: 'This link does not work' })).toBeVisible();
	} finally {
		await guest.close();
	}
});

test('TSK-FF1499 a plain sign-up gets no team, and the start-a-team page is gone', async ({
	page
}, info) => {
	await signUp(page, `${unique(info)}@example.test`);
	await expect(page).toHaveURL(/\/dashboard$/);
	const gone = await page.goto('/start');
	expect(gone?.status()).toBe(404);
	// Nothing about a team's tools for an account with no team.
	await expect(
		page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Team' })
	).toHaveCount(0);
});

test('TSK-50F90E the Access requests page does not exist for anyone who is not a site admin', async ({
	page
}, info) => {
	await signUp(page, `${unique(info)}@example.test`);
	const response = await page.goto('/admin/requests');
	expect(response?.status()).toBe(404);
	await expect(
		page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Access requests' })
	).toHaveCount(0);
	// An action is just as missing.
	const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost:4173').origin;
	const post = await page.request.post('/admin/requests?/approve', {
		form: { id: '00000000-0000-4000-8000-000000000000' },
		headers: { origin }
	});
	expect(post.status()).toBe(404);

	// The solo demo person is no admin either; the demo owner is, and sees the item.
	await signInAs(page, SOLO);
	expect((await page.goto('/admin/requests'))?.status()).toBe(404);
	await signInAs(page, DEMO);
	expect((await page.goto('/admin/requests'))?.status()).toBe(200);
	// On a phone the sidebar is a panel behind the Menu button: the item is there, closed away.
	await expect(
		page.getByRole('navigation', { name: 'Main', includeHidden: true }).getByRole('link', {
			name: 'Access requests',
			includeHidden: true
		})
	).toHaveCount(1);
});
