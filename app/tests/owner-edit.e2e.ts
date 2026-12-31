import {
	expect,
	test,
	type APIResponse,
	type Browser,
	type Page,
	type TestInfo
} from '@playwright/test';

/** The team owner edits a document in place, official at once (ADR-0018; accounts/demo.ts). */
const PASSWORD = 'demo-password';
const OWNER = 'demo@kairan.test';
const EDITOR = 'editor@kairan.test';
const VIEWER = 'viewer@kairan.test';
const OTHER_OWNER = 'other@kairan.test';
/** The demo document five people changed: read here, never saved. */
const CHECKLIST = '/documents/00000000-0000-4000-8000-000000000107';
const PRICES = '/documents/00000000-0000-4000-8000-000000000102';
const OFFICIAL = '## Start\n\n1. First step\n2. Second step\n';

const originOf = (info: TestInfo) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

/** Straight to the password step: no email lookup, which is rate-limited. */
async function signInAs(page: Page, email: string, info = test.info()) {
	const response = await page.request.post('/signin?/password', {
		form: { email, password: PASSWORD },
		headers: { origin: originOf(info) }
	});
	expect(response.ok()).toBe(true);
}

async function windowFor(browser: Browser, email: string, info: TestInfo) {
	const context = await browser.newContext({ ...info.project.use });
	const page = await context.newPage();
	await signInAs(page, email, info);
	return page;
}

/** Where a redirect goes: the server writes it relative to the address asked for. */
const landsOn = (response: APIResponse) =>
	new URL(response.headers()['location'] ?? '', response.url()).pathname;

/** A new document of the owner's, open to the whole team. Named E2E: the access tests leave those out. */
async function createDocument(page: Page, info: TestInfo, text = OFFICIAL) {
	const title = `E2E owner ${info.project.name} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
	const made = await page.request.post('/documents/new?/create', {
		form: { title, text },
		headers: { origin: originOf(info), accept: 'text/html' },
		maxRedirects: 0
	});
	const path = landsOn(made);
	expect(path, await made.text()).toMatch(/^\/documents\/[0-9a-f-]{36}$/);
	return path;
}

const box = (page: Page) => page.getByLabel('Markdown', { exact: true });
const edit = (page: Page) => page.getByRole('link', { name: 'Edit', exact: true });
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true });
const title = (page: Page) => page.getByLabel('Title', { exact: true });
/** Tries the save itself, without the page: what the server answers to anyone who asks. */
const post = (page: Page, path: string, info = test.info()) =>
	page.request.post(`${path}?/edit`, {
		form: { text: 'Taken over.\n', baseVersion: '1', reason: 'Mine' },
		headers: { origin: originOf(info), accept: 'text/html' },
		maxRedirects: 0
	});

test.describe('TSK-A65361 the team owner edits in place', () => {
	test('Edit opens the text where it was, fits the screen, and Close goes back', async ({
		page
	}) => {
		const problems: string[] = [];
		// Safari reports scripts cut off by the next visit as errors. Said of a page already left, it means
		// nothing; a script missing from the page itself would fail the steps below.
		const note = (text: string) =>
			/Importing a module script failed/.test(text) || problems.push(text);
		page.on('console', (m) => m.type() === 'error' && note(m.text()));
		page.on('pageerror', (e) => note(e.message));
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		await page.waitForLoadState('networkidle');
		// A pencil at the far right of the title, above the "Kairan style" switch on a wide screen.
		const pencil = (await edit(page).boundingBox())!;
		const heading = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
		expect(pencil.x).toBeGreaterThanOrEqual(heading.x + heading.width);
		expect(Math.abs(pencil.y - heading.y)).toBeLessThan(12);
		const look = (await page.getByRole('switch', { name: 'Kairan style' }).boundingBox())!;
		expect(pencil.y + pencil.height).toBeLessThanOrEqual(look.y + 4);
		if (page.viewportSize()!.width >= 768)
			expect(Math.abs(pencil.x + pencil.width - look.x - look.width)).toBeLessThan(2);
		await edit(page).click();
		await expect(page).toHaveURL(new RegExp(`${CHECKLIST}\\?edit$`));
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit New starter checklist');
		await expect(title(page)).toHaveValue('New starter checklist');
		await expect(box(page)).toHaveValue(/Give a tour of the office, and show where/);
		await expect(save(page)).toBeVisible();

		// The buttons float at the bottom of the screen, over the text, clear of the round one.
		const screen = page.viewportSize()!.height;
		const saving = (await save(page).boundingBox())!;
		expect(saving.y).toBeGreaterThan(screen - 120);
		expect(saving.y + saving.height).toBeLessThanOrEqual(screen);
		const round = page.getByRole('button', { name: /^Activity/ });
		if (await round.isVisible()) {
			const at = (await round.boundingBox())!;
			expect(at.y + at.height).toBeLessThan(saving.y);
		}
		// Who can see it stays at the top, with the circle that opens the list, as on a new document.
		await page.getByRole('button', { name: /^Who can see this: / }).click();
		const drawer = page.locator('#reach-drawer');
		await expect(drawer.getByRole('heading', { name: 'Who can see this' })).toBeVisible();
		await drawer.getByRole('button', { name: 'Close' }).click();
		await expect(drawer).toBeHidden();
		await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeVisible();

		await page.getByRole('button', { name: 'Preview' }).click();
		await expect(box(page)).toBeHidden();
		await expect(
			page.getByRole('region', { name: 'Preview' }).getByText('Have lunch with the team')
		).toBeVisible();
		await page.getByRole('button', { name: 'Write' }).click();
		await expect(box(page)).toBeVisible();

		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow).toBe(0);

		// Nothing typed: nothing to ask about.
		await page.getByRole('link', { name: 'Close' }).click();
		await expect(page).toHaveURL(new RegExp(`${CHECKLIST}$`));
		await expect(box(page)).toHaveCount(0);
		expect(problems).toEqual([]);
	});

	test('Save makes it official at once, and History shows it as the owner’s, line by line', async ({
		page
	}, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, OWNER);
		const path = await createDocument(page, info);
		await page.goto(path);
		await edit(page).click();
		await expect(box(page)).toHaveValue(OFFICIAL);
		await page.waitForLoadState('networkidle');
		await expect(page.getByText('Not saved yet')).toHaveCount(0);
		await box(page).fill(OFFICIAL.replace('Second step', 'Second step, checked twice'));
		await expect(page.getByText('Not saved yet')).toBeVisible();

		// Changing who can see it meanwhile leaves what is typed alone.
		await page.getByRole('button', { name: /^Who can see this: / }).click();
		const drawer = page.locator('#reach-drawer');
		await drawer.getByRole('button', { name: 'Save departments' }).click();
		await expect(drawer.getByText('Saved.')).toBeVisible();
		await drawer.getByRole('button', { name: 'Close' }).click();
		await page.getByRole('button', { name: 'Share', exact: true }).click();
		await expect(page.locator('#share-sheet')).toBeVisible();
		await page.keyboard.press('Escape');
		expect(new URL(page.url()).search).toBe('?edit');
		await expect(box(page)).toHaveValue(/checked twice/);

		// Leaving with words typed asks first, and staying keeps them.
		page.once('dialog', (dialog) => dialog.dismiss());
		await page.getByRole('link', { name: 'Close' }).click();
		await expect(page).toHaveURL(new RegExp(`${path}\\?edit$`));
		await expect(box(page)).toHaveValue(/checked twice/);

		await save(page).click();
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(box(page)).toHaveCount(0);
		await expect(
			page.locator('.md-body').getByText('Second step, checked twice', { exact: true })
		).toBeVisible();
		// The panel beside the text names it; the activity's own page shows it old against new.
		const newest = page
			.getByRole('list', { name: 'Latest changes, newest first' })
			.locator(':scope > li')
			.first();
		await expect(newest).toContainText('You changed 1 step, as the owner');
		await expect(newest).toContainText('Edited directly by the owner');
		await page.waitForLoadState('networkidle');
		await page.goto(`${path}/activity`);
		await expect(
			page
				.getByRole('list', { name: 'Changes, newest first' })
				.locator(':scope > li')
				.first()
				.locator('mark')
		).toHaveText([', checked twice']);
		await page.waitForLoadState('networkidle');
		await page.goto(path);

		// Ctrl+S saves too, and a reason, when given, is the one recorded.
		await edit(page).click();
		await page.waitForLoadState('networkidle');
		await page.getByLabel(/Why are you making this change/).fill('Once is enough');
		await box(page).fill(OFFICIAL);
		await box(page).press('Control+s');
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(newest).toContainText('Once is enough');
	});

	test('TSK-7B20D9 TSK-E13324 the title changes too, History says so, and links to it keep working', async ({
		page
	}, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, OWNER);
		const path = await createDocument(page, info);
		await page.goto(path);
		const was = (await page.getByRole('heading', { level: 1 }).textContent())!;
		const linking = await createDocument(page, info, `See [[${was}]] first.\n`);
		// The link in the text, not the line's own "Why?".
		const leads = page.locator('.md-body a:not(.line-why)');
		await page.goto(linking);
		await expect(leads).toHaveText(was);

		await page.goto(path);
		await edit(page).click();
		await page.waitForLoadState('networkidle');
		// It stays one line of text, however it is typed.
		const now = `${was} renamed`;
		await title(page).fill(`${was}\n renamed`);
		await title(page).press('Enter');
		await expect(title(page)).toHaveValue(now);
		await expect(page.getByText('Not saved yet')).toBeVisible();

		// A title another document has is refused where it can be seen, and what was typed stays.
		await title(page).fill('Holiday requests');
		await save(page).click();
		await expect(page.getByRole('alert')).toContainText('There is already a document called');
		await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 });
		await expect(title(page)).toHaveValue('Holiday requests');

		await title(page).fill(now);
		await save(page).click();
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(now);
		const latest = page
			.getByRole('complementary', { name: 'Activity' })
			.getByRole('listitem')
			.filter({ hasText: 'renamed it, as the owner' });
		await expect(latest).toHaveCount(1);

		await page.goto(linking);
		await expect(leads).toHaveText(now);
		await leads.click();
		await expect(page).toHaveURL(new RegExp(`${path}$`));
	});

	test('when the document moved on, nothing is lost: the words stay, and saving again is a choice', async ({
		page,
		browser
	}, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, OWNER);
		const path = await createDocument(page, info);
		await page.goto(`${path}?edit`);
		await page.waitForLoadState('networkidle');
		const other = await windowFor(browser, OWNER, info);
		try {
			await other.goto(`${path}?edit`);
			await other.waitForLoadState('networkidle');
			await box(other).fill(OFFICIAL.replace('First step', 'First step, from the other tab'));
			await save(other).click();
			await expect(other).toHaveURL(new RegExp(`${path}$`));
		} finally {
			await other.context().close();
		}

		const mine = OFFICIAL.replace('Second step', 'Second step, mine');
		await box(page).fill(mine);
		await save(page).click();
		await expect(page.getByRole('alert')).toContainText('changed while you were editing');
		await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 });
		await expect(page.getByRole('link', { name: 'Read the current version first' })).toBeVisible();
		await expect(box(page)).toHaveValue(mine);

		// Changing who can see it has an answer of its own: the warning stays until the next Save.
		await page.getByRole('button', { name: /^Who can see this: / }).click();
		const drawer = page.locator('#reach-drawer');
		await drawer.getByRole('button', { name: 'Save departments' }).click();
		await expect(drawer.getByText('Saved.')).toBeVisible();
		await drawer.getByRole('button', { name: 'Close' }).click();
		await expect(page.getByRole('alert')).toContainText('changed while you were editing');

		await save(page).click();
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(
			page.locator('.md-body').getByText('Second step, mine', { exact: true })
		).toBeVisible();
	});
});

test.describe('TSK-A65361 without script', () => {
	test.use({ javaScriptEnabled: false });

	test('Edit and Save work through the server', async ({ page }, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, OWNER);
		const path = await createDocument(page, info);
		await page.goto(path);
		await edit(page).click();
		await box(page).fill(OFFICIAL.replace('First step', 'First step, plainly'));
		await save(page).click();
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(
			page.locator('.md-body').getByText('First step, plainly', { exact: true })
		).toBeVisible();
	});
});

test.describe('TSK-707A42 nobody else edits directly', () => {
	test('an editor’s Edit is their private draft, and neither the page nor the server gives them more', async ({
		page
	}) => {
		await signInAs(page, EDITOR);
		await page.goto(CHECKLIST);
		await expect(edit(page)).toHaveAttribute('href', new RegExp(`${CHECKLIST}/edit$`));
		await page.goto(`${CHECKLIST}?edit`);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('New starter checklist');
		await expect(box(page)).toHaveCount(0);
		await expect(save(page)).toHaveCount(0);
		// Safari: leaving while the page's scripts still load makes SvelteKit load the page again.
		await page.waitForLoadState('networkidle');

		expect((await post(page, CHECKLIST)).status()).toBe(400);
		await page.goto(CHECKLIST);
		await expect(page.getByText('Taken over.')).toHaveCount(0);
	});

	test('a viewer, another team’s owner and someone signed out change nothing', async ({
		page,
		browser
	}, info) => {
		const viewer = await windowFor(browser, VIEWER, info);
		const stranger = await windowFor(browser, OTHER_OWNER, info);
		try {
			await viewer.goto(`${PRICES}?edit`);
			await expect(viewer.getByRole('heading', { level: 1 })).toHaveText('Price list');
			await expect(box(viewer)).toHaveCount(0);
			expect((await post(viewer, PRICES, info)).status()).toBe(400);

			expect((await stranger.goto(`${PRICES}?edit`))?.status()).toBe(404);
			expect([400, 404]).toContain((await post(stranger, PRICES, info)).status());
		} finally {
			await viewer.context().close();
			await stranger.context().close();
		}
		// Signed out: sent to sign in.
		const out = await post(page, PRICES, info);
		expect(out.status()).toBe(303);
		expect(landsOn(out)).toBe('/signin');

		await signInAs(page, OWNER);
		await page.goto(PRICES);
		await expect(
			page.getByText('Start from the current list price', { exact: true })
		).toBeVisible();
		await expect(page.getByText('Taken over.')).toHaveCount(0);
	});
});
