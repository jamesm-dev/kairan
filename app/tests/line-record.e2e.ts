import { expect, test } from '@playwright/test';
import {
	CHECKLIST,
	noSideways,
	OWNER,
	signInAs,
	untilShown,
	VIEWER,
	windowFor
} from './agreeing.ts';

/**
 * TSK-B808FA Selecting a line shows why it says that. The demo document "New starter checklist": the lead
 * changed "Meet at reception" to 9:30, after the approver agreed, the trainer objected and the owner (who
 * is reading) said nothing before the deadline. Only read here, never saved.
 */
const LINK = /^Why it says this: Meet at reception at 9:30$/;

test.describe('TSK-B808FA the record of one line', () => {
	test('a tap on a step shows its author, answers, silent answer and reason, nothing sideways', async ({
		page
	}) => {
		const problems: string[] = [];
		page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
		page.on('pageerror', (e) => problems.push(e.message));
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		await page.waitForLoadState('networkidle');
		await expect(page.getByRole('region', { name: 'Why it says this' })).toHaveCount(0);
		await page.getByRole('link', { name: LINK }).click();

		await expect(page).toHaveURL(/\?line=[0-9a-f-]{36}#line-record$/);
		const record = page.getByRole('region', { name: 'Why it says this' });
		await expect(record).toBeVisible();
		const entries = record
			.getByRole('list', { name: 'This line, oldest first' })
			.locator(':scope > li');
		// The practice checker (the default on a laptop) flags 9:30 against the 9:00 it replaces, and the line's
		// record says so, in two more entries that come a moment after the server starts.
		await untilShown(page, entries.nth(3));
		await expect(entries).toHaveCount(4);
		await expect(entries.nth(0)).toContainText('You wrote it when the document was made.');
		await expect(entries.nth(1)).toContainText('lead@kairan.test changed it.');
		await expect(entries.nth(1)).toContainText('Why: Reception opens at 9:30 now');
		await expect(entries.nth(2)).toContainText(
			'Kairan practice checker found a clash over it with another line.'
		);
		await expect(entries.nth(3)).toContainText(
			'Kairan practice checker asked a person to answer a clash over it.'
		);
		const answers = entries.nth(1).getByRole('list', { name: 'Answers' }).locator(':scope > li');
		await expect(answers).toHaveText([
			/^trainer@kairan\.test objected: The training room is only free until 10:00/,
			'approver@kairan.test agreed.',
			'You did not answer by the deadline, counted as agreeing.'
		]);
		expect(await noSideways(page)).toBeLessThanOrEqual(0);
		expect(problems).toEqual([]);

		await page.getByRole('link', { name: 'Close' }).click();
		await expect(page.getByRole('region', { name: 'Why it says this' })).toHaveCount(0);
	});

	test('works without script, and the same 404 for anyone who cannot read the document', async ({
		browser
	}, info) => {
		const owner = await windowFor(browser, OWNER, info, false);
		await owner.goto(CHECKLIST);
		await owner.getByRole('link', { name: LINK }).click();
		await expect(owner.getByRole('region', { name: 'Why it says this' })).toBeVisible();
		const line = new URL(owner.url()).search;
		await owner.context().close();

		const viewer = await windowFor(browser, VIEWER, info);
		const response = await viewer.goto(`${CHECKLIST}${line}`);
		expect(response?.status()).toBe(404);
		const missing = await viewer.goto('/documents/00000000-0000-4000-8000-0000000009ff' + line);
		expect(missing?.status()).toBe(404);
		await viewer.context().close();
	});

	test('TSK-7082BB it opens beside the text, as a sheet from the bottom on a phone, and Escape closes it', async ({
		page
	}) => {
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		await page.waitForLoadState('networkidle');
		await page.getByRole('link', { name: LINK }).click();
		const record = page.getByRole('region', { name: 'Why it says this' });
		await expect(record).toBeVisible();
		const screen = page.viewportSize()!;
		const at = async () => (await record.boundingBox())!;
		if (screen.width < 768) {
			// A sheet: the full width, resting on the bottom edge, with the page left above it.
			await expect
				.poll(async () => Math.abs((await at()).y + (await at()).height - screen.height))
				.toBeLessThanOrEqual(1);
			expect((await at()).x).toBeLessThanOrEqual(1);
			expect((await at()).width).toBeGreaterThanOrEqual(screen.width - 1);
			expect((await at()).y).toBeGreaterThan(0);
		} else {
			// A side peek: the full height at the right edge, with the text still there to read beside it.
			await expect
				.poll(async () => screen.width - ((await at()).x + (await at()).width))
				.toBeLessThan(20);
			expect((await at()).y).toBeLessThanOrEqual(1);
			expect((await at()).height).toBeGreaterThanOrEqual(screen.height - 1);
			const title = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
			expect(title.x).toBeLessThan((await at()).x);
		}
		expect(await noSideways(page)).toBeLessThanOrEqual(0);

		// The keyboard is in it, and Escape closes it, back at the line.
		await expect(record).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(/#line-[0-9a-f-]{36}$/);
		await expect(record).toHaveCount(0);
	});

	test('TSK-7082BB beside the text it is as wide as the activity panel, and widening it widens both', async ({
		page
	}) => {
		test.skip(
			(page.viewportSize()?.width ?? 0) < 1280,
			'Only a wide screen docks the activity panel.'
		);
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		await page.waitForLoadState('networkidle');
		await page.getByRole('link', { name: LINK }).click();
		const record = page.getByRole('region', { name: 'Why it says this' });
		await expect(record).toBeVisible();
		// It slides in from the edge for 0.3 s: its width is right at once, but its edge is only where the
		// pointer will take hold once it has arrived.
		await record.evaluate((peek) =>
			Promise.all(peek.getAnimations().map((slide) => slide.finished))
		);
		const width = async (what: string) => (await page.locator(what).boundingBox())!.width;
		const half = (await width('main')) / 2;
		// As narrow as the activity panel it covers, 22rem, until widened.
		await expect.poll(() => width('#line-record')).toBe(352);
		expect(await width('#activity-panel')).toBe(352);

		// Its edge widens it, from the keyboard as from the pointer, and the panel under it with it.
		const edge = page.getByRole('separator', { name: 'Width of this panel' });
		await edge.focus();
		await page.keyboard.press('End');
		await expect.poll(() => width('#line-record')).toBeCloseTo(half, 0);
		expect(await width('#activity-panel')).toBeCloseTo(half, 0);
		await expect(edge).toHaveAttribute('aria-valuenow', '50');
		const from = (await page.locator('#line-record').boundingBox())!;
		await page.mouse.move(from.x + 4, 450);
		await page.mouse.down();
		await page.mouse.move(from.x + 200, 450);
		await page.mouse.move(from.x + 1000, 450);
		await page.mouse.up();
		await expect.poll(() => width('#line-record')).toBe(352);
		expect(await width('#activity-panel')).toBe(352);
	});

	test("a tap on the step's words, and Enter on its link, each open the record", async ({
		page
	}) => {
		await signInAs(page, OWNER);
		await page.goto(CHECKLIST);
		await page.waitForLoadState('networkidle');
		await page
			.getByRole('listitem')
			.filter({ hasText: 'Meet at reception at 9:30' })
			.first()
			.click({ position: { x: 20, y: 6 } });
		await expect(page).toHaveURL(/\?line=[0-9a-f-]{36}#line-record$/);
		await expect(page.getByRole('region', { name: 'Why it says this' })).toBeVisible();

		// Closing comes back to the line, not the top of the page.
		await page.getByRole('link', { name: 'Close' }).click();
		await expect(page).toHaveURL(/#line-[0-9a-f-]{36}$/);
		await expect(page.getByRole('region', { name: 'Why it says this' })).toHaveCount(0);

		await page.getByRole('link', { name: LINK }).focus();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('region', { name: 'Why it says this' })).toBeVisible();
		expect(await noSideways(page)).toBeLessThanOrEqual(0);
	});
});
