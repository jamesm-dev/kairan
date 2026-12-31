import { expect, test } from '@playwright/test';

const FIRST = 'Send the welcome email with the start time, the address and who to ask for';
const SLOGAN = "One doc. Everyone's input. A record of why.";

test('the landing page says what Kairan is, with no script, and leads to asking for access and the example', async ({
	page
}) => {
	const problems: string[] = [];
	page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
	page.on('pageerror', (e) => problems.push(e.message));

	await page.goto('/');
	await expect(page).toHaveTitle(`Kairan · ${SLOGAN}`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(SLOGAN);
	await expect(page.getByRole('link', { name: 'Kairan' })).toBeVisible();
	expect(await page.locator('script').count()).toBe(0);

	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBe(0);
	// The font arrives from Kairan's own site, last, and on a busy machine a moment after the page. It is
	// waited for itself: Chrome's "network is idle" signal sometimes never comes when the machine is busy,
	// though every request has long finished.
	await expect
		.poll(() => page.evaluate(() => document.fonts.check('800 16px "Inter Variable"', 'KΛIRΛN')))
		.toBe(true);
	expect(problems).toEqual([]);

	// Teams join by invite: the way in is asking, and what a team gets is listed.
	for (const link of await page.getByRole('link', { name: 'Ask for access' }).all())
		// A page sent without script writes its links relative to itself.
		await expect(link).toHaveAttribute('href', /^\.?\/request-access$/);
	await expect(
		page.getByRole('heading', { level: 2, name: 'Everything else a team needs' })
	).toBeVisible();
	await expect(
		page.getByRole('heading', { level: 3, name: 'Your agent works here too' })
	).toBeVisible();

	await page.getByRole('link', { name: 'See an example SOP' }).first().click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('New hire onboarding');
});

test('TSK-2BBF09 the example opens the SOP, with its steps in order', async ({ page }) => {
	const problems: string[] = [];
	page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
	page.on('pageerror', (e) => problems.push(e.message));

	await page.goto('/example');
	await expect(page).toHaveTitle('New hire onboarding · Kairan');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('New hire onboarding');
	await expect(page.getByRole('listitem')).toHaveCount(6);
	await expect(page.getByRole('listitem').first()).toContainText(FIRST);
	await expect(page.getByRole('heading', { level: 2 })).toHaveText([
		'Before the first day',
		'First day',
		'First month'
	]);

	// Nothing runs off the side of the screen.
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBe(0);
	// Includes anything the Content-Security-Policy refused: a font, a script, a style.
	await page.waitForLoadState('networkidle');
	expect(problems).toEqual([]);
	expect(await page.evaluate(() => document.fonts.check('16px "Inter Variable"'))).toBe(true);
});

test('a page that is not there says so, and leads back', async ({ page }) => {
	// Outside the app: a signed-out visit to an app page is sent to sign in instead.
	const response = await page.goto('/nowhere-here');
	expect(response?.status()).toBe(404);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText("We can't find that page");
	await page.getByRole('link', { name: 'Go to the start page' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(SLOGAN);
});

test.describe('before any script has loaded', () => {
	test.use({ javaScriptEnabled: false });
	test('TSK-2BBF09 the SOP can already be read', async ({ page }) => {
		await page.goto('/example');
		await expect(page.getByRole('listitem').first()).toContainText(FIRST);
	});

	test('the "Kairan style" switch works as a plain form too', async ({ page }) => {
		await page.goto('/example');
		await page.getByRole('switch', { name: 'Kairan style' }).click();
		await expect(page).toHaveURL(/\/example$/);
		await expect(page.locator('.md-body')).toHaveClass(/md-plain/);
	});
});

test('the "Kairan style" switch shows the Markdown plain, and the choice is kept', async ({
	page
}) => {
	await page.goto('/example');
	await page.waitForLoadState('networkidle');
	const body = page.locator('.md-body');
	const toggle = page.getByRole('switch', { name: 'Kairan style' });
	// The house style: each step's number on a square.
	await expect(toggle).toHaveAttribute('aria-checked', 'true');
	await expect(body).toHaveClass(/md-kairan/);
	const marker = () =>
		page
			.locator('.md-body > ol > li')
			.first()
			.evaluate((li) => getComputedStyle(li, '::before').content);
	expect(await marker()).toBe('"1"');

	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-checked', 'false');
	await expect(body).toHaveClass(/md-plain/);
	expect(await marker()).toBe('none');
	await expect(page.getByRole('listitem').first()).toContainText(FIRST);

	await page.reload();
	await expect(page.locator('.md-body')).toHaveClass(/md-plain/);
	await page.getByRole('switch', { name: 'Kairan style' }).click();
	await expect(page.locator('.md-body')).toHaveClass(/md-kairan/);
});

test('every answer carries the security headers', async ({ request }) => {
	for (const path of ['/', '/health', '/nowhere-here']) {
		const headers = (await request.get(path)).headers();
		expect(headers['x-content-type-options']).toBe('nosniff');
		expect(headers['x-frame-options']).toBe('DENY');
		expect(headers['strict-transport-security']).toContain('max-age');
	}
	const page = await request.get('/');
	expect(page.headers()['content-security-policy']).toContain("default-src 'self'");
});
