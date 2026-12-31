import {
	expect,
	test,
	type Browser,
	type Locator,
	type Page,
	type TestInfo
} from '@playwright/test';
import { CHECKLIST, OWNER, noSideways, signInAs, windowFor } from './agreeing.ts';

/**
 * TSK-E4B98C The editor works with a keyboard alone and at phone width. TSK-CF5A83 A draft that looks
 * finished offers "Submit this and raise it for approval?" once, never for a tiny edit.
 * Tests that change data run on the laptop project only, on documents with their own unique titles.
 */
const OFFICIAL = '## Start\n\nCheck the sign in sheet.\n';
const FINISHED =
	'## Start\n\nCheck the sign in sheet at the front desk, then send the signed form to the finance office before the end of the week.\n';
const OFFER = 'Submit this and raise it for approval?';

/** Presses Tab until `target` has the focus: what a person without a mouse does. */
async function tabTo(page: Page, target: Locator, most = 80) {
	for (let i = 0; i < most; i++) {
		if (await target.evaluate((el) => el === document.activeElement)) return;
		await page.keyboard.press('Tab');
	}
	throw new Error('Tab never reached the control');
}

/** The focused control shows a ring or an outline: not nothing. */
async function showsFocus(target: Locator) {
	const look = await target.evaluate((el) => {
		let node: Element | null = el;
		// The text box shows its focus on the frame around it.
		for (let i = 0; i < 3 && node; i++, node = node.parentElement) {
			const s = getComputedStyle(node);
			if ((s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none')
				return true;
		}
		return false;
	});
	expect(look).toBe(true);
}

/** Makes a document through the keyboard-free parts of the form (the setup, not the thing tested). */
async function newDocument(page: Page, title: string): Promise<string> {
	await page.goto('/documents/new');
	await page.waitForLoadState('networkidle');
	await page.getByLabel('Title', { exact: true }).fill(title);
	await page.getByRole('button', { name: /^Who can see this:/ }).click();
	const drawer = page.locator('#place-drawer');
	for (const box of await drawer.getByRole('checkbox').all()) await box.uncheck();
	await drawer.getByRole('button', { name: 'Done' }).click();
	await page.getByLabel('Markdown', { exact: true }).fill(OFFICIAL);
	await page.getByRole('button', { name: 'Create document' }).click();
	await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
	return new URL(page.url()).pathname.split('/').pop()!;
}

/** Waits for the editor's own save to be answered. */
const saved = (page: Page) =>
	page.waitForResponse((r) => r.request().method() === 'POST' && /\/edit\?\//.test(r.url()));

const unique = (what: string, project: string) =>
	`E2E ${what} ${project} ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

test.describe('TSK-E4B98C phone width', () => {
	test('the new-document page and the edit page do not scroll sideways', async ({ page }) => {
		await signInAs(page, OWNER);
		await page.goto('/documents/new');
		await page.waitForLoadState('networkidle');
		await page
			.getByLabel('Markdown', { exact: true })
			.fill('x'.repeat(300) + '\n\n' + 'word '.repeat(80));
		expect(await noSideways(page)).toBeLessThanOrEqual(0);
		await page.goto(`${CHECKLIST}/edit`);
		await page.waitForLoadState('networkidle');
		await expect(page.getByLabel('Markdown', { exact: true })).toBeVisible();
		expect(await noSideways(page)).toBeLessThanOrEqual(0);
	});
});

test.describe('TSK-E4B98C and TSK-CF5A83 by keyboard alone', () => {
	test.beforeEach(({ browserName }, info) => {
		void browserName;
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
	});

	test('edit, link, save, accept the offer and reach the review', async ({ page }, info) => {
		await signInAs(page, OWNER);
		const id = await newDocument(page, unique('keys', info.project.name));
		await page.goto(`/documents/${id}/edit`);
		await page.waitForLoadState('networkidle');

		// The toolbar is one stop, and shows where the focus is.
		const bold = page.getByRole('button', { name: 'Bold' });
		const box = page.getByLabel('Markdown', { exact: true });
		await tabTo(page, page.getByRole('button', { name: 'Heading' }));
		await showsFocus(page.getByRole('button', { name: 'Heading' }));
		await page.keyboard.press('ArrowRight');
		await expect(bold).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(box).toBeFocused();
		await showsFocus(box);

		// Write, with a shortcut, and a link chosen from the list with the arrows and Enter.
		await page.keyboard.press('Control+a');
		await page.keyboard.type(FINISHED.trimEnd());
		await page.keyboard.press('Enter');
		await page.keyboard.type('See [[');
		const list = page.getByRole('listbox', { name: 'Documents to link to' });
		await expect(list).toBeVisible();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('Enter');
		await expect(list).toBeHidden();
		await expect(box).toHaveValue(/See \[\[.+\]\]/);
		// Escape closes the list and leaves the text alone.
		await page.keyboard.type(' and [[');
		await expect(list).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(list).toBeHidden();
		await expect(box).toBeFocused();
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Control+b');

		// Save from the keyboard: the offer appears once and holds the focus.
		await page.keyboard.press('Control+s');
		await expect(page.getByText(OFFER)).toBeVisible();
		const yes = page.getByRole('button', { name: /^Yes, review and submit/ });
		await tabTo(page, yes);
		await showsFocus(yes);
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(new RegExp(`/documents/${id}/edit/review$`));
	});

	test('"No" ends the offer for that draft, and a tiny edit is never offered', async ({
		page
	}, info) => {
		await signInAs(page, OWNER);
		const id = await newDocument(page, unique('no', info.project.name));
		await page.goto(`/documents/${id}/edit`);
		await page.waitForLoadState('networkidle');
		const box = page.getByLabel('Markdown', { exact: true });
		const save = page.getByRole('button', { name: 'Save draft' });

		// One word changed: saved, no offer.
		await box.fill(OFFICIAL.replace('Check', 'Verify'));
		await expect(save).toBeEnabled();
		await tabTo(page, save);
		await Promise.all([saved(page), page.keyboard.press('Enter')]);
		await expect(save).toBeEnabled();
		await expect(page.getByText(OFFER)).toHaveCount(0);

		// A real change: offered, and Tab then Enter says no.
		await box.fill(FINISHED);
		await expect(save).toBeEnabled();
		await tabTo(page, save);
		await page.keyboard.press('Enter');
		const yes = page.getByRole('button', { name: /^Yes, review and submit/ });
		await tabTo(page, yes);
		await page.keyboard.press('Tab');
		await expect(page.getByRole('button', { name: /^No, keep editing/ })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page.getByText(OFFER)).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`/documents/${id}/edit$`));

		// Never again for this draft, even after more saves and a reload.
		await expect(save).toBeEnabled();
		await box.fill(FINISHED + '\nOne more sentence, so the draft changes again and is saved.\n');
		await expect(save).toBeEnabled();
		await tabTo(page, save);
		await Promise.all([saved(page), page.keyboard.press('Enter')]);
		await expect(save).toBeEnabled();
		await page.reload();
		await expect(page.getByText(OFFER)).toHaveCount(0);

		// Discard is reachable and works from the keyboard.
		page.once('dialog', (dialog) => dialog.accept());
		await tabTo(page, page.getByRole('button', { name: 'Discard' }));
		await showsFocus(page.getByRole('button', { name: 'Discard' }));
		await page.keyboard.press('Enter');
		await expect(page.getByRole('button', { name: 'Discard' })).toHaveCount(0);
	});

	test.describe('without scripts', () => {
		/** A page of the owner's with scripts off, on a new document. */
		async function plain(browser: Browser, info: TestInfo, what: string) {
			const owner = await windowFor(browser, OWNER, info);
			const id = await newDocument(owner, unique(what, info.project.name));
			await owner.context().close();
			const page = await windowFor(browser, OWNER, info, false);
			await page.goto(`/documents/${id}/edit`);
			return { page, id };
		}

		test('No saves the draft and the offer is not made again', async ({ browser }, info) => {
			const { page, id } = await plain(browser, info, 'plain no');
			const box = page.getByLabel('Markdown', { exact: true });
			await box.fill(FINISHED);
			await page.getByRole('button', { name: 'Save draft' }).click();
			await expect(page.getByText(OFFER)).toBeVisible();
			await page.getByRole('button', { name: /^No, keep editing/ }).click();
			await expect(page.getByText(OFFER)).toHaveCount(0);
			await expect(box).toHaveValue(FINISHED);
			await box.fill(FINISHED + '\nAnd one more sentence so that the draft changes once again.\n');
			await page.getByRole('button', { name: 'Save draft' }).click();
			await expect(page.getByText(OFFER)).toHaveCount(0);
			await page.goto(`/documents/${id}/edit`);
			await expect(box).toHaveValue(/one more sentence/);
			await expect(page.getByText(OFFER)).toHaveCount(0);
			await page.context().close();
		});

		test('Yes goes to the review', async ({ browser }, info) => {
			const { page, id } = await plain(browser, info, 'plain yes');
			await page.getByLabel('Markdown', { exact: true }).fill(FINISHED);
			await page.getByRole('button', { name: 'Save draft' }).click();
			await expect(page.getByText(OFFER)).toBeVisible();
			await page.getByRole('button', { name: /^Yes, review and submit/ }).click();
			await expect(page).toHaveURL(new RegExp(`/documents/${id}/edit/review$`));
			await page.context().close();
		});
	});
});
