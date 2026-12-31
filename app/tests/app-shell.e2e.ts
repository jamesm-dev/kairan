import { expect, test, type Page } from '@playwright/test';

const DEMO = { email: 'demo@kairan.test', password: 'demo-password' };
const TITLE = 'Office opening hours';
const EXAMPLE = 'New hire onboarding';

/** Through the sign-in screen. The email step is rate-limited, so only a few tests walk it. */
async function signInOnScreen(page: Page) {
	await page.goto('/signin');
	await page.getByLabel('Email').fill(DEMO.email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill(DEMO.password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
}

/** Straight to the password step: no email lookup. The origin header is what SvelteKit's form check wants. */
async function signIn(page: Page) {
	const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost:4173').origin;
	const response = await page.request.post('/signin?/password', {
		form: { email: DEMO.email, password: DEMO.password },
		headers: { origin }
	});
	expect(response.ok()).toBe(true);
	await page.goto('/dashboard');
	await expect(page).toHaveURL(/\/dashboard$/);
}

/** The sidebar: on a laptop always there; on a phone a panel, opened here by the Menu button. */
async function sidebar(page: Page) {
	const panel = page.locator('#app-sidebar');
	const menu = page.getByRole('button', { name: 'Menu' });
	// Wait for the app's frame: right after a move the old page can still be on screen, with no Menu
	// button yet, and the check below would then skip opening a panel that arrives closed.
	await expect(panel).toHaveCount(1);
	// The button toggles, so press it only for a panel that is not open (`go` waits out one that is closing).
	if ((await menu.isVisible()) && !(await panel.evaluate((el) => el.matches(':popover-open')))) {
		await menu.click();
	}
	await expect(panel).toBeVisible();
	return panel;
}

/** Take a sidebar link. A phone's panel shuts itself once the page has changed: wait for that. */
async function go(page: Page, name: string) {
	await (await sidebar(page)).getByRole('link', { name }).click();
	if (await page.getByRole('button', { name: 'Menu' }).isVisible()) {
		await expect(page.locator('#app-sidebar')).toBeHidden();
	}
}

/**
 * Waits until no request has been in flight for half a second. `networkidle` covers only a full page
 * load, not what follows a move inside the app: its data, and the links SvelteKit loads ahead when
 * the pointer rests on one. A reload that cuts one of those off makes WebKit log "Load failed".
 */
function quietNetwork(page: Page) {
	let pending = 0;
	let last = Date.now();
	page.on('request', () => {
		pending++;
		last = Date.now();
	});
	const settle = () => {
		pending = Math.max(0, pending - 1);
		last = Date.now();
	};
	page.on('requestfinished', settle);
	page.on('requestfailed', settle);
	return () =>
		expect.poll(() => pending === 0 && Date.now() - last >= 500, { timeout: 10_000 }).toBe(true);
}

const current = (panel: ReturnType<Page['locator']>) => panel.locator('[aria-current="page"]');
const widthOf = async (panel: ReturnType<Page['locator']>) => (await panel.boundingBox())!.width;

test('signing in lands on the dashboard, with a sidebar and the documents listed', async ({
	page
}) => {
	await signInOnScreen(page);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
	await expect(page.getByRole('main').getByRole('link', { name: new RegExp(TITLE) })).toBeVisible();
	await expect(page.getByText('Recovery codes left: 10 of 10')).toBeVisible();

	const panel = await sidebar(page);
	await expect(panel.getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	await expect(panel.getByRole('link', { name: 'Documents' })).toBeVisible();
	await expect(panel.getByRole('link', { name: 'Account' })).toBeVisible();
	await expect(page.locator('main')).toHaveCount(1);
});

test('the sidebar takes you Dashboard, Documents, the document, Account, and stays', async ({
	page
}) => {
	await signIn(page);

	await go(page, 'Documents');
	await expect(page).toHaveURL(/\/documents$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Documents');
	await expect(current(await sidebar(page))).toHaveText('Documents');

	// Close the phone panel again, then open the document from the list.
	await page.keyboard.press('Escape');
	await page
		.getByRole('main')
		.getByRole('link', { name: new RegExp(TITLE) })
		.click();
	await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLE);
	await expect(current(await sidebar(page))).toHaveText('Documents');

	await go(page, 'Account');
	await expect(page).toHaveURL(/\/account$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');
	await expect(current(await sidebar(page))).toHaveText('Account');

	await go(page, 'Dashboard');
	await expect(page).toHaveURL(/\/dashboard$/);
	await expect(current(await sidebar(page))).toHaveText('Dashboard');
	await expect(page.locator('main')).toHaveCount(1);
});

test('on a laptop the sidebar collapses to icons, keeps its names, and remembers it', async ({
	page
}, info) => {
	test.skip(info.project.name !== 'laptop', 'The collapse is for wide screens');
	await signIn(page);
	const panel = page.locator('#app-sidebar');
	await expect.poll(() => widthOf(panel)).toBeGreaterThan(200);

	await page.getByRole('button', { name: 'Collapse sidebar' }).click();
	const expand = page.getByRole('button', { name: 'Expand sidebar' });
	await expect(expand).toHaveAttribute('aria-expanded', 'false');
	await expect.poll(() => widthOf(panel)).toBeLessThan(90);
	const documents = panel.getByRole('link', { name: 'Documents' });
	await expect(documents.locator('span.overflow-hidden')).toBeHidden();

	await documents.click();
	await expect(page).toHaveURL(/\/documents$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Documents');

	await page.reload();
	await expect(expand).toHaveAttribute('aria-expanded', 'false');
	await expect.poll(() => widthOf(panel)).toBeLessThan(90);

	await expand.click();
	await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toHaveAttribute(
		'aria-expanded',
		'true'
	);
	await expect.poll(() => widthOf(panel)).toBeGreaterThan(200);
});

test('on a phone the menu opens, a link closes it, and Escape closes it', async ({
	page
}, info) => {
	test.skip(info.project.name === 'laptop', 'The menu is for phones');
	await signIn(page);
	const panel = page.locator('#app-sidebar');
	await expect(panel).toBeHidden();

	await page.getByRole('button', { name: 'Menu' }).click();
	await expect(panel).toBeVisible();
	await panel.getByRole('link', { name: 'Documents' }).click();
	await expect(page).toHaveURL(/\/documents$/);
	await expect(panel).toBeHidden();

	await page.getByRole('button', { name: 'Menu' }).click();
	await expect(panel).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(panel).toBeHidden();
});

test.describe('without JavaScript', () => {
	test.use({ javaScriptEnabled: false });

	test('signing in, the dashboard and its links all work', async ({ page }, info) => {
		await signInOnScreen(page);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
		await go(page, 'Documents');
		await expect(page).toHaveURL(/\/documents$/);
		await expect(current(await sidebar(page))).toHaveText('Documents');
		await go(page, 'Account');
		await expect(page).toHaveURL(/\/account$/);

		if (info.project.name !== 'laptop') return;
		await page.getByRole('button', { name: 'Collapse sidebar' }).click();
		await expect(page).toHaveURL(/\/account$/);
		await expect(page.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute(
			'aria-expanded',
			'false'
		);
		await page.getByRole('button', { name: 'Expand sidebar' }).click();
		await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
	});
});

test.describe('with reduced motion', () => {
	test.use({ reducedMotion: 'reduce' });

	test('navigating still works', async ({ page }) => {
		await signIn(page);
		await go(page, 'Documents');
		await expect(page).toHaveURL(/\/documents$/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Documents');
		await go(page, 'Account');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');
	});
});

test('the app pages run clean and fit the screen, moving between them', async ({ page }) => {
	const problems: string[] = [];
	page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
	page.on('pageerror', (e) => problems.push(e.message));
	const overflow = () =>
		page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);

	const quiet = quietNetwork(page);

	await signIn(page);
	for (const [path, link] of [
		['/dashboard', 'Dashboard'],
		['/documents', 'Documents'],
		['/account', 'Account']
	] as const) {
		await go(page, link);
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await quiet();
		expect(await overflow(), path).toBe(0);
		await page.goto(path);
		await quiet();
		expect(await overflow(), path).toBe(0);
	}
	expect(problems).toEqual([]);
});

test('a link taken before the page has finished loading is followed, not lost', async ({
	page
}) => {
	const problems: string[] = [];
	page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
	page.on('pageerror', (e) => problems.push(e.message));
	await signIn(page);
	await page.waitForLoadState('networkidle');

	// A slow connection: the page is there to read and tap well before its scripts are.
	await page.route(/\/_app\/immutable\/nodes\/.*\.js$/, async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 600));
		// The page may have been left by now, and the request with it.
		await route.continue().catch(() => {});
	});
	await page.goto('/documents', { waitUntil: 'commit' });
	await page
		.getByRole('main')
		.getByRole('link', { name: new RegExp(TITLE) })
		.click();
	await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLE);
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLE);
	expect(problems).toEqual([]);
});

test('signed out, the app pages lead to sign in and the example has no sidebar', async ({
	page
}) => {
	for (const path of ['/dashboard', '/documents']) {
		await page.goto(path);
		await expect(page).toHaveURL(`/signin?to=${encodeURIComponent(path)}`);
		// Let the sign-in page finish loading before the next address: WebKit drops a load that is
		// interrupted by another.
		await page.waitForLoadState('networkidle');
	}

	// The public example stays where it is, under the public header.
	await page.goto('/example');
	await expect(page).toHaveURL(/\/example$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(EXAMPLE);
	await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
	await expect(page.locator('#app-sidebar')).toHaveCount(0);
	await expect(page.locator('main')).toHaveCount(1);
});
