import { expect, test, type Page, type TestInfo } from '@playwright/test';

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

async function openPanel(page: Page) {
	const panel = page.getByRole('complementary', { name: 'Activity' });
	if (!wide(page)) {
		await expect(panel).toBeHidden();
		await page.getByRole('button', { name: 'Activity', exact: true }).click();
	}
	await expect(panel).toBeVisible();
	return panel;
}

test.describe('TSK-28DC9B the activity panel beside a document', () => {
	test('TSK-BA34F3 shows Pending, Conflicts, then History, each change old against new', async ({
		page
	}) => {
		const problems: string[] = [];
		page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
		page.on('pageerror', (e) => problems.push(e.message));
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		const panel = await openPanel(page);

		await expect(panel.getByRole('heading', { level: 3 })).toHaveText([
			/^Pending\s*0$/,
			/^Conflicts\s*0$/,
			'History'
		]);
		const changes = panel
			.getByRole('list', { name: 'Changes, newest first' })
			.locator(':scope > li');
		await expect(changes).toHaveCount(8);

		// The owner's own edit is marked as that, and says so when no reason was given.
		await expect(changes.first()).toContainText('You changed 1 step, as the owner');
		await expect(changes.first()).toContainText('Edited directly by the owner');

		// A change: who, what and why, then the old line and the new one, the changed words marked.
		const newest = changes.nth(1);
		await expect(newest).toContainText('writer@kairan.test changed 1 step');
		await expect(newest).toContainText(
			'Payroll closes on the 20th: anyone added later is paid a month late.'
		);
		const marked = await newest.locator('mark').evaluateAll((all) => all.map((m) => m.textContent));
		expect(marked).toEqual(['the ', 'system', 'before the 20th of the month']);
		// Read out as words, not colours.
		await expect(newest.getByText('Removed:', { exact: true })).toHaveCount(1);
		await expect(newest.getByText('Added:', { exact: true })).toHaveCount(1);

		await expect(changes.nth(3)).toContainText('approver@kairan.test moved 1 step');
		await expect(changes.nth(3)).toContainText('Moved up 2 places');
		await expect(changes.nth(3)).toContainText('6. Go through the fire safety rules');
		await expect(changes.last()).toContainText('You created it');
		await expect(changes.last()).toContainText('Who can see it: Whole team → HR');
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
		const changes = panel
			.getByRole('list', { name: 'Changes, newest first' })
			.locator(':scope > li');
		await expect(changes).toHaveCount(8);
		await expect(panel).not.toContainText('@kairan.test');
		await expect(changes.first()).toContainText(/Member \d+ changed 1 step, as the owner/);
		await expect(changes.nth(4)).toContainText('You changed 1 step and removed 1 step');
	});

	test('on a phone it is a drawer over the page, closed until asked for', async ({ page }) => {
		test.skip(wide(page), 'A wide screen shows it beside the text instead.');
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		const panel = await openPanel(page);
		await panel.getByRole('button', { name: 'Close' }).click();
		await expect(panel).toBeHidden();
	});

	test('on a wide screen it sits beside the text, and folding it away is remembered', async ({
		page
	}) => {
		test.skip(!wide(page), 'Smaller screens show it as a drawer.');
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		const panel = page.getByRole('complementary', { name: 'Activity' });
		await expect(panel).toBeVisible();
		// Beside the text, never over it.
		const title = await page.getByRole('heading', { level: 1 }).boundingBox();
		const side = await panel.boundingBox();
		expect(title!.x + title!.width).toBeLessThanOrEqual(side!.x);

		const toggle = page.getByRole('button', { name: 'Activity', exact: true });
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		await panel.getByRole('button', { name: 'Fold the activity panel away' }).click();
		await expect(panel).toBeHidden();
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await page.reload();
		await expect(panel).toBeHidden();
		await toggle.click();
		await expect(panel).toBeVisible();
		await page.reload();
		await expect(panel).toBeVisible();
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
		await page.getByRole('button', { name: 'Activity', exact: true }).click();
		await expect(page).toHaveURL(new RegExp(`${CHECKLIST}$`));
		await expect(panel).toBeHidden();
		await page.getByRole('button', { name: 'Activity', exact: true }).click();
		await expect(panel).toBeVisible();
	});
});
