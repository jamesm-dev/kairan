import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { SEVERAL_PEOPLE } from './agreeing.ts';
import { startTeam } from './start-team.ts';

const PASSWORD = 'correct horse battery';
const DEMO = { email: 'demo@kairan.test', password: 'demo-password' };

// Every test makes its own email: each browser has its own database (playwright.config.ts), but tests
// in one browser run side by side.
const emailFor = (info: TestInfo) =>
	`${info.project.name}-${Math.random().toString(36).slice(2, 10)}@example.test`;

const next = (page: Page) => page.getByRole('button', { name: 'Continue', exact: true });

async function enterEmail(page: Page, email: string) {
	await page.goto('/signin');
	await page.getByLabel('Email').fill(email);
	await next(page).click();
}

/** From a new email to the signed-in dashboard, with the recovery codes it showed. */
async function createAccount(page: Page, email: string, password = PASSWORD): Promise<string[]> {
	await enterEmail(page, email);
	await expect(page.getByText(`No account for ${email} yet.`)).toBeVisible();
	await page.getByLabel('Password', { exact: true }).fill(password);
	await page.getByLabel('Retype password').fill(password);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	const codes = await page.getByRole('listitem').allTextContents();
	expect(codes).toHaveLength(10);
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
	return codes.map((code) => code.trim());
}

/**
 * The three projects sign in from one address at once, and every sign-in holds a try until its
 * password is checked (slowdown.ts), so a burst can be told "Too many tries. Please wait 1 second".
 * That is the guard working: like a person, wait and press again. Any other answer is the test's.
 */
async function untilNotSlowed(page: Page, attempt: () => Promise<unknown>) {
	const slowed = page.getByRole('alert').filter({ hasText: 'Too many tries' });
	for (let tries = 0; tries < 5; tries++) {
		await attempt();
		await page.waitForLoadState('networkidle');
		if (!(await slowed.isVisible())) return;
		await page.waitForTimeout(2000);
	}
}

async function signOut(page: Page) {
	// On a phone the sidebar is a panel behind the Menu button.
	const panel = page.locator('#app-sidebar');
	const menu = page.getByRole('button', { name: 'Menu' });
	// Wait for the app's frame: right after a move the old page can still be on screen, with no Menu
	// button yet, and the check below would then skip opening a panel that arrives closed.
	await expect(panel).toHaveCount(1);
	// The button toggles: press it only for a panel that is not already open.
	if ((await menu.isVisible()) && !(await panel.evaluate((el) => el.matches(':popover-open')))) {
		await menu.click();
	}
	await expect(panel).toBeVisible();
	await panel.getByRole('button', { name: 'Sign out' }).click();
	await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
}

/**
 * Posts straight to the sign-in page's `create` or `password` action, in that cookie jar, and answers
 * the status: 200 for a new account, 303 for a sign-in, 400 for a refusal. Every email typed into the
 * screens counts against the browser's one limit (LOOKUPS_PER_WINDOW), so tests whose subject is not
 * the screens come in this way. A burst can still be told to wait a second: wait, then again.
 */
async function postSignin(
	request: APIRequestContext,
	action: 'create' | 'password',
	form: Record<string, string>
): Promise<number> {
	const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost:4173').origin;
	for (let tries = 0; ; tries++) {
		const response = await request.post(`/signin?/${action}`, {
			form,
			headers: { origin, accept: 'text/html' },
			maxRedirects: 0
		});
		if (response.status() !== 429 || tries === 4) return response.status();
		await new Promise((done) => setTimeout(done, 2000));
	}
}

async function signIn(page: Page, email: string, password: string) {
	await enterEmail(page, email);
	await page.getByLabel('Password', { exact: true }).fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
}

test('TSK-186C54 a new email creates an account, shows the codes once, and signs in again', async ({
	page
}, info) => {
	const email = emailFor(info);
	await enterEmail(page, email);
	await expect(
		page.getByText(`No account for ${email} yet. Choose a password to create one.`)
	).toBeVisible();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(`${PASSWORD}!`);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByText('The two passwords are different.')).toBeVisible();
	await expect(page.getByLabel('Retype password')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByLabel('Email')).toHaveValue(email);

	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await expect(page.getByText('This is the only time they are shown.')).toBeVisible();
	await expect(page.getByRole('listitem')).toHaveCount(10);
	await page.getByRole('link', { name: 'Continue', exact: true }).click();

	await expect(page).toHaveURL(/\/dashboard$/);
	await expect(page.getByText(`Welcome back, ${email}`)).toBeVisible();
	await expect(page.getByText('Recovery codes left: 10 of 10')).toBeVisible();
	await signOut(page);

	await enterEmail(page, email);
	await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
	await expect(page.getByText(`Welcome back, ${email}`)).toBeVisible();
});

test('TSK-186C54 the demo note shows, and the demo account signs in', async ({ page }) => {
	await page.goto('/signin');
	await expect(page.getByText('Trying it out? Use the demo account')).toContainText(
		`${DEMO.email} / ${DEMO.password}`
	);
	// Safari: opening the page again while its scripts still load makes SvelteKit load it once more,
	// and what was typed is gone.
	await page.waitForLoadState('networkidle');
	await enterEmail(page, DEMO.email);
	await untilNotSlowed(page, async () => {
		await page.getByLabel('Password', { exact: true }).fill(DEMO.password);
		await page.getByRole('button', { name: 'Sign in' }).click();
	});
	await expect(page).toHaveURL(/\/dashboard$/);
	await expect(page.getByText(`Welcome back, ${DEMO.email}`)).toBeVisible();
});

test('TSK-186C54 a wrong password keeps the person on the password step', async ({ page }) => {
	await enterEmail(page, DEMO.email);
	await untilNotSlowed(page, async () => {
		await page.getByLabel('Password', { exact: true }).fill('not-the-password');
		await page.getByRole('button', { name: 'Sign in' }).click();
	});
	await expect(page.getByText("That email and password don't match.")).toBeVisible();
	await expect(page.getByLabel('Email')).toHaveValue(DEMO.email);
	await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
	await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
	await expect(page).toHaveURL(/\/signin/);
});

test('TSK-186C54 while an answer is on its way, the form rests and a spinner turns in the field', async ({
	page
}) => {
	// Hold the email step's answer back, as a slow connection would.
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(/\/signin\?\/email$/, async (route) => {
		await held;
		await route.continue();
	});
	await page.goto('/signin');
	await page.waitForLoadState('networkidle');
	const emailBox = page.getByLabel('Email');
	await emailBox.fill(DEMO.email);
	await next(page).click();

	await expect(page.getByRole('status')).toHaveText('Checking your email…');
	await expect(emailBox).toBeDisabled();
	await expect(next(page)).toBeDisabled();
	await expect(page.locator('form[action="?/email"] .spinner')).toBeVisible();

	release();
	await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
	await expect(page.getByRole('status')).toHaveText('');
	await expect(page.locator('.spinner')).toHaveCount(0);
});

test('TSK-186C54 focus follows the person through the steps, and a wrong password only adds its message', async ({
	page,
	request,
	baseURL
}, info) => {
	// An account made without the screens, in another cookie jar, so this page stays signed out.
	const email = emailFor(info);
	const made = await request.post('/signin?/create', {
		form: { email, password: PASSWORD, confirm: PASSWORD },
		headers: { origin: new URL(baseURL!).origin, accept: 'text/html' },
		maxRedirects: 0
	});
	expect(made.status()).toBe(200);

	await page.goto('/signin');
	const emailBox = page.getByLabel('Email');
	await expect(emailBox).toBeFocused();
	await emailBox.fill(email);
	await emailBox.press('Enter');
	const password = page.getByLabel('Password', { exact: true });
	await expect(password).toBeFocused();

	// The form stays the same element: only the message arrives, and the box is emptied for a retry.
	// That is the page's script at work, so wait for it: the email step can arrive as a whole new page
	// (Enter pressed before the first page's script ran), and on a phone Enter here could then beat
	// this page's script too, and send the form the plain way, which rightly makes a new page.
	await page.waitForLoadState('networkidle');
	await page.locator('form[action="?/password"]').evaluate((f) => f.setAttribute('data-kept', ''));
	await untilNotSlowed(page, async () => {
		await password.fill('not the password');
		await password.press('Enter');
	});
	await expect(page.getByRole('alert')).toHaveText("That email and password don't match.");
	await expect(page.locator('form[data-kept]')).toHaveCount(1);
	await expect(password).toHaveValue('');
	await expect(password).toBeFocused();

	await page.getByRole('link', { name: 'Use a different email' }).click();
	await expect(emailBox).toBeFocused();
	await expect(emailBox).toHaveValue('');
});

test('TSK-186C54 the logo leads home: the dashboard when signed in, the landing page otherwise', async ({
	page,
	baseURL
}) => {
	const logo = page.getByRole('banner').getByRole('link', { name: 'Kairan' });
	await page.goto('/signin');
	await logo.click();
	await expect(page).toHaveURL(/\/$/);

	await page.request.post('/signin?/password', {
		form: DEMO,
		headers: { origin: new URL(baseURL!).origin, accept: 'text/html' },
		maxRedirects: 0
	});
	await page.goto('/');
	await logo.click();
	await expect(page).toHaveURL(/\/dashboard$/);
});

test('TSK-186C54 the account page, signed out, leads to sign in and back again', async ({
	page
}) => {
	await page.goto('/account');
	await expect(page).toHaveURL('/signin?to=%2Faccount');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in or create an account');

	await page.getByLabel('Email').fill('demo@kairan.test');
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill('demo-password');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/account$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');
});

test('TSK-186C54 a recovery code sets a new password, once', async ({ page }, info) => {
	// Five steps that check a password or a code, each slow on purpose: past 30 s under a push's load on iPhone
	// (2026-12-17), and on 2026-12-24 the recovery alone still said "Checking your recovery code…" at 5 s.
	test.setTimeout(SEVERAL_PEOPLE.timeout);
	const checked = { timeout: 15_000 };
	const email = emailFor(info);
	const [code] = await createAccount(page, email);
	await signOut(page);

	await enterEmail(page, email);
	await page.getByRole('button', { name: /Forgot your password/ }).click();
	await expect(page.getByLabel('Recovery code')).toBeVisible();
	const fresh = 'another long password';
	await page.getByLabel('Recovery code').fill(code!);
	await page.getByLabel('New password', { exact: true }).fill(fresh);
	await page.getByLabel('Retype new password').fill(fresh);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/dashboard$/, checked);
	await expect(page.getByText('Recovery codes left: 9 of 10')).toBeVisible();
	await signOut(page);

	// The old password is gone, and the code that replaced it is spent.
	await signIn(page, email, PASSWORD);
	await expect(page.getByText("That email and password don't match.")).toBeVisible(checked);
	await page.getByRole('button', { name: /Forgot your password/ }).click();
	await page.getByLabel('Recovery code').fill(code!);
	await page.getByLabel('New password', { exact: true }).fill('a third long password');
	await page.getByLabel('Retype new password').fill('a third long password');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page.getByText("That email and recovery code don't match.")).toBeVisible(checked);
	await expect(page).toHaveURL(/\/signin/);

	await signIn(page, email, fresh);
	await expect(page).toHaveURL(/\/dashboard$/, checked);
});

test.describe('without JavaScript', () => {
	test.use({ javaScriptEnabled: false });
	test('TSK-186C54 an account can be created, signed in to, and recovered', async ({
		page
	}, info) => {
		const email = emailFor(info);
		const [code] = await createAccount(page, email);
		await expect(page.getByText(`Welcome back, ${email}`)).toBeVisible();
		await signOut(page);
		await signIn(page, email, PASSWORD);
		await expect(page).toHaveURL(/\/dashboard$/);
		await expect(page.getByRole('main')).toContainText(email);
		await signOut(page);

		await enterEmail(page, email);
		await page.getByRole('button', { name: /Forgot your password/ }).click();
		await page.getByLabel('Recovery code').fill(code!);
		await page.getByLabel('New password', { exact: true }).fill('another long password');
		await page.getByLabel('Retype new password').fill('another long password');
		await page.getByRole('button', { name: 'Sign in' }).click();
		await expect(page).toHaveURL(/\/dashboard$/);
		await expect(page.getByText('Recovery codes left: 9 of 10')).toBeVisible();
	});
});

test('TSK-186C54 TSK-35B451 Google and GitHub are offered at every step once set up, and nothing says coming soon', async ({
	page
}, info) => {
	// On a computer the stand-in plays both (ADR-0045), so both are set up here.
	const check = async () => {
		for (const name of ['Google', 'GitHub'])
			await expect(page.getByRole('link', { name: `Continue with ${name}` })).toBeVisible();
		await expect(page.getByText(/coming soon/i)).toHaveCount(0);
	};
	await page.goto('/signin');
	await check();
	await enterEmail(page, DEMO.email);
	await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
	await check();
	await enterEmail(page, emailFor(info));
	await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
	await check();
});

/**
 * One new account per browser, used by the next three tests in turn: its team's key, then its
 * password, then its deletion. Every account made counts against the browser's lookup limit
 * (LOOKUPS_PER_WINDOW): one account does for the three.
 */
test.describe('TSK-78D964 TSK-E14BC4 TSK-0055CE one new account, used in turn', () => {
	test.describe.configure({ mode: 'serial', ...SEVERAL_PEOPLE });
	const person = { email: '', password: PASSWORD };

	// The account owns a team, started through an approved request (ADR-0044): its key is the team's.
	test.beforeAll(async ({ browser }, info) => {
		person.email = emailFor(info);
		person.password = PASSWORD;
		const context = await browser.newContext({ ...info.project.use });
		try {
			await startTeam(await context.newPage(), person);
		} finally {
			await context.close();
		}
	});

	/** Signs this cookie jar in as the account, with its password of the moment. */
	const signInByPost = async (request: APIRequestContext) =>
		expect(await postSignin(request, 'password', person)).toBe(303);

	test('TSK-78D964 a team owner saves, replaces and removes the team’s AI key, shown by its company and last four', async ({
		page
	}) => {
		// Made up, and built in parts so that no line looks like a real key.
		const claudeKey = (end: string) => ['sk', 'ant', 'api03', `${'x'.repeat(40)}${end}`].join('-');
		const openAiKey = (end: string) => ['sk', 'proj', `${'y'.repeat(40)}${end}`].join('-');
		await signInByPost(page.request);
		await page.goto('/account');
		await page.waitForLoadState('networkidle');
		// A row like the others: its buttons open a sheet with the companies and the one field.
		const section = page.getByRole('region', { name: 'Your team’s AI key' });
		await expect(section).toContainText('Anthropic, OpenAI, Google, Mistral, xAI or DeepSeek');
		await expect(section).toContainText('only for a model that has passed its clash test');
		await expect(section.getByText('No key saved')).toBeVisible();
		const sheet = page.locator('#team-key');
		const company = (name: RegExp) => sheet.getByRole('radio', { name });
		const save = async (key: string, opener: string, title: string, from?: RegExp) => {
			const open = page.getByRole('dialog', { name: title });
			if (!(await open.isVisible())) await section.getByRole('button', { name: opener }).click();
			if (from) await company(from).check();
			await open.getByLabel('API key').fill(key);
			await open.getByRole('button', { name: 'Save key' }).click();
			return open;
		};

		const adding = await save('my-password-is-not-a-key', 'Add key', 'Add your team’s AI key');
		// A refusal keeps the sheet open, with the answer in it. Anthropic is chosen to begin with.
		await expect(adding.getByRole('alert')).toContainText('does not look like an Anthropic key');
		await expect(company(/^Anthropic \(Claude\)/)).toBeChecked();
		await expect(sheet.getByRole('radio')).toHaveCount(6);
		await save(claudeKey('AbC1'), 'Add key', 'Add your team’s AI key');
		await expect(sheet).toBeHidden();
		await expect(section.getByRole('status')).toHaveText('Key saved.');
		await expect(section.getByText('An Anthropic key ending in AbC1')).toBeVisible();
		await expect(section).toContainText(
			'No model from Anthropic has passed Kairan’s clash test yet, so it is not used.'
		);
		await expect(section.locator('#offered-models')).toContainText('No model has passed');
		await expect(page.locator('#key')).toHaveValue('');

		// Another company's key under the wrong name is caught, and the sheet stays on the company chosen.
		const replacing = await save(
			claudeKey('wXy3'),
			'Replace key',
			'Replace your team’s AI key',
			/^OpenAI/
		);
		await expect(replacing.getByRole('alert')).toHaveText(
			'That looks like an Anthropic key. Choose Anthropic (Claude), or paste your OpenAI key.'
		);
		await expect(company(/^OpenAI/)).toBeChecked();
		await save(openAiKey('dEf2'), 'Replace key', 'Replace your team’s AI key');
		await expect(sheet).toBeHidden();
		await expect(section.getByText('An OpenAI key ending in dEf2')).toBeVisible();
		// The page holds the company and the last four only, never the key.
		await page.reload();
		await expect(section.getByText('An OpenAI key ending in dEf2')).toBeVisible();
		// The closed sheet waits on the saved key's company.
		await expect(sheet.locator('input[name="provider"][value="openai"]')).toBeChecked();
		const html = await page.content();
		for (const key of [openAiKey('dEf2'), claudeKey('AbC1'), claudeKey('wXy3')])
			expect(html).not.toContain(key);

		await section.getByRole('button', { name: 'Remove key' }).click();
		await expect(section.getByRole('status')).toHaveText('Key removed.');
		await expect(section.getByText(/key ending in/)).toHaveCount(0);
		await expect(section.getByRole('button', { name: 'Add key' })).toBeVisible();
	});

	test('TSK-E14BC4 the account page changes the password, and signs out every other browser', async ({
		page,
		browser
	}, info) => {
		await signInByPost(page.request);
		const old = person.password;
		const elsewhere = await browser.newContext({ ...info.project.use });
		try {
			const other = await elsewhere.newPage();
			await signInByPost(other.request);
			await other.goto('/account');
			await expect(other.getByRole('heading', { level: 1 })).toHaveText('Your account');

			await page.goto('/account');
			// A row like the others, whose button opens a sheet with the three fields.
			const row = page.getByRole('region', { name: 'Sign-in and security' });
			const sheet = page.getByRole('dialog', { name: 'Change your password' });
			await expect(sheet).toBeHidden();
			await page.waitForLoadState('networkidle');
			await row.getByRole('button', { name: 'Change password' }).click();
			await expect(sheet).toBeVisible();
			const fill = async (current: string, next: string, again = next) => {
				if (!(await sheet.isVisible()))
					await row.getByRole('button', { name: 'Change password' }).click();
				await sheet.getByLabel('Current password').fill(current);
				await sheet.getByLabel('New password', { exact: true }).fill(next);
				await sheet.getByLabel('Retype new password').fill(again);
				await sheet.getByRole('button', { name: 'Change password' }).click();
			};
			const fresh = 'a changed long password';
			await fill('not my password at all', fresh);
			// A refusal keeps the sheet open, with the answer beside its field.
			await expect(sheet.getByText('That is not your current password.')).toBeVisible();
			await expect(sheet.getByLabel('Current password')).toHaveAttribute('aria-invalid', 'true');
			await fill(old, fresh, 'something else entirely');
			await expect(sheet.getByText('The two passwords are different.')).toBeVisible();

			await untilNotSlowed(page, () => fill(old, fresh));
			// Done: the sheet closes and the answer is on the page, under the row.
			await expect(sheet).toBeHidden();
			person.password = fresh;
			await expect(row.getByRole('status')).toContainText('Your password is changed.');
			// No password stays in the closed sheet once it is done.
			for (const field of ['#current', '#password', '#confirm'])
				await expect(page.locator(field)).toHaveValue('');

			// The other browser is out; this one is still in.
			await other.goto('/account');
			await expect(other).toHaveURL(/\/signin/);
			await page.goto('/account');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');

			// The old password opens nothing now; the new one does.
			expect(
				await postSignin(other.request, 'password', { email: person.email, password: old })
			).toBe(400);
			await signInByPost(other.request);
		} finally {
			await elsewhere.close();
		}
	});

	test('TSK-0055CE the danger zone deletes the account once the password is given', async ({
		page
	}) => {
		await signInByPost(page.request);
		await page.goto('/account');
		const danger = page.getByRole('region', { name: 'Danger zone' });
		await expect(danger).toContainText('This cannot be undone.');
		const sheet = page.getByRole('dialog', { name: 'Delete your account' });
		await page.waitForLoadState('networkidle');
		const remove = async (password: string) => {
			if (!(await sheet.isVisible()))
				await danger.getByRole('button', { name: 'Delete account' }).click();
			await sheet.getByLabel('Your password, to confirm').fill(password);
			await sheet.getByRole('button', { name: 'Delete my account' }).click();
		};
		await remove('not my password at all');
		await expect(sheet.getByText('That is not your password.')).toBeVisible();
		await expect(sheet.getByLabel('Your password, to confirm')).toHaveAttribute(
			'aria-invalid',
			'true'
		);
		// Closing the sheet deletes nothing.
		await sheet.getByRole('button', { name: 'Close' }).click();
		await expect(sheet).toBeHidden();
		await page.reload();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');

		await untilNotSlowed(page, () => remove(person.password));
		await expect(page).toHaveURL(/\/$/);
		await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
		await page.goto('/account');
		await expect(page).toHaveURL(/\/signin/);
		// Its email and password open nothing now. That the email can start again is in delete.test.ts.
		expect(await postSignin(page.request, 'password', person)).toBe(400);
	});
});

test('TSK-0055CE TSK-78D964 an owner with others in the team must wait, and only an owner sees the key', async ({
	page
}) => {
	expect(await postSignin(page.request, 'password', DEMO)).toBe(303);
	await page.goto('/account');
	const danger = page.getByRole('region', { name: 'Danger zone' });
	await expect(danger).toContainText('others are in it. Remove them on the Team page first');
	await expect(danger.getByRole('button', { name: 'Delete account' })).toHaveCount(0);
	await expect(page.getByRole('region', { name: 'Your team’s AI key' })).toBeVisible();

	await page.context().clearCookies();
	const viewer = { email: 'viewer@kairan.test', password: DEMO.password };
	expect(await postSignin(page.request, 'password', viewer)).toBe(303);
	await page.goto('/account');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');
	await expect(page.getByRole('region', { name: 'Your team’s AI key' })).toHaveCount(0);
	// A member may go: the button is there. This test does not press it.
	await expect(
		page
			.getByRole('region', { name: 'Danger zone' })
			.getByRole('button', { name: 'Delete account' })
	).toBeVisible();
});

test('TSK-186C54 the sign-in and account pages run clean and fit a phone', async ({
	page
}, info) => {
	const problems: string[] = [];
	page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
	page.on('pageerror', (e) => problems.push(e.message));
	const overflow = () =>
		page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);

	await page.goto('/signin');
	await page.waitForLoadState('networkidle');
	expect(await overflow()).toBe(0);
	await createAccount(page, emailFor(info));
	await page.waitForLoadState('networkidle');
	expect(await overflow()).toBe(0);
	expect(problems).toEqual([]);
});

test('TSK-186C54 signing out takes a POST, and a plain visit just goes home', async ({
	page,
	request
}) => {
	const response = await request.get('/signout', { maxRedirects: 0 });
	expect(response.status()).toBe(303);
	expect(response.headers().location).toMatch(/^\.?\/$/);
	await page.goto('/signout');
	await expect(page).toHaveURL(/\/$/);
});
