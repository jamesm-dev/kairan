import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
	gatedDocument,
	APPROVER,
	CHECKLIST,
	OWNER,
	SEVERAL_PEOPLE,
	signInAs,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * TSK-8A16AE: the main screens pass automated accessibility checks (axe, WCAG 2.0, 2.1 and 2.2 levels A and
 * AA) with no serious or critical violation, and the main path can be walked with the keyboard alone.
 *
 * No axe rule is switched off. Run on the phone and the laptop only: the other phone adds time, not
 * coverage (the markup is the same).
 */
// eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures argument written as a pattern
test.beforeEach(({}, info) => {
	test.skip(
		!['iphone', 'laptop'].includes(info.project.name),
		'accessibility checks run on the iphone and laptop projects only'
	);
});

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PASSWORD = 'demo-password';

/** Fails on any serious or critical violation, naming the rule, the page and the elements. */
async function clean(page: Page, name: string) {
	await page.waitForLoadState('networkidle');
	const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
	const bad = violations
		.filter((v) => v.impact === 'serious' || v.impact === 'critical')
		.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
	expect(bad, `${name}: ${bad.join('\n')}`).toEqual([]);
}

test.describe('TSK-8A16AE accessibility checks, signed out', () => {
	test('sign-in, privacy, and a made-up reset address', async ({ page }) => {
		await page.goto('/signin');
		await clean(page, 'sign-in');
		await page.goto('/privacy');
		await clean(page, 'privacy');
		await page.goto('/reset/not-a-real-link');
		await clean(page, 'reset (unknown link)');
	});
});

test.describe('TSK-8A16AE accessibility checks, signed in', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('the reset page of a real link', async ({ page, browser }, info) => {
		await signInAs(page, OWNER);
		await page.goto('/team');
		// Settled before each press, as everywhere else in this file. On 2026-12-24 a push under load pressed
		// Reset access right after the visit, and the press never reached the server. The app is not at fault:
		// pressed with its scripts 0 to 3 s late, Reset access made the link every time.
		await page.waitForLoadState('networkidle');
		await page.getByLabel('Role they get').selectOption({ label: 'Viewer' });
		await page.getByRole('button', { name: 'Create invite link' }).click();
		const invite = new URL(await page.getByLabel('Your invite link').inputValue()).pathname;
		const member = await browser.newContext();
		const joiner = await member.newPage();
		const email = `${info.project.name}-a11y-${Math.random().toString(36).slice(2, 8)}@example.test`;
		try {
			await joiner.goto(`/signin?to=${encodeURIComponent(invite)}`);
			await joiner.getByLabel('Email').fill(email);
			await joiner.getByRole('button', { name: 'Continue', exact: true }).click();
			await joiner.getByLabel('Password', { exact: true }).fill(PASSWORD + ' long enough');
			await joiner.getByLabel('Retype password').fill(PASSWORD + ' long enough');
			await joiner.getByRole('button', { name: 'Create account' }).click();
			await joiner.getByRole('link', { name: 'Continue', exact: true }).click();
			await joiner.getByRole('button', { name: /^Join / }).click();
			await expect(joiner).toHaveURL(/\/dashboard$/);

			await page.goto('/team');
			await page.waitForLoadState('networkidle');
			await page.getByRole('button', { name: `Reset access for ${email}` }).click();
			const link = await page.getByLabel(`Access reset link for ${email}`).inputValue();
			const guest = await browser.newContext();
			const opened = await guest.newPage();
			try {
				await opened.goto(new URL(link).pathname);
				await expect(opened.getByText(email)).toBeVisible();
				await clean(opened, 'reset (real link)');
			} finally {
				await guest.close();
			}
		} finally {
			await member.close();
		}
	});

	test('the team owner: every main screen', async ({ page }) => {
		await signInAs(page, OWNER);
		const screens: [string, string][] = [
			['dashboard', '/dashboard'],
			['documents', '/documents'],
			['a document', CHECKLIST],
			['its activity', `${CHECKLIST}/activity`],
			['edit', `${CHECKLIST}/edit`],
			['owner', `${CHECKLIST}/owner`],
			['fresh', `${CHECKLIST}/fresh`],
			['account', '/account'],
			['account, Claude Code', '/account/claude-code'],
			['account, notices', '/account/notices'],
			['account, how you sign in', '/account/sign-in'],
			['team', '/team'],
			['team costs', '/team/costs'],
			['team data', '/team/backup']
		];
		for (const [name, path] of screens) {
			await page.goto(path);
			await clean(page, name);
		}

		// The review of a draft.
		await page.goto(`${CHECKLIST}/edit`);
		await page.waitForLoadState('networkidle');
		const box = page.getByLabel('Markdown', { exact: true });
		const text = await box.inputValue();
		await expect(async () => {
			await box.fill(text + '\n');
			await expect(box).toHaveValue(text + '\n', { timeout: 1_000 });
		}).toPass();
		await page.getByRole('button', { name: 'Review changes' }).click();
		await expect(page).toHaveURL(/\/edit\/review/, { timeout: 15_000 });
		await clean(page, 'review');
	});

	test("a line's record and the reopen page, as an editor", async ({ browser }, info) => {
		// A gated document of its own, made by the owner, whose editors the writer is one of.
		const owner = await windowFor(browser, OWNER, info);
		let made;
		try {
			made = await gatedDocument(owner);
		} finally {
			await owner.context().close();
		}
		const writer = await windowFor(browser, WRITER, info);
		try {
			await writer.goto(made.path);
			await writer.waitForLoadState('networkidle');
			await writer.getByRole('link', { name: /^Why it says this: Second step$/ }).click();
			await expect(writer.getByRole('region', { name: 'Why it says this' })).toBeVisible();
			await writer.waitForLoadState('networkidle');
			await clean(writer, "a line's record");
			await writer.getByRole('link', { name: 'Ask to reopen' }).click();
			await expect(writer).toHaveURL(/\/reopen\?line=/);
			await clean(writer, 'reopen');
		} finally {
			await writer.context().close();
		}
	});
});

/**
 * The keyboard walk-through of the main path, with Tab, Shift+Tab, Enter and Space only (and typing into
 * the fields): sign in, open a document, propose an edit, send it, then another member agrees to it. At
 * each stop the focused control must be on screen and show a focus ring.
 */
test.describe('TSK-8A16AE the keyboard walk-through', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	const MOST_STOPS = 80;

	/** The focused element, which must be on screen with a visible outline. */
	async function focusIsVisible(page: Page) {
		const seen = await page.evaluate(() => {
			const el = document.activeElement;
			if (!el || el === document.body) return 'nothing has focus';
			const box = el.getBoundingClientRect();
			const within =
				box.bottom > 0 &&
				box.right > 0 &&
				box.top < window.innerHeight &&
				box.left < window.innerWidth &&
				box.width > 0;
			const style = getComputedStyle(el);
			// The ring is the control's own outline or, for the editor's text box, the ring its frame
			// shows while focus is inside it (a box-shadow on a parent that holds the focus).
			let ring = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
			for (let up = el.parentElement; up && !ring; up = up.parentElement) {
				ring = up.matches(':focus-within') && getComputedStyle(up).boxShadow !== 'none';
			}
			return within && ring
				? ''
				: `${el.tagName} "${(el.textContent ?? '').trim().slice(0, 30)}" on screen: ${within}, ring: ${style.outlineStyle} ${style.outlineWidth}`;
		});
		expect(seen, 'the focused control is on screen and shows a ring').toBe('');
	}

	/** Tab until the wanted control has focus. Shift+Tab once back from there checks the order runs both ways. */
	async function tabTo(page: Page, wanted: ReturnType<Page['locator']>) {
		for (let i = 0; i < MOST_STOPS; i++) {
			await page.keyboard.press('Tab');
			if (await wanted.evaluate((el) => el === document.activeElement).catch(() => false)) {
				await focusIsVisible(page);
				return;
			}
		}
		throw new Error(`Tab did not reach the control in ${MOST_STOPS} presses`);
	}

	test('sign in, open a document, propose an edit, send it, and another member agrees', async ({
		browser
	}, info) => {
		// iPhone's browser (WebKit) leaves links out of the Tab order unless its own setting is changed, so a
		// walk that opens links cannot run there; the laptop's browser (Chromium) tabs to every control.
		test.skip(info.project.name !== 'laptop', 'WebKit does not Tab to links');
		// A gated document to change, made the quick way by the owner; everything after is by keyboard.
		const ownerWindow = await windowFor(browser, OWNER, info);
		let made;
		try {
			made = await gatedDocument(ownerWindow);
		} finally {
			await ownerWindow.context().close();
		}

		const context = await browser.newContext({ ...info.project.use });
		const page = await context.newPage();
		try {
			// 1. Sign in: email, then password.
			await page.goto('/signin');
			await page.waitForLoadState('networkidle');
			await tabTo(page, page.getByLabel('Email'));
			await page.keyboard.type(WRITER);
			await page.keyboard.press('Enter');
			await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
			await focusIsVisible(page);
			await page.keyboard.type(PASSWORD);
			await page.keyboard.press('Enter');
			// Checking a password is slow on purpose: with two sign-ins at once it ran past 5 s (2026-12-26).
			await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });

			// 2. To the document through the keyboard: its link in the documents list.
			await page.goto('/documents');
			await page.waitForLoadState('networkidle');
			await tabTo(page, page.locator(`a[href="${made.path}"]`));
			await page.keyboard.press('Enter');
			await expect(page).toHaveURL(new RegExp(`${made.path}$`));
			await page.waitForLoadState('networkidle');

			// 3. Shift+Tab moves back to the control before, and Tab returns. The walk starts from a link only
			// the new page has: SvelteKit changes the address before it shows the page, and on the laptop the
			// old page takes key presses while the fade begins, so Tabs pressed right away landed there and
			// SvelteKit then put focus back at the top (a push, 2026-12-26).
			const edit = page.getByRole('link', { name: /^Edit/ }).first();
			await tabTo(page, edit);
			await page.keyboard.press('Shift+Tab');
			await focusIsVisible(page);
			await expect(edit).not.toBeFocused();
			await page.keyboard.press('Tab');
			await expect(edit).toBeFocused();

			// 4. Propose an edit: open the editor with Enter, type a change, review it.
			await page.keyboard.press('Enter');
			await expect(page).toHaveURL(new RegExp(`${made.path}/edit$`));
			await page.waitForLoadState('networkidle');
			const box = page.getByLabel('Markdown', { exact: true });
			await tabTo(page, box);
			await page.keyboard.press('Control+End');
			await page.keyboard.type('\n3. Third step');
			await tabTo(page, page.getByRole('button', { name: 'Review changes' }));
			await page.keyboard.press('Space');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review your changes', {
				timeout: 15_000
			});
			await page.waitForLoadState('networkidle');

			// 5. Give a reason and send it for approval, with Space on the button.
			await tabTo(page, page.getByRole('textbox'));
			await page.keyboard.type('Keyboard walk-through');
			await tabTo(page, page.getByRole('button', { name: /Send for/ }));
			await page.keyboard.press('Space');
			await expect(page).toHaveURL(new RegExp(`${made.path}/activity$`), { timeout: 15_000 });
		} finally {
			await context.close();
		}

		// 6. Another member, the approver, finds it on the Dashboard and agrees, by keyboard.
		const approver = await windowFor(browser, APPROVER, info);
		try {
			await approver.goto('/dashboard');
			await approver.waitForLoadState('networkidle');
			await tabTo(approver, approver.locator(`a[href="${made.path}/activity"]`).first());
			await approver.keyboard.press('Enter');
			await expect(approver).toHaveURL(new RegExp(`${made.path}/activity$`));
			await approver.waitForLoadState('networkidle');
			await tabTo(approver, approver.getByRole('button', { name: 'Agree', exact: true }));
			await approver.keyboard.press('Space');
			await expect(approver.getByRole('list', { name: 'Answers' })).toContainText('You agree');
		} finally {
			await approver.context().close();
		}
	});
});
