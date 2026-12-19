import { expect, test, type Page, type TestInfo } from '@playwright/test';

const PASSWORD = 'correct horse battery';

// Each browser has its own database, but tests in one browser run side by side: every test makes its own names.
const unique = (info: TestInfo) => `${info.project.name}-${Math.random().toString(36).slice(2, 8)}`;

/** A new account through the screen, ending on the dashboard. */
async function signUp(page: Page, email: string) {
	await page.goto('/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue' }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
}

test('TSK-2A0386 TSK-FAADCB each kind is live or daily, locked choices say why, and it is kept', async ({
	page
}, info) => {
	await signUp(page, `${unique(info)}@example.test`);
	await page.goto('/account');
	const notices = page.getByRole('region', { name: 'Notices' });

	// The two kinds that wait for you cannot move to the daily summary, and say why.
	const needs = notices.getByRole('group', { name: 'Needs your answer' });
	await expect(needs.getByRole('radio', { name: 'In the daily summary' })).toBeDisabled();
	await expect(needs.getByText('This always comes straight away')).toBeVisible();
	await expect(needs.getByRole('checkbox', { name: /Email me/ })).toBeDisabled();
	await expect(needs.getByRole('checkbox', { name: /Email me/ })).toBeChecked();
	await expect(needs.getByText('always emails you')).toBeVisible();
	const clash = notices.getByRole('group', { name: 'A clash with your change' });
	await expect(clash.getByRole('radio', { name: 'In the daily summary' })).toBeDisabled();
	await expect(clash.getByRole('checkbox', { name: /Email me/ })).toBeEnabled();

	// A touch target is at least 44 px tall.
	const target = await needs.locator('label', { hasText: 'Straight away' }).boundingBox();
	expect(target!.height).toBeGreaterThanOrEqual(44);

	// Everything starts live, with email on where it can be switched.
	const sent = notices.getByRole('group', { name: 'A change was sent in' });
	await expect(sent.getByRole('radio', { name: 'Straight away' })).toBeChecked();

	await sent.getByRole('radio', { name: 'In the daily summary' }).check();
	await clash.getByRole('checkbox', { name: /Email me/ }).uncheck();
	await notices.getByRole('button', { name: 'Save my choices' }).click();
	await expect(notices.getByText('Your choices are saved.')).toBeVisible();

	await page.reload();
	await expect(
		notices
			.getByRole('group', { name: 'A change was sent in' })
			.getByRole('radio', { name: 'In the daily summary' })
	).toBeChecked();
	await expect(
		notices
			.getByRole('group', { name: 'A clash with your change' })
			.getByRole('checkbox', { name: /Email me/ })
	).not.toBeChecked();
	// The locked ones are untouched.
	await expect(
		notices
			.getByRole('group', { name: 'Needs your answer' })
			.getByRole('radio', { name: 'Straight away' })
	).toBeChecked();
});

test('TSK-2A0386 the notice choices work without JavaScript, and the locks hold if they are forced', async ({
	page,
	browser
}, info) => {
	await signUp(page, `${unique(info)}@example.test`);
	const baseURL = String(info.project.use.baseURL);
	const plain = await browser.newContext({ javaScriptEnabled: false, baseURL });
	await plain.addCookies(await page.context().cookies());
	const bare = await plain.newPage();
	await bare.goto('/account');
	const notices = bare.getByRole('region', { name: 'Notices' });

	await notices
		.getByRole('group', { name: 'Someone objected to your change' })
		.getByRole('radio', { name: 'In the daily summary' })
		.check();
	await notices.getByRole('button', { name: 'Save my choices' }).click();
	await expect(bare.getByText('Your choices are saved.')).toBeVisible();
	await expect(
		bare
			.getByRole('region', { name: 'Notices' })
			.getByRole('group', { name: 'Someone objected to your change' })
			.getByRole('radio', { name: 'In the daily summary' })
	).toBeChecked();

	// A forced post asking for a daily "needs your answer" is not obeyed, and does not stop the allowed
	// choice sent with it: the answer says it was saved, and the page shows the one and not the other.
	const forced = await page.request.post('/account?/notices', {
		form: {
			'when:needs_answer': 'daily',
			'shown:needs_answer': '1',
			'when:submitted': 'daily'
		},
		headers: { origin: baseURL, accept: 'application/json' }
	});
	expect(forced.status()).toBe(200);
	expect(await forced.text()).toContain('success');
	await page.goto('/account');
	const after = page.getByRole('region', { name: 'Notices' });
	await expect(
		after
			.getByRole('group', { name: 'Needs your answer' })
			.getByRole('radio', { name: 'Straight away' })
	).toBeChecked();
	await expect(
		after
			.getByRole('group', { name: 'A change was sent in' })
			.getByRole('radio', { name: 'In the daily summary' })
	).toBeChecked();
	await plain.close();
});

test('TSK-49C36D the help page for Claude Code is linked from the keys and says what to do', async ({
	page
}, info) => {
	await signUp(page, `${unique(info)}@example.test`);
	await page.goto('/account');
	await page
		.getByRole('region', { name: 'Keys for your AI assistant' })
		.getByRole('link', { name: 'How to use a key with Claude Code' })
		.click();
	await expect(page).toHaveURL(/\/account\/claude-code$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kairan in Claude Code');

	const text = await page.locator('main').innerText();
	const origin = new URL(page.url()).origin;
	expect(text).toContain(
		`claude mcp add --transport http kairan ${origin}/mcp --header "Authorization: Bearer $KAIRAN_TOKEN"`
	);
	expect(text).toContain(
		`claude mcp add --env KAIRAN_TOKEN="$KAIRAN_LIVE_TOKEN" --env KAIRAN_URL=${origin} --transport stdio kairan-live -- node`
	);
	expect(text).toContain('read -rs KAIRAN_LIVE_TOKEN');
	expect(text).toContain('PowerShell');
	expect(text).toContain('--dangerously-load-development-channels server:kairan-live');
	expect(text).toContain('read -rs KAIRAN_TOKEN');
	expect(text).toContain('.mcp.json');
	expect(text).toContain('Kairan tells it to answer a round or a clash only when you say so');
	expect(text).toContain('unset KAIRAN_TOKEN KAIRAN_LIVE_TOKEN');
	expect(text).not.toMatch(/export KAIRAN/);
	// No key words on the page: it has none to show.
	expect(text).not.toMatch(/kairan_[\w-]{43}/);

	await page.getByRole('link', { name: 'Back to your account' }).click();
	await expect(page).toHaveURL(/\/account#assistants$/);
});
