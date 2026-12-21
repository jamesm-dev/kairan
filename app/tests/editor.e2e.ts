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

/**
 * Chooses who will see a new document, in the drawer the dashed "+" opens: the whole team (no department
 * ticked), or one department (each is named with its role, "HR Editor").
 */
async function chooseWhoSees(page: Page, place: string) {
	await page.getByRole('button', { name: /^Who can see this:/ }).click();
	const drawer = page.locator('#place-drawer');
	if (place === 'Whole team') {
		for (const box of await drawer.getByRole('checkbox').all()) await box.uncheck();
	} else await drawer.getByRole('checkbox', { name: new RegExp(`^${place} `) }).check();
	await drawer.getByRole('button', { name: 'Done' }).click();
	await expect(page.getByRole('button', { name: `Who can see this: ${place}` })).toBeVisible();
}

/** Makes a document open to the whole team through the form, and lands on it. */
async function createDocument(page: Page, title: string, text = OFFICIAL): Promise<string> {
	await page.goto('/documents/new');
	await page.waitForLoadState('networkidle');
	await page.getByLabel('Title', { exact: true }).fill(title);
	await chooseWhoSees(page, 'Whole team');
	await page.getByLabel('Markdown', { exact: true }).fill(text);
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
		// Laid out like a document: the same bar, with Share, the title as the heading.
		await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(
			'New document'
		);
		await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
		await page.waitForLoadState('networkidle');
		// Preview shows the document as it will look; Write goes back to the text.
		await page.getByLabel('Markdown', { exact: true }).fill('## Preview heading');
		await page.getByRole('button', { name: 'Preview', exact: true }).click();
		await expect(
			page
				.getByRole('region', { name: 'Preview' })
				.getByRole('heading', { name: 'Preview heading' })
		).toBeVisible();
		await expect(page.getByLabel('Markdown', { exact: true })).toBeHidden();
		await page.getByRole('button', { name: 'Write', exact: true }).click();
		await expect(page.getByLabel('Markdown', { exact: true })).toBeVisible();
		const title = unique(info);
		await createDocument(page, title);
		// The document's own heading; the activity panel beside it has one too.
		await expect(page.getByRole('heading', { level: 2, name: 'Start', exact: true })).toBeVisible();
		await expect(
			page.getByRole('listitem').filter({ hasText: /^First step\s*(Why\?)?$/ })
		).toBeVisible();
	});

	test('a document made inside a department is seen by that department', async ({ page }, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, 'editor');
		await page.goto('/documents/new');
		await page.waitForLoadState('networkidle');
		const title = unique(info);
		await page.getByLabel('Title', { exact: true }).fill(title);
		await chooseWhoSees(page, 'HR');
		await page.getByLabel('Markdown', { exact: true }).fill(OFFICIAL);
		await page.getByRole('button', { name: 'Create document' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
		await expect(page.getByRole('button', { name: /^Who can see this: HR/ })).toBeVisible();
	});

	test('a refused title keeps what was typed', async ({ page }, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, 'owner');
		const title = unique(info);
		await createDocument(page, title);
		await page.goto('/documents/new');
		await page.getByLabel('Title', { exact: true }).fill(title);
		await page.getByLabel('Markdown', { exact: true }).fill('Kept text');
		await page.getByRole('button', { name: 'Create document' }).click();
		await expect(page.getByRole('alert')).toContainText('There is already a document called');
		// In the bar with the button just pressed, not under a long text where nobody looks.
		await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 });
		await expect(page.getByLabel('Markdown', { exact: true })).toHaveValue('Kept text');
		await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title);
	});
});

test.describe('ADR-0016 TSK-E6F211 TSK-86B440 TSK-93C9D3 TSK-AEF7EF choosing who sees it while creating', () => {
	test('the owner places it in HR, shares it with one person, and invites someone new who joins with the link', async ({
		page,
		browser
	}, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');
		await signInAs(page, 'owner');
		await page.goto('/documents/new');
		await page.waitForLoadState('networkidle');
		const title = unique(info);
		await page.getByLabel('Title', { exact: true }).fill(title);
		await page.getByLabel('Markdown', { exact: true }).fill(OFFICIAL);

		const whoSees = page.getByRole('button', { name: /^Who can see this:/ });
		await whoSees.click();
		const drawer = page.locator('#place-drawer');
		const people = drawer.getByRole('list', { name: 'People who can see this' });
		const listed = (email: string) => people.getByRole('listitem').filter({ hasText: email });
		// Nothing ticked: open to the whole team, everyone listed by their team role.
		await expect(drawer.getByRole('checkbox', { checked: true })).toHaveCount(0);
		await expect(
			drawer.getByText('Open to the whole team, each person by their team role.')
		).toBeVisible();
		await expect(listed(EMAILS.viewer)).toContainText('via Team role: Viewer');
		// The team owner may place it in any department; the list follows, as the document will show it.
		await drawer.getByRole('checkbox', { name: /^HR / }).check();
		await expect(listed(EMAILS.editor)).toContainText('via HR:');
		await expect(listed(EMAILS.viewer)).toHaveCount(0);
		await drawer.getByRole('button', { name: 'Done' }).click();

		// Share, as on a document: one person outside HR, with a role.
		await page.getByRole('button', { name: 'Share', exact: true }).click();
		const sheet = page.locator('#share-sheet');
		const person = sheet.getByLabel('Person', { exact: true });
		// HR's own members are not offered: they have it already.
		await expect(person.locator('option', { hasText: EMAILS.editor })).toHaveCount(0);
		await person.selectOption({ label: EMAILS.viewer });
		await sheet.getByLabel('Role', { exact: true }).selectOption({ label: 'Editor' });
		await sheet.getByRole('button', { name: 'Give access' }).click();
		await expect(sheet.getByLabel(`Role for ${EMAILS.viewer}`)).toBeVisible();

		const newcomer = `e2e-${Date.now()}@example.test`;
		await sheet.getByLabel('Email', { exact: true }).fill(newcomer);
		await sheet.getByLabel('Invite as', { exact: true }).selectOption({ label: 'Editor' });
		await expect(
			sheet.getByText('They join your team as a viewer, with this document shared as editor.')
		).toBeVisible();
		await sheet.getByRole('button', { name: 'Done' }).click();
		await expect(
			page.getByRole('button', { name: 'Who can see this: HR and 2 people' })
		).toBeVisible();
		await whoSees.click();
		await expect(listed(EMAILS.viewer)).toContainText('via Shared: Editor');
		const foretold = await people.innerText();
		await drawer.getByRole('button', { name: 'Done' }).click();

		await page.getByRole('button', { name: 'Create document' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
		const link = await page.getByLabel(newcomer, { exact: true }).inputValue();
		expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
		await page.getByRole('link', { name: 'Open the document' }).click();
		await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
		const documentPath = new URL(page.url()).pathname;
		// The document's own drawer lists exactly who the new page said would see it.
		await page.getByRole('button', { name: /^Who can see this:/ }).click();
		const shown = page
			.locator('#reach-drawer')
			.getByRole('list', { name: 'People who can see this' });
		await expect(shown).toBeVisible();
		await expect.poll(() => shown.innerText()).toBe(foretold);

		// The person shared with can edit it.
		const viewer = await windowFor(browser, 'viewer', info);
		await viewer.goto(documentPath);
		await expect(viewer.getByRole('link', { name: 'Edit' })).toBeVisible();
		await viewer.context().close();

		// The newcomer follows the link, makes an account with that email, and joins.
		const context = await browser.newContext({ baseURL: info.project.use.baseURL });
		const outsider = await context.newPage();
		const invitePath = new URL(link).pathname;
		await outsider.goto(`/signin?to=${encodeURIComponent(invitePath)}`);
		await outsider.getByLabel('Email').fill(newcomer);
		await outsider.getByRole('button', { name: 'Continue', exact: true }).click();
		await outsider.getByLabel('Password', { exact: true }).fill('correct horse battery');
		await outsider.getByLabel('Retype password').fill('correct horse battery');
		await outsider.getByRole('button', { name: 'Create account' }).click();
		await expect(outsider.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
		await outsider.getByRole('link', { name: 'Continue', exact: true }).click();
		await expect(outsider).toHaveURL(new RegExp(`${invitePath}$`));
		await expect(outsider.getByText(`shared with you as`)).toContainText(title);
		await outsider.getByRole('button', { name: /^Join / }).click();
		await expect(outsider).toHaveURL(/\/dashboard$/);
		await outsider.goto(documentPath);
		await expect(outsider.getByRole('heading', { level: 1 })).toHaveText(title);
		await context.close();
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
		const box = page.getByLabel('Markdown', { exact: true });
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

		// For the team owner, Edit changes the text in place (tests/owner-edit.e2e.ts): a draft is the
		// other way, offered there.
		await page.getByRole('link', { name: 'Edit', exact: true }).click();
		await page.getByRole('link', { name: 'Write a draft instead' }).click();
		await expect(page).toHaveURL(new RegExp(`/documents/${id}/edit$`));
		await page.waitForLoadState('networkidle');
		await expect(savedLine(page, 'Not saved yet')).toBeVisible();
		const box = page.getByLabel('Markdown', { exact: true });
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
			await owner
				.getByLabel('Markdown', { exact: true })
				.fill('Only the owner may read this draft.');
			await owner.getByRole('button', { name: 'Save draft' }).click();
			await expect(savedLine(owner, /Draft saved/)).toBeVisible();

			await approver.goto(`/documents/${id}/edit`);
			await expect(approver.getByLabel('Markdown', { exact: true })).toHaveValue(OFFICIAL);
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
			// Let the error page's script settle: on iPhone the next visit could otherwise be cut short
			// by this page's own start-up ("interrupted by another navigation").
			await page.waitForLoadState('networkidle');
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
		await page
			.getByLabel('Markdown', { exact: true })
			.fill('## Start\n\n1. First step\n2. Second step, changed\n');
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
		await expect(page.getByText('Second step, changed', { exact: true })).toBeVisible();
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

test.describe('TSK-8EBA87 TSK-C70D31 the toolbar and [[ suggestions', () => {
	/** The editor of a document HR's editor can change; nothing here is saved. */
	async function openEditor(page: Page) {
		const problems: string[] = [];
		page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
		page.on('pageerror', (e) => problems.push(e.message));
		await signInAs(page, 'editor');
		await page.goto(`/documents/${HOLIDAY_ID}/edit`);
		await page.waitForLoadState('networkidle');
		return { box: page.getByLabel('Markdown', { exact: true }), problems };
	}
	const select = (box: ReturnType<Page['getByLabel']>, from: number, to: number) =>
		box.evaluate((el: HTMLTextAreaElement, [a, b]) => el.setSelectionRange(a!, b!), [from, to]);

	test('the toolbar and shortcuts format the selection, and undo takes it back', async ({
		page
	}) => {
		const { box, problems } = await openEditor(page);
		await box.fill('Say hello now');
		await select(box, 4, 9);
		await page.getByRole('button', { name: 'Bold', exact: true }).click();
		await expect(box).toHaveValue('Say **hello** now');
		// The edit is one step for the browser's undo.
		await box.press('ControlOrMeta+z');
		await expect(box).toHaveValue('Say hello now');

		await select(box, 4, 9);
		await box.press('ControlOrMeta+i');
		await expect(box).toHaveValue('Say *hello* now');

		await box.fill('one\ntwo');
		await select(box, 0, 7);
		await page.getByRole('button', { name: 'Numbered steps' }).click();
		await expect(box).toHaveValue('1. one\n2. two');
		await page.getByRole('button', { name: 'Bulleted list' }).click();
		await expect(box).toHaveValue('- one\n- two');

		// One stop for Tab; the arrow keys move along the toolbar.
		const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
		await toolbar.getByRole('button', { name: 'Heading' }).focus();
		await page.keyboard.press('ArrowRight');
		await expect(toolbar.getByRole('button', { name: 'Bold', exact: true })).toBeFocused();
		expect(problems).toEqual([]);
	});

	test('typing [[ suggests only documents the person can read, and Enter links one', async ({
		page
	}) => {
		const { box, problems } = await openEditor(page);
		await box.fill('See ');
		await box.press('End');
		await box.pressSequentially('[[');
		const options = page.getByRole('listbox', { name: 'Documents to link to' }).getByRole('option');
		await expect(options.first()).toBeVisible();
		// Typing narrows the list. HR's editor reads Expense claims, but not the Price list (Sales), not
		// the Board meeting notes (Leadership), and this document is never offered for itself.
		// The words on screen (the same words are also read out, from a hidden live region after it).
		const none = page.getByText('No document you can open is called that.').first();
		for (const words of ['Price', 'Board meeting', 'Holiday']) {
			await box.pressSequentially(words);
			await expect(none).toBeVisible();
			await expect(options).toHaveCount(0);
			for (let i = 0; i < words.length; i++) await box.press('Backspace');
		}
		await box.pressSequentially('exp');
		await expect(options).toHaveText(['Expense claims']);
		await box.press('Enter');
		await expect(box).toHaveValue('See [[Expense claims]]');
		await expect(options).toHaveCount(0);

		// Escape closes the list; the toolbar's button opens it again between new brackets.
		await box.pressSequentially(' and [[');
		await expect(options.first()).toBeVisible();
		await box.press('Escape');
		await expect(options).toHaveCount(0);
		await box.press('Backspace');
		await box.press('Backspace');
		await page.getByRole('button', { name: 'Link to a document' }).click();
		await expect(options.first()).toBeVisible();
		await box.press('ArrowDown');
		await box.press('Enter');
		await expect(box).toHaveValue(/^See \[\[Expense claims\]\] and \[\[[^\]]+\]\]$/);
		expect(problems).toEqual([]);
	});

	test('Enter carries a list on, Tab nests an item, and Enter on an empty item ends the list', async ({
		page
	}) => {
		const { box, problems } = await openEditor(page);
		await box.fill('');
		await box.pressSequentially('1. Open the form');
		await box.press('Enter');
		await expect(box).toHaveValue('1. Open the form\n2. ');
		// Tab puts it under the step above, counting again from 1 (a, b, c in Kairan's style).
		await box.press('Tab');
		await expect(box).toHaveValue('1. Open the form\n   1. ');
		await expect(box).toBeFocused();
		await box.pressSequentially('Sign it');
		await box.press('Shift+Tab');
		await expect(box).toHaveValue('1. Open the form\n2. Sign it');
		await box.press('Enter');
		await box.press('Enter');
		await expect(box).toHaveValue('1. Open the form\n2. Sign it\n');

		await box.pressSequentially('\n- milk');
		await box.press('Enter');
		await expect(box).toHaveValue('1. Open the form\n2. Sign it\n\n- milk\n- ');
		expect(problems).toEqual([]);
	});
});

test('TSK-B3A525 the preview of a new document has the "Kairan style" switch, and keeps what was typed', async ({
	page
}, info) => {
	const problems: string[] = [];
	page.on('pageerror', (e) => problems.push(e.message));
	await signInAs(page, 'owner');
	await page.goto('/documents/new');
	await page.waitForLoadState('networkidle');
	const title = `E2E look ${info.project.name} ${Date.now()}`;
	await page.getByLabel('Title', { exact: true }).fill(title);
	const box = page.getByLabel('Markdown', { exact: true });
	await box.fill('1. One\n   1. Under it');

	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	const body = page.locator('.md-body');
	await expect(body).toHaveClass(/md-kairan/);
	// Steps under a step count a, b, c.
	await expect(body.locator('ol ol')).toHaveCSS('list-style-type', 'lower-alpha');
	await page.getByRole('switch', { name: 'Kairan style' }).click();
	await expect(body).toHaveClass(/md-plain/);
	await expect(body.locator('ol ol')).toHaveCSS('list-style-type', 'decimal');

	await page.getByRole('button', { name: 'Write', exact: true }).click();
	await expect(box).toHaveValue('1. One\n   1. Under it');
	await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title);
	expect(problems).toEqual([]);
});
