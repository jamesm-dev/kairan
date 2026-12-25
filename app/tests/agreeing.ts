import {
	expect,
	test,
	type APIResponse,
	type Browser,
	type Locator,
	type Page,
	type TestInfo
} from '@playwright/test';

/** What the tests of waiting changes and of clashes both do: people, a document with the gate on, a change. */
const PASSWORD = 'demo-password';
export const OWNER = 'demo@kairan.test';
export const WRITER = 'writer@kairan.test';
export const LEAD = 'lead@kairan.test';
export const APPROVER = 'approver@kairan.test';
export const VIEWER = 'viewer@kairan.test';
export const CHECKLIST = '/documents/00000000-0000-4000-8000-000000000107';
const OFFICIAL = '## Start\n\n1. First step\n2. Second step\n';

/**
 * How long a test that plays several people may take. Each person signs in and opens their own pages,
 * and on GitHub's iPhone browser such a test takes 20 to 30 s, Playwright's usual limit: three of them
 * ran out of time there, on their last lines (run 49861239010). Three times the usual, as `test.slow()`.
 */
export const SEVERAL_PEOPLE = { timeout: 90_000 };

const originOf = (info: TestInfo) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

/** Straight to the password step: no email lookup, which is rate-limited. */
export async function signInAs(page: Page, email: string, info = test.info()) {
	const response = await page.request.post('/signin?/password', {
		form: { email, password: PASSWORD },
		headers: { origin: originOf(info) }
	});
	expect(response.ok()).toBe(true);
}

export async function windowFor(browser: Browser, email: string, info: TestInfo, script = true) {
	const context = await browser.newContext({ ...info.project.use, javaScriptEnabled: script });
	const page = await context.newPage();
	await signInAs(page, email, info);
	return page;
}

/** Sends a form as the browser would, without the page. */
export const send = (page: Page, to: string, form: Record<string, string>, info = test.info()) =>
	page.request.post(to, {
		form,
		headers: { origin: originOf(info), accept: 'text/html' },
		maxRedirects: 0
	});
const landsOn = (response: APIResponse) =>
	new URL(response.headers()['location'] ?? '', response.url()).pathname;

const unique = (info: TestInfo) =>
	`E2E gate ${info.project.name} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export const card = (owner: Page, name: string) => owner.getByRole('region', { name, exact: true });
export const gateOf = (owner: Page, name: string) =>
	card(owner, name).getByRole('switch', { name: 'Changes need approval' });

/** A department whose people approve, with these people in it. The owner stays outside it. */
export async function makeDepartment(owner: Page, people: string[], role = 'Approver') {
	const name = unique(test.info());
	await owner.goto('/team/departments');
	const roleId = await owner
		.locator('#new-dep-role option', { hasText: new RegExp(`^${role}$`) })
		.getAttribute('value');
	expect((await send(owner, '/team/departments?/create', { name, role: roleId! })).ok()).toBe(true);
	await owner.goto('/team/departments');
	const heading = await card(owner, name).getByRole('heading', { level: 2 }).getAttribute('id');
	const id = heading!.replace(/^dep-/, '');
	for (const email of people) {
		const account = await card(owner, name)
			.locator(`#add-${id} option`, { hasText: email })
			.getAttribute('value');
		const added = await send(owner, '/team/departments?/add', {
			department: id,
			account: account!
		});
		expect(added.ok()).toBe(true);
	}
	// Safari: leaving while the page's scripts still load makes SvelteKit load the page again.
	await owner.waitForLoadState('networkidle');
	return { name, id };
}

/** A new document in that department. */
export async function makeDocument(owner: Page, department: string, text = OFFICIAL) {
	const title = unique(test.info());
	const made = await send(owner, '/documents/new?/create', { title, text, department });
	const path = landsOn(made);
	expect(path, await made.text()).toMatch(/^\/documents\/[0-9a-f-]{36}$/);
	return { title, path };
}

/** A document where changes wait for the writer, the lead and the approver. */
export async function gatedDocument(owner: Page, text = OFFICIAL) {
	const department = await makeDepartment(owner, [WRITER, LEAD, APPROVER]);
	const on = { department: department.id, to: 'on' };
	expect((await send(owner, '/team/departments?/gate', on)).ok()).toBe(true);
	return { department, ...(await makeDocument(owner, department.id, text)) };
}

/** Writes a draft over what is in the editor and sends it, as a person does. */
export async function submit(page: Page, from: string, to: string, reason: string, button: string) {
	const box = page.getByLabel('Markdown', { exact: true });
	await page.waitForLoadState('networkidle');
	const text = await box.inputValue();
	expect(text).toContain(from);
	const wanted = text.replace(from, to);
	// On an iPhone the page's script can still be starting while the box is filled: the box's text is
	// set again, the selection goes, and the new words land after the old ones (the text twice, seen on
	// a push on 2026-12-17). So the box must hold exactly the new text before it is sent.
	await expect(async () => {
		await box.fill(wanted);
		await expect(box).toHaveValue(wanted, { timeout: 1_000 });
	}).toPass();
	await page.getByRole('button', { name: 'Review changes' }).click();
	// Both clicks wait on the server. With every browser's server busy at once (a full run before a push),
	// one took longer than the usual 5 s on 2026-12-19, and passed alone: so they get longer.
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review your changes', {
		timeout: 15_000
	});
	await page.waitForLoadState('networkidle');
	await page.getByRole('textbox').fill(reason);
	await page.getByRole('button', { name: button }).click();
	// Sent: the page has left the review. A test that goes elsewhere next would otherwise cut the send short.
	await expect(page).not.toHaveURL(/\/edit\/review(\?|$)/, { timeout: 15_000 });
}

/**
 * Objects to the one change waiting on a document, as someone asked about it, and waits until the server has
 * taken the objection. When several people without script answer in turn, only then may the next one answer, or
 * theirs could arrive first and find nothing settled. A folded box is no proof: with the answer held back 6.5 s,
 * the box folded before it came 9 times in 10. And with every browser's server busy at once (a full run before a
 * push), the box was still open after the usual 5 s on iPhone on 2026-12-24, so the wait is longer, as in submit().
 */
export async function sendObjection(page: Page, path: string, why: string) {
	await page.goto(`${path}/activity`);
	await page.getByText('Object', { exact: true }).click();
	await page.getByLabel('Why do you object?').fill(why);
	const answered = page.waitForResponse((r) => r.request().method() === 'POST', {
		timeout: 15_000
	});
	await page.getByRole('button', { name: 'Send objection' }).click();
	// A yes: a refusal would open the box again.
	expect((await answered).status(), 'the objection is taken').toBe(200);
	await expect(page.getByLabel('Why do you object?')).toBeHidden();
}

/**
 * Presses a button in a window without script, and waits for its form post's answer. Under a whole push's load
 * on an iPhone a clash's "Keep mine" still showed 5 s after the press: the page was read before the answer came.
 */
export async function postWithoutScript(page: Page, button: Locator) {
	const answered = page.waitForResponse((r) => r.request().method() === 'POST', {
		timeout: 15_000
	});
	await button.click();
	expect((await answered).status(), 'the form is taken').toBeLessThan(400);
}

export const waiting = (page: Page) => page.getByRole('list', { name: 'Waiting changes' });
export const answers = (page: Page) => page.getByRole('list', { name: 'Answers' });
export const history = (page: Page) =>
	page.getByRole('list', { name: 'Changes, newest first' }).locator(':scope > li');
export const noSideways = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * Reloads until `what` shows. The clash checker works after a change is sent, so what it found comes a
 * moment later: waiting for it is by reloading, never by a fixed sleep.
 */
export async function untilShown(page: Page, what: Locator, timeout = 30_000) {
	await expect(async () => {
		await page.reload();
		await expect(what).toBeVisible({ timeout: 1_500 });
	}).toPass({ timeout, intervals: [500, 1_000] });
	// The page may still be fetching the code of what it shows. A visit started now cuts that off, and
	// SvelteKit answers by loading this page again over the visit (seen on an iPhone, 2026-12-19).
	await page.waitForLoadState('networkidle');
}

export const found = (page: Page) => page.locator('[data-found]');

/** Two lines with no number in them, to give each a different one without clashing with the line it replaces. */
export const TWO_DOORS =
	'## Start\n\n1. Lock the front door when the shop closes\n2. Lock the back door when the shop closes\n';
