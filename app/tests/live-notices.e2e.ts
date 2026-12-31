import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { SEVERAL_PEOPLE, send, submit } from './agreeing.ts';
import { startTeam } from './start-team.ts';

/**
 * TSK-372AA7, TSK-E4C688 and TSK-B3DBC5 (the local channel): one person's open page shows another's change
 * without a reload, and a notice opens and is marked read without script.
 *
 * Ana and Ben have a team of their own, made here. In the demo team any other test that changes a document
 * signals its owner, and the exact counts of requests below would then fail at random.
 */
const PASSWORD = 'correct horse battery';
const originOf = (info: TestInfo) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

/** A driven browser listens only when asked (src/lib/live/listen.ts): a stream held open is never "network idle". */
const listening = (page: Page) =>
	page.addInitScript(() => localStorage.setItem('kairan-live', 'on'));

async function signUp(page: Page, email: string, to: string) {
	await page.goto(`/signin?to=${encodeURIComponent(to)}`);
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
}

/** A new window for a person of the team made below, signed in at the password step (no email lookup). */
async function windowOf(browser: Browser, email: string, info: TestInfo, script = true) {
	const context = await browser.newContext({ ...info.project.use, javaScriptEnabled: script });
	const page = await context.newPage();
	const response = await page.request.post('/signin?/password', {
		form: { email, password: PASSWORD },
		headers: { origin: originOf(info) }
	});
	expect(response.ok()).toBe(true);
	return page;
}

test.describe('TSK-372AA7 live notices', () => {
	test.describe.configure({ ...SEVERAL_PEOPLE, mode: 'serial', timeout: 120_000 });

	let ana = '';
	let ben = '';

	test.beforeAll(async ({ browser }, info) => {
		test.setTimeout(180_000);
		const tag = `${info.project.name}-${Math.random().toString(36).slice(2, 8)}`;
		ana = `live-ana-${tag}@example.test`;
		ben = `live-ben-${tag}@example.test`;
		const owner = await browser.newContext({ ...info.project.use });
		const joiner = await browser.newContext({ ...info.project.use });
		try {
			const first = await owner.newPage();
			await startTeam(first, { email: ana, password: PASSWORD });
			await first.getByLabel('Role they get').selectOption({ label: 'Editor' });
			await first.getByRole('button', { name: 'Create invite link' }).click();
			const link = await first.getByLabel('Your invite link').inputValue();
			const second = await joiner.newPage();
			const path = new URL(link).pathname;
			await signUp(second, ben, path);
			await expect(second).toHaveURL(new RegExp(`${path}$`));
			await second.getByRole('button', { name: /^Join / }).click();
			await expect(second).toHaveURL(/\/dashboard$/);
		} finally {
			await owner.close();
			await joiner.close();
		}
	});

	/** A new document of Ana's, open to her whole team. */
	async function documentOf(page: Page, info: TestInfo) {
		const title = `E2E live ${info.project.name} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
		const made = await send(page, '/documents/new?/create', {
			title,
			text: '## Start\n\n1. First step\n2. Second step\n'
		});
		const path = new URL(made.headers()['location'] ?? '', made.url()).pathname;
		expect(path, await made.text()).toMatch(/^\/documents\/[0-9a-f-]{36}$/);
		return { title, path };
	}

	test("Ana's open Dashboard shows Ben's change within 2 seconds, with no reload", async ({
		browser
	}, info) => {
		const page = await windowOf(browser, ana, info);
		const { title, path } = await documentOf(page, info);
		const other = await windowOf(browser, ben, info);
		try {
			// Her page is open and connected before Ben does anything. (A page that holds a stream open is
			// never "network idle": the wait is for the stream itself.)
			await listening(page);
			let streams = 0;
			let reloads = 0;
			page.on('request', (r) => {
				if (r.url().includes('/notices/stream')) streams++;
				if (r.url().includes('__data.json')) reloads++;
			});
			const connected = page.waitForResponse((r) => r.url().includes('/notices/stream'));
			await page.goto('/dashboard');
			await connected;
			await page.evaluate(() => ((window as unknown as { kept: boolean }).kept = true));
			const updates = page.getByRole('list', { name: 'Updates', exact: true });
			await expect(updates.getByText(title)).toHaveCount(0);
			// Sitting idle, the page makes no new request: it neither reconnects nor reads its list again.
			await page.waitForTimeout(1_000);
			const idleFrom = reloads;
			await page.waitForTimeout(4_000);
			expect(reloads - idleFrom).toBe(0);
			expect(streams).toBe(1);

			await other.goto(`${path}/edit`);
			await submit(
				other,
				'Second step',
				'Second step, twice',
				'Once was not enough',
				'Submit changes'
			);
			// The change is sent: from here, two seconds.
			await expect(updates.getByText(title)).toBeVisible({ timeout: 2_000 });
			await expect(updates).toContainText('the document changed');
			await expect(updates).toContainText('Once was not enough');
			// It is the same page: nothing was reloaded.
			expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
			expect(new URL(page.url()).pathname).toBe('/dashboard');
			// The signal did it: one stream the whole time, and one read of the list, not a loop.
			await page.waitForTimeout(1_500);
			expect(streams).toBe(1);
			expect(reloads - idleFrom).toBe(1);
		} finally {
			await page.context().close();
			await other.context().close();
		}
	});

	test('a page other than the Dashboard shows the new notice in its bar, live', async ({
		browser
	}, info) => {
		const page = await windowOf(browser, ana, info);
		const { title, path } = await documentOf(page, info);
		const other = await windowOf(browser, ben, info);
		try {
			await listening(page);
			const connected = page.waitForResponse((r) => r.url().includes('/notices/stream'));
			await page.goto('/documents');
			await connected;
			const region = page.locator('div.sr-only[aria-live="polite"]');
			const before = await region.textContent();
			await other.goto(`${path}/edit`);
			await submit(other, 'Second step', 'Second step, again', 'Just once more', 'Submit changes');
			const bar = page.getByRole('link', { name: /new notices?/ });
			await expect(bar).toContainText(title, { timeout: 2_000 });
			expect((await bar.boundingBox())!.height).toBeGreaterThanOrEqual(44);
			// A screen reader hears the count change: the region is always on the page.
			await expect(region).not.toHaveText(before ?? '', { timeout: 2_000 });
			await expect(region).toContainText(/new notices?/);
		} finally {
			await page.context().close();
			await other.context().close();
		}
	});

	test('a hidden tab does not read its list until it is shown again', async ({ browser }, info) => {
		const page = await windowOf(browser, ana, info);
		const { title, path } = await documentOf(page, info);
		const other = await windowOf(browser, ben, info);
		try {
			await listening(page);
			let reloads = 0;
			page.on('request', (r) => {
				if (r.url().includes('__data.json')) reloads++;
			});
			const connected = page.waitForResponse((r) => r.url().includes('/notices/stream'));
			await page.goto('/dashboard');
			await connected;
			await page.waitForTimeout(1_000);
			const hide = (hidden: boolean) =>
				page.evaluate((h) => {
					Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
					document.dispatchEvent(new Event('visibilitychange'));
				}, hidden);
			await hide(true);
			const from = reloads;
			await other.goto(`${path}/edit`);
			await submit(
				other,
				'Second step',
				'Second step, hidden',
				'Nobody is looking',
				'Submit changes'
			);
			await page.waitForTimeout(2_500);
			// The signal came, and the page did not read its list: nothing was shown to anyone.
			expect(reloads - from).toBe(0);
			const updates = page.getByRole('list', { name: 'Updates', exact: true });
			await expect(updates.getByText(title)).toHaveCount(0);
			await hide(false);
			await expect(updates.getByText(title)).toBeVisible({ timeout: 2_000 });
			await page.waitForTimeout(1_000);
			expect(reloads - from).toBe(1);
		} finally {
			await page.context().close();
			await other.context().close();
		}
	});

	test('a page without script opens a notice, which then reads as read', async ({
		browser
	}, info) => {
		const page = await windowOf(browser, ana, info, false);
		const { title, path } = await documentOf(page, info);
		const other = await windowOf(browser, ben, info);
		try {
			await other.goto(`${path}/edit`);
			await submit(
				other,
				'Second step',
				'Second step, once more',
				'Needs saying',
				'Submit changes'
			);
			await page.goto('/dashboard');
			const item = page
				.getByRole('list', { name: 'Updates', exact: true })
				.getByRole('listitem')
				.filter({ hasText: title });
			await expect(item.getByText('New', { exact: true })).toBeVisible();
			const box = await item.getByRole('button').boundingBox();
			expect(box!.height).toBeGreaterThanOrEqual(44);
			await item.getByRole('button').click();
			await expect(page).toHaveURL(new RegExp(`${path}/activity$`));
			await page.goto('/dashboard');
			await expect(
				page
					.getByRole('list', { name: 'Updates', exact: true })
					.getByRole('listitem')
					.filter({ hasText: title })
					.getByText('New', { exact: true })
			).toHaveCount(0);
		} finally {
			await page.context().close();
			await other.context().close();
		}
	});
});
