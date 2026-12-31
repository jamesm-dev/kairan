import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { noSideways } from './agreeing.ts';

const PASSWORD = 'demo-password';
const OWNER = 'demo@kairan.test';
const EDITOR = 'editor@kairan.test';
/** The demo document five people changed (ACTIVITY_DOCUMENT in accounts/demo.ts). */
const CHECKLIST = '/documents/00000000-0000-4000-8000-000000000107';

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

/** From xl (80rem) up the panel sits beside the text; below it is a drawer. */
const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1280;

/** Below md (48rem) the panel is a sheet from the bottom. */
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The round button that brings the panel. It also says how many changes wait for an answer. */
const round = (page: Page) =>
	page.getByRole('button', { name: /^Activity(, \d+ changes? waits? for|$)/ });

async function openPanel(page: Page) {
	const panel = page.getByRole('complementary', { name: 'Activity' });
	if (!wide(page)) {
		await expect(panel).toBeHidden();
		await round(page).click();
	}
	await expect(panel).toBeVisible();
	return panel;
}

test.describe('TSK-28DC9B the activity panel beside a document', () => {
	test('TSK-889F29 TSK-BA34F3 shows Pending, Conflicts and the latest changes, and every change old against new one link away', async ({
		page
	}) => {
		const problems: string[] = [];
		page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
		page.on('pageerror', (e) => problems.push(e.message));
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		await page.waitForLoadState('networkidle');
		const panel = await openPanel(page);

		// The panel is an overview: what waits and what clashes, then the three latest changes, a line each.
		await expect(panel.getByRole('heading', { level: 3 })).toHaveText([
			/^Pending\s*4\s*2 wait for your answer$/,
			/^Conflicts\s*1\s*$/,
			'Latest changes'
		]);
		const latest = panel
			.getByRole('list', { name: 'Latest changes, newest first' })
			.locator(':scope > li');
		await expect(latest).toHaveCount(3);
		// Each says who and when.
		await expect(latest.locator('time')).toHaveCount(3);
		await expect(latest.first()).toContainText('You changed 1 step, as the owner');
		await expect(latest.nth(2)).toContainText('writer@kairan.test changed 1 step');
		await expect(latest.getByText('Removed:', { exact: true })).toHaveCount(0);
		await expect(
			panel.getByRole('list', { name: 'Changes, newest first', exact: true })
		).toHaveCount(0);

		// Every change is on the activity's own page.
		await panel.getByRole('link', { name: 'See all activity' }).click();
		await expect(page).toHaveURL(new RegExp(`${CHECKLIST}/activity#history$`));
		const changes = page
			.getByRole('list', { name: 'Changes, newest first' })
			.locator(':scope > li');
		await expect(changes).toHaveCount(8);

		// The owner's own edit is marked as that, and says so when no reason was given.
		await expect(changes.first()).toContainText('You changed 1 step, as the owner');
		await expect(changes.first()).toContainText('Edited directly by the owner');

		// A change: who, what and why, then the old line and the new one, the changed words marked.
		const newest = changes.nth(2);
		await expect(newest).toContainText('writer@kairan.test changed 1 step');
		await expect(newest).toContainText(
			'Payroll closes on the 20th: anyone added later is paid a month late.'
		);
		const marked = await newest.locator('mark').evaluateAll((all) => all.map((m) => m.textContent));
		expect(marked).toEqual(['the ', 'system', 'before the 20th of the month']);
		// Read out as words, not colours.
		await expect(newest.getByText('Removed:', { exact: true })).toHaveCount(1);
		await expect(newest.getByText('Added:', { exact: true })).toHaveCount(1);

		// One that people agreed to: what each of them said, the objection and its reason first.
		const agreed = changes.nth(1);
		await expect(agreed).toContainText('lead@kairan.test changed 2 steps');
		await expect(agreed.getByRole('list', { name: 'Answers' }).getByRole('listitem')).toHaveText([
			/trainer@kairan.test objected.*The training room is only free until 10:00/s,
			/approver@kairan.test agreed/,
			/You\s+did not answer, counted as agreeing/
		]);

		await expect(changes.nth(3)).toContainText('approver@kairan.test moved 1 step');
		await expect(changes.nth(3)).toContainText('Moved up 2 places');
		await expect(changes.nth(3)).toContainText('6. Go through the fire safety rules');
		await expect(changes.last()).toContainText('You created it');
		await expect(changes.last()).toContainText('Who can see it: Whole team → HR, People leads');
		await expect(changes.last()).toContainText('and 6 more steps');
		// The times are the reader's own; the page does not wait for anything to write them.
		await expect(newest.locator('time')).toHaveAttribute('datetime', /^\d{4}-\d\d-\d\dT/);
		expect(problems).toEqual([]);
	});

	test('names people by label for anyone but the team owner, and marks their own change', async ({
		page
	}) => {
		await signInAs(page, EDITOR);
		await page.goto(CHECKLIST);
		const panel = await openPanel(page);
		await expect(panel).not.toContainText('@kairan.test');
		await expect(
			panel
				.getByRole('list', { name: 'Latest changes, newest first' })
				.locator(':scope > li')
				.first()
		).toContainText(/Member \d+ changed 1 step, as the owner/);
		await page.goto(`${CHECKLIST}/activity`);
		const history = page.getByRole('region', { name: 'History' });
		const changes = history
			.getByRole('list', { name: 'Changes, newest first' })
			.locator(':scope > li');
		await expect(changes).toHaveCount(8);
		await expect(history).not.toContainText('@kairan.test');
		await expect(changes.first()).toContainText(/Member \d+ changed 1 step, as the owner/);
		await expect(changes.nth(4)).toContainText('You changed 1 step and removed 1 step');
	});

	test('on a phone it is a sheet from the bottom, and nothing runs off the page', async ({
		page
	}) => {
		test.skip(!isPhone(page), 'Wider screens show it as a drawer or beside the text.');
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		const panel = await openPanel(page);
		const screen = page.viewportSize()!;
		// It slides up; wait for it to rest.
		await expect
			.poll(async () =>
				Math.abs(
					(await panel.boundingBox())!.y + (await panel.boundingBox())!.height - screen.height
				)
			)
			.toBeLessThanOrEqual(1);
		const at = (await panel.boundingBox())!;
		// A sheet: the full width, resting on the bottom edge, with page left above it.
		expect(at.x).toBeLessThanOrEqual(1);
		expect(at.width).toBeGreaterThanOrEqual(screen.width - 1);
		expect(Math.abs(at.y + at.height - screen.height)).toBeLessThanOrEqual(1);
		expect(at.y).toBeGreaterThan(0);
		await expect.poll(() => noSideways(page)).toBeLessThanOrEqual(0);

		// Escape closes it, and so does a tap outside it.
		await page.keyboard.press('Escape');
		await expect(panel).toBeHidden();
		await round(page).click();
		await expect(panel).toBeVisible();
		await page.mouse.click(screen.width / 2, 8);
		await expect(panel).toBeHidden();
		await round(page).click();
		await panel.getByRole('button', { name: 'Close' }).click();
		await expect(panel).toBeHidden();
	});

	test.describe('without script', () => {
		test.use({ javaScriptEnabled: false });

		test('the sheet opens and closes on Escape or a tap outside', async ({ page }) => {
			test.skip(!isPhone(page), 'Only a phone shows it as a sheet.');
			await signInAs(page, OWNER);
			await page.goto(CHECKLIST);
			const panel = page.getByRole('complementary', { name: 'Activity' });
			await round(page).click();
			await expect(panel).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(panel).toBeHidden();
			await round(page).click();
			await page.mouse.click(page.viewportSize()!.width / 2, 8);
			await expect(panel).toBeHidden();
		});
	});

	test('on a wide screen it sits beside the text, and folding it away is remembered', async ({
		page
	}) => {
		test.skip(!wide(page), 'Smaller screens show it as a drawer.');
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		// Where the focus goes needs the page's scripts. Before they run, folding is the form's plain
		// post, which a busy machine can take longer than a moment to answer.
		await page.waitForLoadState('networkidle');
		const panel = page.getByRole('complementary', { name: 'Activity' });
		await expect(panel).toBeVisible();
		// Beside the text, never over it.
		const title = await page.getByRole('heading', { level: 1 }).boundingBox();
		const side = await panel.boundingBox();
		expect(title!.x + title!.width).toBeLessThanOrEqual(side!.x);

		// The round button is there only while the panel is away.
		const button = round(page);
		await expect(button).toHaveCount(0);
		const foldAway = panel.getByRole('button', { name: 'Fold the activity panel away' });
		await foldAway.click();
		await expect(panel).toBeHidden();
		await expect(button).toBeVisible();
		await page.reload();
		await expect(panel).toBeHidden();
		await page.waitForLoadState('networkidle');
		// From the keyboard, the focus goes to the button that undoes the last one.
		await button.focus();
		await page.keyboard.press('Enter');
		await expect(panel).toBeVisible();
		await expect(button).toHaveCount(0);
		await expect(foldAway).toBeFocused();
		await page.reload();
		await expect(panel).toBeVisible();
	});
});

/** A whole rem is 16px here; the least width is 22 of them. */
const LEAST = 352;
const box = async (page: Page, what: 'panel' | 'page') =>
	(await page.locator(what === 'panel' ? '#activity-panel' : 'main').boundingBox())!;
const shareCookie = async (page: Page) =>
	(await page.context().cookies()).find((c) => c.name === 'kairan_activity_share')?.value;

test.describe('TSK-5E9D17 the panel’s place, its width and its full page', () => {
	test('while it is away, a round button at the bottom right brings it', async ({ page }) => {
		await signInAs(page, OWNER);
		if (wide(page))
			await page
				.context()
				.addCookies([{ name: 'kairan_activity', value: 'folded', url: originOf(test.info()) }]);
		await page.goto(CHECKLIST);
		const button = round(page);
		const at = (await button.boundingBox())!;
		const screen = page.viewportSize()!;
		expect(at.width).toBe(at.height);
		expect(screen.width - (at.x + at.width)).toBeLessThan(40);
		expect(screen.height - (at.y + at.height)).toBeLessThan(40);
		await button.click();
		await expect(page.getByRole('complementary', { name: 'Activity' })).toBeVisible();

		// Nothing in the bar at the top covers the way back to the documents.
		const way = (await page
			.getByRole('navigation', { name: 'Breadcrumb', includeHidden: true })
			.getByRole('link', { name: 'Documents', includeHidden: true })
			.boundingBox())!;
		const seen = (await page
			.getByRole('button', { name: /^Who can see this: /, includeHidden: true })
			.boundingBox())!;
		expect(way.x).toBeGreaterThanOrEqual(0);
		expect(way.x + way.width).toBeLessThanOrEqual(seen.x);
	});

	test('its edge is dragged to widen it, from its usual width to half the page, and it stays so', async ({
		page
	}) => {
		test.skip(!wide(page), 'Only a wide screen docks the panel.');
		const problems: string[] = [];
		page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		const edge = page.getByRole('separator', { name: 'Width of the activity panel' });
		await expect(edge).toBeVisible();
		const main = await box(page, 'page');
		expect((await box(page, 'panel')).width).toBe(LEAST);

		const dragTo = async (x: number) => {
			const from = await box(page, 'panel');
			await page.mouse.move(from.x + 4, 450);
			await page.mouse.down();
			await page.mouse.move(x + 60, 450);
			await page.mouse.move(x + 4, 450);
			const during = await box(page, 'panel');
			await page.mouse.up();
			return during;
		};
		const right = main.x + main.width;

		// The edge follows the pointer, and the text makes room.
		const during = await dragTo(right - 450);
		expect(during.width).toBeCloseTo(450, 0);
		const kept = await box(page, 'panel');
		// Let go, it settles on a whole percent of the page: half a percent away at most.
		expect(Math.abs(kept.width - 450)).toBeLessThanOrEqual(main.width / 200 + 1);
		expect(await shareCookie(page)).toBe('44');
		const title = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
		expect(title.x + title.width).toBeLessThanOrEqual(kept.x);

		// Never past half the page, however far it is dragged.
		expect((await dragTo(main.x + 20)).width).toBeCloseTo(main.width / 2, 0);
		expect((await box(page, 'panel')).width).toBeCloseTo(main.width / 2, 0);
		await expect(edge).toHaveAttribute('aria-valuenow', '50');
		// The bar still fits: nothing pushes the page sideways or runs under the panel.
		const share = (await page
			.getByRole('button', { name: 'Share', exact: true })
			.first()
			.boundingBox())!;
		expect(share.x + share.width).toBeLessThanOrEqual((await box(page, 'panel')).x);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
		).toBeLessThanOrEqual(0);

		// The same width after a reload.
		await page.reload();
		expect((await box(page, 'panel')).width).toBeCloseTo(main.width / 2, 0);

		// And never narrower than it was to begin with.
		expect((await dragTo(right - 100)).width).toBe(LEAST);
		expect((await box(page, 'panel')).width).toBe(LEAST);
		await page.reload();
		expect((await box(page, 'panel')).width).toBe(LEAST);
		expect(problems).toEqual([]);
	});

	test('the edge works from the keyboard too', async ({ page }) => {
		test.skip(!wide(page), 'Only a wide screen docks the panel.');
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		const main = await box(page, 'page');
		const edge = page.getByRole('separator', { name: 'Width of the activity panel' });
		await edge.focus();
		await page.keyboard.press('End');
		expect((await box(page, 'panel')).width).toBeCloseTo(main.width / 2, 0);
		await page.keyboard.press('ArrowRight');
		await expect(edge).toHaveAttribute('aria-valuenow', '48');
		expect((await box(page, 'panel')).width).toBeCloseTo(main.width * 0.48, 0);
		await page.keyboard.press('Home');
		expect((await box(page, 'panel')).width).toBe(LEAST);
	});

	test('the same lists have a page of their own, one link away', async ({ page }) => {
		const problems: string[] = [];
		page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		await page.waitForLoadState('networkidle');
		const panel = await openPanel(page);
		await panel.getByRole('link', { name: 'Open the activity on a full page' }).click();
		await expect(page).toHaveURL(new RegExp(`${CHECKLIST}/activity$`));
		await expect(page).toHaveTitle(/^Activity in New starter checklist/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Activity');
		await expect(page.getByRole('heading', { level: 2 })).toHaveText([
			/^Pending\s*4\s*2 wait for your answer$/,
			/^Conflicts\s*1\s*$/,
			'History'
		]);
		const changes = page
			.getByRole('list', { name: 'Changes, newest first' })
			.locator(':scope > li');
		await expect(changes).toHaveCount(8);
		await expect(changes.first()).toContainText('You changed 1 step, as the owner');
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
		).toBeLessThanOrEqual(0);
		await page.getByRole('link', { name: 'Open document' }).click();
		await expect(page).toHaveURL(new RegExp(`${CHECKLIST}$`));
		expect(problems).toEqual([]);
	});
});

test.describe('TSK-5E9D17 the saved width, without script', () => {
	test.use({ javaScriptEnabled: false });

	test('is drawn by the server, and anything else in the cookie is the usual width', async ({
		page
	}) => {
		test.skip(!wide(page), 'Only a wide screen docks the panel.');
		const problems: string[] = [];
		page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
		await signInAs(page, OWNER);
		const save = (value: string) =>
			page
				.context()
				.addCookies([{ name: 'kairan_activity_share', value, url: originOf(test.info()) }]);
		await save('50');
		await page.goto(CHECKLIST);
		const main = await box(page, 'page');
		expect((await box(page, 'panel')).width).toBeCloseTo(main.width / 2, 0);
		// The sidebar folded, the page is wider, and so is half of it.
		await page
			.context()
			.addCookies([{ name: 'kairan_sidebar', value: 'collapsed', url: originOf(test.info()) }]);
		await page.goto(CHECKLIST);
		const wider = await box(page, 'page');
		expect(wider.width).toBeGreaterThan(main.width);
		expect((await box(page, 'panel')).width).toBeCloseTo(wider.width / 2, 0);
		for (const odd of ['900', '4%22%3E%3Cb%3E', '-3']) {
			await save(odd);
			await page.goto(CHECKLIST);
			expect((await box(page, 'panel')).width, odd).toBe(LEAST);
		}
		expect(problems).toEqual([]);
	});
});

test.describe('TSK-28DC9B the fold, without script', () => {
	test.use({ javaScriptEnabled: false });

	test('folds the panel away and back through the server, and stays on the document', async ({
		page
	}) => {
		test.skip(!wide(page), 'Only a wide screen docks the panel.');
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		const panel = page.getByRole('complementary', { name: 'Activity' });
		await expect(panel).toBeVisible();
		await panel.getByRole('button', { name: 'Fold the activity panel away' }).click();
		await expect(page).toHaveURL(new RegExp(`${CHECKLIST}$`));
		await expect(panel).toBeHidden();
		await round(page).click();
		await expect(panel).toBeVisible();
	});
});
