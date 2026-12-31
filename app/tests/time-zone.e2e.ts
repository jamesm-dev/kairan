import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { formatMoment } from '../src/lib/time-zone.ts';

const PASSWORD = 'demo-password';
const OWNER = 'demo@kairan.test';
/** The demo document with changes that wait for an answer, so a deadline is on show. */
const CHECKLIST = '/documents/00000000-0000-4000-8000-000000000107';
const ZONES = ['Asia/Tokyo', 'America/Los_Angeles'];

const originOf = (info: TestInfo) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

async function signInAs(page: Page, info = test.info()) {
	const response = await page.request.post('/signin?/password', {
		form: { email: OWNER, password: PASSWORD },
		headers: { origin: originOf(info) }
	});
	expect(response.ok()).toBe(true);
}

/** Both times as written, and checked against the zone they should be in. */
async function expectIn(page: Page, zone: string) {
	await page.goto(`${CHECKLIST}/activity`);
	// Its scripts start before the test leaves: a visit begun while they load stops them on an iPhone, and
	// SvelteKit then loads this page again, which called off the visit to the Dashboard (GitHub, 2026-12-25).
	await page.waitForLoadState('networkidle');
	const pending = page.getByText('Open until').first().locator('time');
	const at = new Date((await pending.getAttribute('datetime'))!);
	await expect(pending).toHaveText(formatMoment(at, zone));
	const written = await pending.innerText();
	await page.goto('/dashboard');
	const dash = page
		.getByRole('listitem')
		.filter({ hasText: 'for your answer' })
		.first()
		.locator('time');
	const due = new Date((await dash.getAttribute('datetime'))!);
	await expect(dash).toHaveText(formatMoment(due, zone));
	return { pending: written, dash: await dash.innerText() };
}

/** Anything the page says about a hydration mismatch, or any error. */
function watch(page: Page) {
	const problems: string[] = [];
	page.on('console', (m) => {
		if (m.type() === 'error' || /hydrat/i.test(m.text())) problems.push(m.text());
	});
	page.on('pageerror', (e) => problems.push(e.message));
	return problems;
}

test.describe('TSK-FE30AE the first visit with scripts', () => {
	test('ends up in the browser’s zone with no reload, and moving between pages keeps it', async ({
		browser
	}, info) => {
		const zone = 'Asia/Tokyo';
		const context = await browser.newContext({
			baseURL: info.project.use.baseURL,
			timezoneId: zone
		});
		const page = await context.newPage();
		const problems = watch(page);
		await signInAs(page, info);
		expect((await context.cookies()).some((c) => c.name === 'kairan_zone')).toBe(false);
		await page.goto(`${CHECKLIST}/activity`);
		const pending = page.getByText('Open until').first().locator('time');
		const at = new Date((await pending.getAttribute('datetime'))!);
		await expect(pending).toHaveText(formatMoment(at, zone));
		// A visit inside the app, with no full load, still writes it in the zone.
		await page.getByRole('link', { name: 'Open document' }).click();
		await expect(page).toHaveURL(new RegExp(`${CHECKLIST}$`));
		await page.goBack();
		await expect(page.getByText('Open until').first().locator('time')).toHaveText(
			formatMoment(at, zone)
		);
		expect(problems).toEqual([]);
		await context.close();
	});
});

for (const zone of ZONES) {
	test.describe(`TSK-FE30AE deadlines in ${zone}`, () => {
		test('with scripts on, then still with scripts off after that one visit', async ({
			browser
		}, info) => {
			const baseURL = info.project.use.baseURL;
			const on = await browser.newContext({ baseURL, timezoneId: zone });
			const page = await on.newPage();
			const problems = watch(page);
			await signInAs(page, info);
			// The browser saves its zone on the first visit.
			await page.goto('/dashboard');
			await page.waitForLoadState('networkidle');
			const saved = (await on.cookies()).find((c) => c.name === 'kairan_zone');
			expect(decodeURIComponent(saved?.value ?? '')).toBe(zone);
			const shown = await expectIn(page, zone);
			expect(shown.pending).not.toMatch(/UTC$/);
			expect(problems).toEqual([]);

			const state = await on.storageState();
			await on.close();
			const off = await browser.newContext({
				baseURL,
				timezoneId: zone,
				javaScriptEnabled: false,
				storageState: state
			});
			const plain = await off.newPage();
			const same = await expectIn(plain, zone);
			expect(same).toEqual(shown);
			await off.close();
		});
	});
}

test.describe('TSK-FE30AE deadlines with no saved zone', () => {
	test('are written in UTC, and say so, with scripts off', async ({ browser }, info) => {
		const baseURL = info.project.use.baseURL;
		const signedIn = await browser.newContext({ baseURL, timezoneId: 'Asia/Tokyo' });
		const first = await signedIn.newPage();
		await signInAs(first, info);
		const state = await signedIn.storageState();
		await signedIn.close();
		const off = await browser.newContext({
			baseURL,
			timezoneId: 'Asia/Tokyo',
			javaScriptEnabled: false,
			storageState: state
		});
		const page = await off.newPage();
		const shown = await expectIn(page, 'UTC');
		expect(shown.pending).toMatch(/ UTC$/);
		expect(shown.dash).toMatch(/ UTC$/);
		await off.close();
	});
});
