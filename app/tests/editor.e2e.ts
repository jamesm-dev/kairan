import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

/**
 * TSK-FA09F5 TSK-04D774 TSK-5C9359 TSK-FF980F The Markdown editor: making a document, a private draft,
 * the review and the submit. Tests that change data run on the laptop project only and use documents they
 * create with a unique title (all start with "E2E ", which the lists test in access.e2e.ts leaves out).
 */
const PASSWORD = 'demo-password';
const EMAILS = {
	owner: 'demo@kairan.test',
	viewer: 'viewer@kairan.test',
	editor: 'editor@kairan.test',
	approver: 'approver@kairan.test'
};
type Person = keyof typeof EMAILS;

const HOLIDAY_ID = '00000000-0000-4000-8000-000000000101';
const PRICE_ID = '00000000-0000-4000-8000-000000000102';

const originOf = (info: TestInfo) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

async function signInAs(page: Page, who: Person, info = test.info()) {
	const response = await page.request.post('/signin?/password', {
		form: { email: EMAILS[who], password: PASSWORD },
		headers: { origin: originOf(info) }
	});
	expect(response.ok()).toBe(true);
}

async function windowFor(browser: Browser, who: Person, info: TestInfo): Promise<Page> {
	const context = await browser.newContext({ baseURL: info.project.use.baseURL });
	const page = await context.newPage();
	await signInAs(page, who, info);
	return page;
}

const unique = (info: TestInfo) => `E2E ${info.project.name} ${Date.now()}`;
const OFFICIAL = '## Start\n\n1. First step\n2. Second step\n';

/** Makes a document open to the whole team through the form, and lands on it. */
async function createDocument(page: Page, title: string, text = OFFICIAL): Promise<string> {
	await page.goto('/documents/new');
	await page.getByLabel('Title').fill(title);
	await page.getByLabel('Who can see it').selectOption({ label: 'Whole team' });
	await page.getByLabel('Markdown').fill(text);
	await page.getByRole('button', { name: 'Create document' }).click();
	await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
	return new URL(page.url()).pathname.split('/').pop()!;
}

const entries = async (page: Page) => {
	const words = await page.locator('p', { hasText: 'in the record' }).first().innerText();
	return Number(/(\d+) entr/.exec(words)![1]);
};
const savedLine = (page: Page, words: string | RegExp) =>
	page.getByText(words).filter({ visible: true });

test.describe('TSK-FA09F5 making a document', () => {
	test('a person whose role cannot create documents has no button and no form', async ({
		page
	}) => {
		await signInAs(page, 'viewer');
		await page.goto('/documents');
		await expect(page.getByRole('link', { name: 'New document' })).toHaveCount(0);
		await page.goto('/documents/new');
		await expect(page.getByText('Your role cannot create documents.')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Create document' })).toHaveCount(0);
	});

	test('the owner makes a document, and sees it written out', async ({ page }, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, 'owner');
		await page.goto('/documents');
		await page.getByRole('link', { name: 'New document' }).click();
		await expect(page).toHaveURL(/\/documents\/new$/);
		// The live preview, as the person types.
		await page.getByLabel('Markdown').fill('## Preview heading');
		await expect(
			page
				.getByRole('region', { name: 'Preview' })
				.getByRole('heading', { name: 'Preview heading' })
		).toBeVisible();
		const title = unique(info);
		await createDocument(page, title);
		await expect(page.getByRole('heading', { level: 2 })).toHaveText('Start');
		await expect(page.getByRole('listitem').filter({ hasText: 'First step' })).toBeVisible();
	});

	test('a refused title keeps what was typed', async ({ page }, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, 'owner');
		const title = unique(info);
		await createDocument(page, title);
		await page.goto('/documents/new');
		await page.getByLabel('Title').fill(title);
		await page.getByLabel('Markdown').fill('Kept text');
		await page.getByRole('button', { name: 'Create document' }).click();
		await expect(page.getByRole('alert')).toContainText('There is already a document called');
		await expect(page.getByLabel('Markdown')).toHaveValue('Kept text');
		await expect(page.getByLabel('Title')).toHaveValue(title);
	});
});

test.describe('TSK-04D774 a draft survives, with a live preview', () => {
	test('the Write / Preview switch on a phone, and both side by side on a laptop', async ({
		page
	}, info) => {
		// The owner only reads a document in a department they are not in: HR's editor edits this one.
		await signInAs(page, 'editor');
		await page.goto(`/documents/${HOLIDAY_ID}/edit`);
		await page.waitForLoadState('networkidle');
		const box = page.getByLabel('Markdown');
		const preview = page.getByRole('region', { name: 'Preview' });
		if (info.project.name === 'laptop') {
			await expect(box).toBeVisible();
			await expect(preview).toBeVisible();
		} else {
			await expect(box).toBeVisible();
			await expect(preview).toBeHidden();
			await page.getByRole('button', { name: 'Preview', exact: true }).click();
			await expect(preview).toBeVisible();
			await expect(box).toBeHidden();
			await page.getByRole('button', { name: 'Write', exact: true }).click();
			await expect(box).toBeVisible();
		}
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow).toBe(0);
	});

	test('saved with the button and with Ctrl+S, kept over a reload, then discarded', async ({
		page
	}, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, 'owner');
		const title = unique(info);
		const id = await createDocument(page, title);

		await page.getByRole('link', { name: 'Edit', exact: true }).click();
		await expect(page).toHaveURL(new RegExp(`/documents/${id}/edit$`));
		await page.waitForLoadState('networkidle');
		await expect(savedLine(page, 'Not saved yet')).toBeVisible();
		const box = page.getByLabel('Markdown');
		await expect(box).toHaveValue(OFFICIAL);

		await box.fill(`${OFFICIAL}\nA draft line.\n`);
		await page.getByRole('button', { name: 'Save draft' }).click();
		await expect(savedLine(page, /Draft saved/)).toBeVisible();
		await page.reload();
		await expect(box).toHaveValue(`${OFFICIAL}\nA draft line.\n`);

		await box.fill(`${OFFICIAL}\nA second draft line.\n`);
		await box.press('Control+s');
		await expect(savedLine(page, /Draft saved/)).toBeVisible();
		await page.reload();
		await expect(box).toHaveValue(`${OFFICIAL}\nA second draft line.\n`);

		// The document page offers to carry on, and still shows the official text.
		await page.goto(`/documents/${id}`);
		await expect(page.getByText('A second draft line.')).toHaveCount(0);
		await page.getByRole('link', { name: 'Continue draft' }).click();

		page.once('dialog', (dialog) => dialog.accept());
		await page.getByRole('button', { name: 'Discard' }).click();
		await expect(savedLine(page, 'Not saved yet')).toBeVisible();
		await expect(box).toHaveValue(OFFICIAL);
	});
});

test.describe('TSK-5C9359 a draft is private', () => {
	test('another person opening the editor sees the official text', async ({ browser }, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		const owner = await windowFor(browser, 'owner', info);
		const approver = await windowFor(browser, 'approver', info);
		try {
			const id = await createDocument(owner, unique(info));
			await owner.goto(`/documents/${id}/edit`);
			await owner.waitForLoadState('networkidle');
			await owner.getByLabel('Markdown').fill('Only the owner may read this draft.');
			await owner.getByRole('button', { name: 'Save draft' }).click();
			await expect(savedLine(owner, /Draft saved/)).toBeVisible();

			await approver.goto(`/documents/${id}/edit`);
			await expect(approver.getByLabel('Markdown')).toHaveValue(OFFICIAL);
			await expect(approver.getByText('Not saved yet').filter({ visible: true })).toBeVisible();
			await approver.goto(`/documents/${id}`);
			await expect(approver.getByRole('link', { name: 'Edit', exact: true })).toBeVisible();
		} finally {
			await owner.context().close();
			await approver.context().close();
		}
	});

	test('a person who cannot edit gets the same 404 on the editor and the review, and no Edit button', async ({
		page
	}) => {
		await signInAs(page, 'viewer');
		await page.goto(`/documents/${PRICE_ID}`);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Price list');
		await expect(page.getByRole('link', { name: /^(Edit|Continue draft)$/ })).toHaveCount(0);
		for (const path of [`/documents/${PRICE_ID}/edit`, `/documents/${PRICE_ID}/edit/review`]) {
			const response = await page.goto(path);
			expect(response?.status(), path).toBe(404);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText("We can't find that page");
		}
	});
});

test.describe('TSK-FF980F reviewing and submitting', () => {
	test('the review lists the change, a reason is needed, and the document then shows the new text', async ({
		page
	}, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, 'owner');
		const id = await createDocument(page, unique(info));
		const before = await entries(page);

		// No draft: there is nothing to review (the same 404 as no access).
		expect((await page.goto(`/documents/${id}/edit/review`))?.status()).toBe(404);

		await page.goto(`/documents/${id}/edit`);
		await page.waitForLoadState('networkidle');
		await page.getByLabel('Markdown').fill('## Start\n\n1. First step\n2. Second step, changed\n');
		await page.getByRole('button', { name: 'Review changes' }).click();
		await expect(page).toHaveURL(new RegExp(`/documents/${id}/edit/review$`));
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review your changes');
		const changes = page.getByRole('list', { name: 'Changes' }).getByRole('listitem');
		await expect(changes).toHaveCount(1);
		await expect(changes.first()).toContainText('Edited');
		await expect(changes.first()).toContainText('2. Second step, changed');

		// Without a reason the form does not go (the browser refuses an empty required box)...
		await page.getByRole('button', { name: 'Submit changes' }).click();
		await expect(page).toHaveURL(/\/edit\/review$/);
		// ...and the server refuses one that is only spaces.
		await page.getByLabel('Why are you making this change?').fill('   ');
		await page.getByRole('button', { name: 'Submit changes' }).click();
		await expect(page.getByRole('alert')).toHaveText('Say why you are making this change.');
		await expect(page).toHaveURL(/\/edit\/review$/);

		await page.getByLabel('Why are you making this change?').fill('The second step was unclear');
		await page.getByRole('button', { name: 'Submit changes' }).click();
		await expect(page).toHaveURL(new RegExp(`/documents/${id}$`));
		await expect(page.getByText('Second step, changed')).toBeVisible();
		expect(await entries(page)).toBe(before + 1);
		// The draft became the official text: nothing left to continue.
		await expect(page.getByRole('link', { name: 'Edit', exact: true })).toBeVisible();
	});

	test('a draft that matches the document has nothing to review', async ({ page }, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, 'owner');
		const id = await createDocument(page, unique(info));
		await page.goto(`/documents/${id}/edit`);
		await page.waitForLoadState('networkidle');
		await page.getByRole('button', { name: 'Review changes' }).click();
		await expect(page.getByText('Nothing has changed.')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Submit changes' })).toHaveCount(0);
		await expect(page.getByRole('link', { name: 'Back to editing' })).toBeVisible();
	});
});
