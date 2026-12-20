import { expect, test, type Page, type TestInfo } from '@playwright/test';

/**
 * TSK-1E2A52 what checks cost and the monthly limit (ADR-0040). A team of its own, made here, so a low limit
 * never holds the checks of any other test in the same browser's database.
 */
const PASSWORD = 'correct horse battery';
const emailFor = (info: TestInfo) =>
	`${info.project.name}-costs-${Math.random().toString(36).slice(2, 10)}@example.test`;
const originOf = (info: TestInfo) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

async function ownTeam(page: Page, info: TestInfo) {
	await page.goto('/signin');
	await page.getByLabel('Email').fill(emailFor(info));
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue' }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
	// A new account starts a team of its own and owns it.
	await page.goto('/team/costs');
	await expect(page.getByRole('heading', { name: "The team's monthly limit" })).toBeVisible();
	// The heading is there before the page's scripts have finished; a visit started now can be cut off by the
	// page's own (twice seen on iPhone: "interrupted by another navigation"). Let it settle first.
	await page.waitForLoadState('networkidle');
}

async function setLimit(page: Page, dollars: string) {
	await page.goto('/team/costs');
	await page.waitForLoadState('networkidle');
	await page.getByLabel('Limit in dollars').fill(dollars);
	await page.getByRole('button', { name: 'Set the limit' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
}

test.describe('TSK-1E2A52 the monthly limit on checks', () => {
	test.describe.configure({ timeout: 120_000 });

	test('a low limit holds the check and says so, and raising it lets the check run', async ({
		page
	}, info) => {
		await ownTeam(page, info);
		const made = await page.request.post('/documents/new?/create', {
			form: { title: 'Costs rules', text: '## Start\n\n1. First step\n2. Second step\n' },
			headers: { origin: originOf(info), accept: 'text/html' },
			maxRedirects: 0
		});
		const path = new URL(made.headers()['location'] ?? '', made.url()).pathname;
		expect(path).toMatch(/^\/documents\/[0-9a-f-]{36}$/);

		await setLimit(page, '0');
		// The owner edits in place: official at once, and a check waits in the line.
		const saved = await page.request.post(`${path}?/edit`, {
			form: {
				text: '## Start\n\n1. First step\n2. Second step, twice\n',
				baseVersion: '1',
				reason: 'Clearer'
			},
			headers: { origin: originOf(info), accept: 'text/html' },
			maxRedirects: 0
		});
		expect(saved.status()).toBeLessThan(400);
		const held = "Not checked yet: this team's monthly limit for checks is reached";
		await page.goto(`${path}/activity`);
		await expect(page.getByText(held).first()).toBeVisible();
		// Each page settles before the next visit: on iPhone a page left mid-load loads itself again and cuts the
		// next visit off ("interrupted by another navigation").
		await page.waitForLoadState('networkidle');

		// The Dashboard says so too, and links to Costs.
		await page.goto('/dashboard');
		await expect(page.getByRole('link', { name: /Checks are waiting/ })).toBeVisible();
		await page.waitForLoadState('networkidle');
		await page.goto('/team/costs');
		await expect(
			page.getByRole('status').filter({ hasText: 'monthly limit for checks is reached' })
		).toBeVisible();
		await expect(page.getByText("Kairan's limit for a team")).toBeVisible();
		await page.waitForLoadState('networkidle');

		// Raised: the check runs, and the practice checker's row says no money was spent.
		await setLimit(page, '5');
		await expect(async () => {
			await page.goto(`${path}/activity`);
			await expect(page.getByText('Checked by the practice checker').first()).toBeVisible({
				timeout: 1_500
			});
		}).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
		await page.waitForLoadState('networkidle');
		await page.goto('/team/costs');
		await expect(page.getByText('practice, no money spent').first()).toBeVisible();
	});

	test('a limit above what Kairan pays for is refused, with the reason', async ({ page }, info) => {
		await ownTeam(page, info);
		await page.goto('/team/costs');
		await page.waitForLoadState('networkidle');
		await page.getByLabel('Limit in dollars').fill('5000');
		await page.getByRole('button', { name: 'Set the limit' }).click();
		await expect(page.getByRole('alert')).toContainText("Kairan's key pays for this team");
	});

	test('anyone but the team owner finds nothing at Costs', async ({ page }, info) => {
		const signedIn = await page.request.post('/signin?/password', {
			form: { email: 'editor@kairan.test', password: 'demo-password' },
			headers: { origin: originOf(info) }
		});
		expect(signedIn.ok()).toBe(true);
		const answer = await page.goto('/team/costs');
		expect(answer?.status()).toBe(404);
		const cap = await page.request.post('/team/costs?/cap', {
			form: { cap: '1' },
			headers: { origin: originOf(info), accept: 'text/html' },
			maxRedirects: 0
		});
		expect(cap.status()).toBeGreaterThanOrEqual(400);
	});
});
