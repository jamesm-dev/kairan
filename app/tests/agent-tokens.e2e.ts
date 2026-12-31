import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { startTeam } from './start-team.ts';

const PASSWORD = 'correct horse battery';
const WARNING =
	'Don’t add this as a connector for a whole Claude Team or Enterprise organization: everyone there would act as you.';

// Each browser has its own database, but tests in one browser run side by side: every test makes its own names.
const unique = (info: TestInfo) => `${info.project.name}-${Math.random().toString(36).slice(2, 8)}`;

/** A new account that owns a team of its own: keys are for team members (ADR-0044 rule 5). */
async function signUp(page: Page, email: string) {
	await startTeam(page, { email, password: PASSWORD });
}

const HEADERS = { accept: 'application/json, text/event-stream' };
const rpc = (method: string, params?: unknown) => ({ jsonrpc: '2.0', id: 1, method, params });

test('TSK-8E969D TSK-2E1F7E a key is made once, works at /mcp without a cookie, and stops when withdrawn', async ({
	page,
	request
}, info) => {
	await signUp(page, `${unique(info)}@example.test`);
	await page.goto('/account');
	const section = page.getByRole('region', { name: 'Keys for your AI assistant' });
	await expect(section.getByText('No keys yet')).toBeVisible();

	// A key outlives the session that made it, so the session alone cannot make one (ADR-0049 rule 1).
	await section.getByLabel('Name of the new key').fill('My helper');
	await section.getByRole('button', { name: 'Make a key' }).click();
	await expect(section.getByRole('alert')).toHaveText('Enter your password.');
	await section.getByLabel('Your password').fill('not the password');
	await section.getByRole('button', { name: 'Make a key' }).click();
	await expect(section.getByRole('alert')).toHaveText('That is not your password.');
	await expect(section.getByText('No keys yet')).toBeVisible();

	await section.getByLabel('Name of the new key').fill('My helper');
	await section.getByLabel('Your password').fill(PASSWORD);
	await section.getByRole('button', { name: 'Make a key' }).click();
	await expect(section.getByText('shown only once')).toBeVisible();
	await expect(section.getByText(WARNING)).toBeVisible();
	const token = (await section.locator('code').first().textContent())?.trim() ?? '';
	expect(token).toMatch(/^kairan_[\w-]{43}$/);

	// Shown once: the page after a reload names the key and never the key's words.
	await page.goto('/account');
	await expect(section.getByText('My helper', { exact: true })).toBeVisible();
	await expect(section.getByText('never used')).toBeVisible();
	expect(await page.content()).not.toContain(token);

	// The key opens /mcp: initialize, then the list of tools.
	const bearer = { ...HEADERS, authorization: `Bearer ${token}` };
	const hello = await request.post('/mcp', {
		headers: bearer,
		data: rpc('initialize', {
			protocolVersion: '2025-06-18',
			capabilities: {},
			clientInfo: { name: 'e2e', version: '1' }
		})
	});
	expect(hello.status()).toBe(200);
	const listed = await request.post('/mcp', { headers: bearer, data: rpc('tools/list') });
	expect(listed.status()).toBe(200);
	const body = (await listed.json()) as { result: { tools: { name: string }[] } };
	expect(body.result.tools.map((t) => t.name)).toEqual(
		expect.arrayContaining([
			'read_document',
			'save_draft',
			'submit_update',
			'get_pending',
			'respond'
		])
	);

	// A signed-in browser's cookie is no key; nor is another site's page, whatever key it holds.
	const cookieOnly = await page.request.post('/mcp', { headers: HEADERS, data: rpc('tools/list') });
	expect(cookieOnly.status()).toBe(401);
	const foreign = await request.post('/mcp', {
		headers: { ...bearer, origin: 'https://evil.example' },
		data: rpc('tools/list')
	});
	expect(foreign.status()).toBe(403);
	// Nothing outside the tools: an account page is not reached by a key.
	const account = await request.get('/account', { headers: bearer, maxRedirects: 0 });
	expect(account.status()).toBe(303);

	// It shows when it was last used, and switching it off stops it on the very next request.
	await page.goto('/account');
	await expect(section.getByText(/last used/)).toBeVisible();
	await section.getByRole('button', { name: 'Switch off the key My helper' }).click();
	await expect(page.getByText('The key is switched off.')).toBeVisible();
	const after = await request.post('/mcp', { headers: bearer, data: rpc('tools/list') });
	expect(after.status()).toBe(401);
});

test('TSK-8E969D making and switching off a key works without JavaScript, and a name must be fit', async ({
	page,
	browser
}, info) => {
	await signUp(page, `${unique(info)}@example.test`);
	const baseURL = String(info.project.use.baseURL);
	const plain = await browser.newContext({ javaScriptEnabled: false, baseURL });
	await plain.addCookies(await page.context().cookies());
	const bare = await plain.newPage();
	await bare.goto('/account');
	const section = bare.getByRole('region', { name: 'Keys for your AI assistant' });

	// A name with "@" is refused, in plain words, and no key is made.
	await section.getByLabel('Name of the new key').fill('me@example.com');
	await section.getByLabel('Your password').fill(PASSWORD);
	await section.getByRole('button', { name: 'Make a key' }).click();
	await expect(section.getByRole('alert')).toContainText('without “@”');
	await expect(section.getByText('No keys yet')).toBeVisible();

	await section.getByLabel('Name of the new key').fill('No script');
	await section.getByLabel('Your password').fill(PASSWORD);
	await section.getByRole('button', { name: 'Make a key' }).click();
	await expect(section.getByText('shown only once')).toBeVisible();
	const token = (await section.locator('code').first().textContent())?.trim() ?? '';
	expect(token).toMatch(/^kairan_/);
	// The same name twice is refused.
	await section.getByLabel('Name of the new key').fill('no script');
	await section.getByLabel('Your password').fill(PASSWORD);
	await section.getByRole('button', { name: 'Make a key' }).click();
	await expect(section.getByRole('alert')).toContainText('already');

	await bare.goto('/account');
	await section.getByRole('button', { name: 'Switch off the key No script' }).click();
	await expect(bare.getByText('The key is switched off.')).toBeVisible();
	await expect(section.getByText('No keys yet')).toBeVisible();
	await plain.close();
});
