import { expect, test, type Page, type TestInfo } from '@playwright/test';

/**
 * TSK-E287C9 TSK-1EF96C TSK-FF1499 (ADR-0044): an account that signs up in no team writes documents for itself and
 * nobody else, makes a change official at once, downloads it and has no Team page; invited into a team later, it
 * keeps its documents apart from the team's. Every run makes its own email: the demo people are shared by tests
 * that run side by side, so none is used here except the team owner, who only makes an invite link.
 */
const PASSWORD = 'correct horse battery';
const OWNER = { email: 'demo@kairan.test', password: 'demo-password' };

const unique = (info: TestInfo, what: string) =>
	`E2E ${what} ${info.project.name} ${Math.random().toString(36).slice(2, 8)}`;
const emailFor = (info: TestInfo) =>
	`solo-${info.project.name}-${Math.random().toString(36).slice(2, 10)}@example.test`;

/**
 * Lets the page now open finish loading, then visits `path`. On an iPhone, a visit made while a page's scripts still
 * load stops them, and SvelteKit then loads that page again, which cuts the visit short ("interrupted by another
 * navigation"), as sign-in-providers.e2e.ts and public-link.e2e.ts wait for too.
 */
async function visit(page: Page, path: string) {
	await page.waitForLoadState('networkidle');
	return page.goto(path);
}

/** From a new email to the signed-in dashboard: no invite, so no team. */
async function signUp(page: Page, email: string) {
	await visit(page, '/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await expect(page.getByText(`No account for ${email} yet.`)).toBeVisible();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
}

async function newDocument(page: Page, title: string, text: string) {
	await visit(page, '/documents/new');
	await page.waitForLoadState('networkidle');
	await page.getByLabel('Title', { exact: true }).fill(title);
	await page.getByLabel('Markdown', { exact: true }).fill(text);
	await page.getByRole('button', { name: /^Create/ }).click();
	await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
	return new URL(page.url()).pathname;
}

test('TSK-E287C9 TSK-FF1499 a new account has no team: it writes, changes, downloads and shares nothing with anyone', async ({
	page
}, info) => {
	await signUp(page, emailFor(info));
	await expect(page.getByRole('heading', { name: 'Your own space' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Ask for access' })).toBeVisible();

	// The new-document page offers no department, person, role or invite.
	await visit(page, '/documents/new');
	await expect(page.getByText('Only you can read this.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Share' })).toHaveCount(0);
	await expect(page.getByLabel('Who can see this')).toHaveCount(0);

	const title = unique(info, 'solo');
	const path = await newDocument(page, title, '# Closing\n\n1. Lock the door.\n');
	await expect(page.getByRole('heading', { name: title })).toBeVisible();
	await expect(page.getByText('Lock the door.')).toBeVisible();

	// Edited through a draft, and official at once: nobody is asked.
	await visit(page, `${path}/edit`);
	await page
		.getByLabel('Markdown', { exact: true })
		.fill('# Closing\n\n1. Lock the door.\n2. Set the alarm.\n');
	await page.getByRole('button', { name: 'Review changes' }).click();
	await expect(page).toHaveURL(/\/edit\/review$/);
	await page.getByLabel(/Why/).fill('Added the alarm');
	await expect(page.getByRole('button', { name: 'Submit changes' })).toBeVisible();
	await page.getByRole('button', { name: 'Submit changes' }).click();
	await expect(page).toHaveURL(new RegExp(`${path}$`));
	await expect(page.getByText('Set the alarm.')).toBeVisible();

	// Every format downloads.
	for (const format of ['md', 'html', 'pdf', 'docx']) {
		const file = await page.request.get(`${path}/download?format=${format}`);
		expect(file.ok(), format).toBe(true);
	}
	const md = await page.request.get(`${path}/download?format=md`);
	expect(await md.text()).toContain('Set the alarm.');

	// It is listed under its own heading, and no Team page exists for this account.
	await visit(page, '/documents');
	await expect(page.getByRole('heading', { name: 'Your own documents' })).toBeVisible();
	await expect(page.getByRole('link', { name: title })).toBeVisible();
	for (const team of [
		'/team',
		'/team/roles',
		'/team/backup',
		'/documents/vault',
		'/account/claude-code',
		'/account/notices'
	]) {
		const response = await page.request.get(team);
		expect(response.status(), team).toBe(404);
	}
	await visit(page, '/account');
	await expect(page.getByRole('heading', { name: 'Keys for your AI assistant' })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Your team’s AI key' })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Notices' })).toHaveCount(0);
});

test('TSK-1EF96C a solo account that opens an invite link joins the team and keeps its own documents apart', async ({
	page,
	browser
}, info) => {
	// The team owner makes the invite link, in another browser.
	const ownerContext = await browser.newContext();
	const owner = await ownerContext.newPage();
	const origin = new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;
	try {
		const signedIn = await owner.request.post('/signin?/password', {
			form: OWNER,
			headers: { origin }
		});
		expect(signedIn.ok()).toBe(true);
		await owner.goto('/team');
		await owner.getByLabel('Role they get').selectOption({ label: 'Viewer' });
		await owner.getByRole('button', { name: 'Create invite link' }).click();
		const link = await owner.getByLabel('Your invite link').inputValue();
		const invitePath = new URL(link).pathname;

		await signUp(page, emailFor(info));
		const title = unique(info, 'mine');
		const path = await newDocument(page, title, '# Mine\n\n1. Only for me.\n');

		await visit(page, invitePath);
		await page.getByRole('button', { name: /^Join / }).click();
		await expect(page).toHaveURL(/\/dashboard$/);

		// Both lists: the team's documents, and, apart from them, its own.
		await visit(page, '/documents');
		await expect(page.getByRole('heading', { name: 'Your own documents' })).toBeVisible();
		const own = page.getByRole('region', { name: 'Your own documents' });
		await expect(own.getByRole('link', { name: title })).toBeVisible();
		await visit(page, '/dashboard');
		await expect(page.getByRole('heading', { name: 'Your own documents' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();

		// Still its own: the team's owner cannot open it.
		await visit(page, path);
		await expect(page.getByText('Only you can read this.')).toBeVisible();
		const seen = await owner.request.get(path);
		expect(seen.status()).toBe(404);
	} finally {
		await ownerContext.close();
	}
});
