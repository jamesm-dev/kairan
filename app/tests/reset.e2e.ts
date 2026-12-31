import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { SEVERAL_PEOPLE } from './agreeing.ts';

const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a brand new passphrase';
const DEMO = { email: 'demo@kairan.test', password: 'demo-password' };

// The three projects share one database and one address: every test makes its own names.
const unique = (info: TestInfo) => `${info.project.name}-${Math.random().toString(36).slice(2, 8)}`;

async function signInAs(page: Page, who: { email: string; password: string }) {
	const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost:4173').origin;
	const response = await page.request.post('/signin?/password', {
		form: who,
		headers: { origin }
	});
	expect(response.ok()).toBe(true);
}

test('TSK-B58243 the owner makes a reset link; the member opens it signed out, sets a password, saves new codes and signs in', async ({
	page,
	browser
}, info) => {
	// Three people, four passwords checked: about 9 s alone on iPhone, past 30 s under a whole push's load.
	test.setTimeout(SEVERAL_PEOPLE.timeout);
	await signInAs(page, DEMO);
	await page.goto('/team');
	await page.getByLabel('Role they get').selectOption({ label: 'Viewer' });
	await page.getByRole('button', { name: 'Create invite link' }).click();
	const invite = new URL(await page.getByLabel('Your invite link').inputValue()).pathname;

	const member = await browser.newContext();
	const joiner = await member.newPage();
	const email = `${unique(info)}@example.test`;
	try {
		await joiner.goto(`/signin?to=${encodeURIComponent(invite)}`);
		await joiner.getByLabel('Email').fill(email);
		await joiner.getByRole('button', { name: 'Continue', exact: true }).click();
		await joiner.getByLabel('Password', { exact: true }).fill(PASSWORD);
		await joiner.getByLabel('Retype password').fill(PASSWORD);
		await joiner.getByRole('button', { name: 'Create account' }).click();
		await joiner.getByRole('link', { name: 'Continue', exact: true }).click();
		await joiner.getByRole('button', { name: /^Join / }).click();
		await expect(joiner).toHaveURL(/\/dashboard$/);

		// The member has an assistant key, which the reset page will list.
		await joiner.goto('/account');
		const keys = joiner.getByRole('region', { name: 'Keys for your AI assistant' });
		await keys.getByLabel('Name of the new key').fill('Helper');
		await keys.getByLabel('Your password').fill(PASSWORD);
		await keys.getByRole('button', { name: 'Make a key' }).click();
		await expect(keys.getByText('shown only once')).toBeVisible();

		// The owner makes the link: shown once, never again.
		await page.goto('/team');
		await page.getByRole('button', { name: `Reset access for ${email}` }).click();
		const link = await page.getByLabel(`Access reset link for ${email}`).inputValue();
		expect(link).toMatch(/\/reset\/[\w-]{43}$/);
		await page.goto('/team');
		await expect(page.getByText(link)).toHaveCount(0);
		await expect(
			page
				.getByRole('listitem')
				.filter({ hasText: email })
				.getByText(/Access reset link open until/)
		).toBeVisible();

		// A signed-out visitor opens it: it names whose access, and asks for a new password.
		const guest = await browser.newContext();
		const opened = await guest.newPage();
		try {
			const response = await opened.goto(new URL(link).pathname);
			expect(response?.headers()['cache-control']).toContain('no-store');
			expect(response?.headers()['referrer-policy']).toBe('same-origin');
			await expect(opened.getByText(email)).toBeVisible();
			// Their key is listed, and the box that withdraws it is on: they untick it, so it is kept.
			await expect(opened.getByText('Helper')).toBeVisible();
			const withdraw = opened.getByLabel(/Withdraw this key/);
			await expect(withdraw).toBeChecked();
			await withdraw.uncheck();
			await opened.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
			await opened.getByLabel('Retype new password').fill(NEW_PASSWORD);
			await opened.getByRole('button', { name: 'Set the password' }).click();
			await expect(opened.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
			await expect(opened.getByRole('listitem').filter({ hasText: /^[a-z0-9]{4}-/ })).toHaveCount(
				10
			);

			// Once: the same link now says what every bad link says.
			await opened.goto(new URL(link).pathname);
			await expect(opened.getByRole('heading', { level: 1 })).toHaveText('This link does not work');

			// The old password no longer works; the new one does.
			await opened.goto('/signin');
			await opened.getByLabel('Email').fill(email);
			await opened.getByRole('button', { name: 'Continue', exact: true }).click();
			await opened.getByLabel('Password').fill(PASSWORD);
			await opened.getByRole('button', { name: 'Sign in' }).click();
			await expect(opened.getByRole('alert')).toContainText("don't match");
			await opened.getByLabel('Password').fill(NEW_PASSWORD);
			await opened.getByRole('button', { name: 'Sign in' }).click();
			await expect(opened).toHaveURL(/\/dashboard$/);

			// Their Account page says when and by whom.
			await opened.goto('/account');
			await expect(opened.getByRole('button', { name: 'Switch off the key Helper' })).toBeVisible();
			const line = opened.getByText('Your access was last reset on');
			await expect(line).toBeVisible();
			await expect(line).toContainText(/by Member \d+\.$/);
		} finally {
			await guest.close();
		}

		// The member who was signed in before the reset was signed out everywhere.
		await joiner.goto('/account');
		await expect(joiner).toHaveURL(/\/signin/);

		// The owner takes them out of the team again, so the demo team stays as it was.
		await page.goto('/team');
		const row = page.getByRole('listitem').filter({ hasText: email });
		await row.getByText(`Remove ${email}`, { exact: true }).click();
		await row.getByRole('button', { name: /^Yes, remove/ }).click();
		await expect(page.getByRole('region', { name: 'Members' }).getByText(email)).toHaveCount(0);
	} finally {
		await member.close();
	}
});

test('TSK-B58243 a link nobody made, and the reset page of a made-up address, say the same words', async ({
	page
}) => {
	await page.goto('/reset/not-a-real-link');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('This link does not work');
	await expect(page.getByRole('alert')).toHaveText(
		'This link is not valid. Ask the team owner for a new one.'
	);
});

test('TSK-78C2C6 the reset action is never stored, whether it answers as a page or as JSON', async ({
	page
}) => {
	const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost:4173').origin;
	for (const accept of ['application/json', 'text/html']) {
		const response = await page.request.post('/reset/not-a-real-link', {
			form: { password: 'a brand new passphrase', again: 'a brand new passphrase' },
			headers: { origin, accept, 'x-sveltekit-action': 'true' }
		});
		expect(response.headers()['cache-control'], accept).toContain('no-store');
	}
});
