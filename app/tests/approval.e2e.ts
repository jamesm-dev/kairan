import {
	expect,
	test,
	type APIResponse,
	type Browser,
	type Page,
	type TestInfo
} from '@playwright/test';

/**
 * Agreeing to a change before it counts (ADR-0018, ADR-0019; epic "Approval Rounds"). Each test makes its
 * own department and document, named "E2E …": the projects share one database, and the demo checklist's
 * own waiting changes are only looked at.
 */
const PASSWORD = 'demo-password';
const OWNER = 'demo@kairan.test';
const WRITER = 'writer@kairan.test';
const LEAD = 'lead@kairan.test';
const APPROVER = 'approver@kairan.test';
const VIEWER = 'viewer@kairan.test';
const CHECKLIST = '/documents/00000000-0000-4000-8000-000000000107';
const OFFICIAL = '## Start\n\n1. First step\n2. Second step\n';

const originOf = (info: TestInfo) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

/** Straight to the password step: no email lookup, which is rate-limited. */
async function signInAs(page: Page, email: string, info = test.info()) {
	const response = await page.request.post('/signin?/password', {
		form: { email, password: PASSWORD },
		headers: { origin: originOf(info) }
	});
	expect(response.ok()).toBe(true);
}

async function windowFor(browser: Browser, email: string, info: TestInfo, script = true) {
	const context = await browser.newContext({ ...info.project.use, javaScriptEnabled: script });
	const page = await context.newPage();
	await signInAs(page, email, info);
	return page;
}

/** Sends a form as the browser would, without the page. */
const send = (page: Page, to: string, form: Record<string, string>, info = test.info()) =>
	page.request.post(to, {
		form,
		headers: { origin: originOf(info), accept: 'text/html' },
		maxRedirects: 0
	});
const landsOn = (response: APIResponse) =>
	new URL(response.headers()['location'] ?? '', response.url()).pathname;

const unique = (info: TestInfo) =>
	`E2E gate ${info.project.name} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const card = (owner: Page, name: string) => owner.getByRole('region', { name, exact: true });
const gateOf = (owner: Page, name: string) =>
	card(owner, name).getByRole('switch', { name: 'Changes need approval' });

/** A department whose people approve, with these people in it. The owner stays outside it. */
async function makeDepartment(owner: Page, people: string[], role = 'Approver') {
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
async function makeDocument(owner: Page, department: string) {
	const title = unique(test.info());
	const made = await send(owner, '/documents/new?/create', { title, text: OFFICIAL, department });
	const path = landsOn(made);
	expect(path, await made.text()).toMatch(/^\/documents\/[0-9a-f-]{36}$/);
	return { title, path };
}

/** A document where changes wait for the writer, the lead and the approver. */
async function gatedDocument(owner: Page) {
	const department = await makeDepartment(owner, [WRITER, LEAD, APPROVER]);
	const on = { department: department.id, to: 'on' };
	expect((await send(owner, '/team/departments?/gate', on)).ok()).toBe(true);
	return { department, ...(await makeDocument(owner, department.id)) };
}

/** Writes a draft over what is in the editor and sends it, as a person does. */
async function submit(page: Page, from: string, to: string, reason: string, button: string) {
	const box = page.getByLabel('Markdown', { exact: true });
	await page.waitForLoadState('networkidle');
	const text = await box.inputValue();
	expect(text).toContain(from);
	await box.fill(text.replace(from, to));
	await page.getByRole('button', { name: 'Review changes' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review your changes');
	await page.waitForLoadState('networkidle');
	await page.getByRole('textbox').fill(reason);
	await page.getByRole('button', { name: button }).click();
}

const waiting = (page: Page) => page.getByRole('list', { name: 'Waiting changes' });
const answers = (page: Page) => page.getByRole('list', { name: 'Answers' });
const history = (page: Page) =>
	page.getByRole('list', { name: 'Changes, newest first' }).locator(':scope > li');
const noSideways = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('ADR-0018 a change waits for agreement', () => {
	test('the owner switches it on, a change is agreed to in Pending, and only then is it official', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const department = await makeDepartment(page, [WRITER, LEAD, APPROVER]);
		await page.goto('/team/departments');
		await page.waitForLoadState('networkidle');
		const gate = gateOf(page, department.name);
		await expect(gate).toHaveAttribute('aria-checked', 'false');
		await expect(card(page, department.name)).toContainText('official as soon as someone submits');
		await gate.click();
		await expect(gate).toHaveAttribute('aria-checked', 'true');
		await expect(card(page, department.name)).toContainText('people who can approve here (3)');
		expect(await noSideways(page)).toBe(0);
		const { title, path } = await makeDocument(page, department.id);

		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info);
		const approver = await windowFor(browser, APPROVER, info);
		try {
			// Sent for approval: it shows in Pending, and the text stays as it was.
			await writer.goto(`${path}/edit`);
			await submit(writer, 'Second step', 'Second step, twice', 'Once was not enough', 'Send for');
			await expect(writer).toHaveURL(new RegExp(`${path}/activity$`));
			await expect(waiting(writer)).toContainText('You want to change 1 step');
			await expect(waiting(writer)).toContainText('Once was not enough');
			await expect(waiting(writer)).toContainText('No response counts as agreeing');
			await expect(waiting(writer).locator('mark')).toHaveText(', twice');
			await expect(writer.getByRole('button', { name: 'Agree', exact: true })).toHaveCount(0);
			await writer.goto(path);
			await expect(writer.getByRole('listitem').filter({ hasText: /^Second step$/ })).toBeVisible();

			// The approver finds it on their Dashboard, objects with a reason, then agrees after all.
			await approver.goto('/dashboard');
			await approver.waitForLoadState('networkidle');
			const row = approver
				.getByRole('region', { name: 'Waiting for you' })
				.getByRole('link', { name: title });
			await expect(row).toContainText('1 change waits for your answer');
			await row.click();
			await expect(approver).toHaveURL(new RegExp(`${path}/activity$`));
			await approver.waitForLoadState('networkidle');
			await expect(approver.getByRole('heading', { name: /^Pending/ })).toContainText(
				'1 waits for your answer'
			);
			await approver.getByText('Object', { exact: true }).click();
			await approver.getByLabel('Why do you object?').fill('Once is plenty');
			await approver.getByRole('button', { name: 'Send objection' }).click();
			await expect(answers(approver)).toContainText('You object');
			await expect(answers(approver)).toContainText('Once is plenty');
			await expect(approver.getByLabel('Why do you object?')).toBeHidden();
			await expect(waiting(approver)).toContainText('1 of 3 people objects so far');
			await approver.getByRole('button', { name: 'Agree after all' }).click();
			await expect(answers(approver)).toContainText('You agree');
			await expect(answers(approver)).not.toContainText('Once is plenty');

			// The last answer closes it at once: official, with who said what beside it in History.
			await lead.goto(`${path}/activity`);
			await lead.waitForLoadState('networkidle');
			await lead.getByRole('button', { name: 'Agree', exact: true }).click();
			await expect(lead.getByText('Nothing is waiting.')).toBeVisible();
			await expect(history(lead).first()).toContainText('changed 1 step');
			await expect(history(lead).first()).toContainText('You agreed');
			await lead.goto(path);
			await expect(
				lead.getByRole('listitem').filter({ hasText: /^Second step, twice$/ })
			).toBeVisible();
			await lead.goto('/dashboard');
			await expect(lead.getByRole('link', { name: title })).toHaveCount(1);
		} finally {
			for (const p of [writer, lead, approver]) await p.context().close();
		}
	});

	test('more than half objecting sends it back, and its author picks it up and tries again', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { title, path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		// Without script everything below works the same.
		const lead = await windowFor(browser, LEAD, info, false);
		const approver = await windowFor(browser, APPROVER, info, false);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'First step', 'Skip this', 'It takes too long', 'Send for');
			await expect(waiting(writer)).toBeVisible();
			for (const [p, why] of [
				[lead, 'We need it'],
				[approver, 'The law asks for it']
			] as const) {
				await p.goto(`${path}/activity`);
				await p.getByText('Object', { exact: true }).click();
				await p.getByLabel('Why do you object?').fill(why);
				await p.getByRole('button', { name: 'Send objection' }).click();
			}
			await expect(approver.getByText('Nothing is waiting.')).toBeVisible();
			await expect(history(approver).first()).toContainText(
				'asked for a change that was sent back'
			);
			await approver.goto(path);
			await expect(
				approver.getByRole('listitem').filter({ hasText: /^First step$/ })
			).toBeVisible();

			await writer.goto('/dashboard');
			await writer.waitForLoadState('networkidle');
			await writer
				.getByRole('region', { name: 'Waiting for you' })
				.getByRole('link', { name: title })
				.click();
			await expect(writer).toHaveURL(new RegExp(`${path}/activity$`));
			const back = writer.getByRole('list', { name: 'Back with you' });
			await expect(back).toContainText('More than half of the people asked objected.');
			await expect(back).toContainText('We need it');
			await expect(back).toContainText('The law asks for it');
			await writer.waitForLoadState('networkidle');
			await back.getByRole('button', { name: 'Edit it again' }).click();
			await expect(writer).toHaveURL(new RegExp(`${path}/edit$`));
			await expect(writer.getByLabel('Markdown', { exact: true })).toHaveValue(/Skip this/);
			// Picked up: it does not come back a second time.
			await writer.goto(`${path}/activity`);
			await expect(back).toHaveCount(0);
		} finally {
			for (const p of [writer, lead, approver]) await p.context().close();
		}
	});

	test('a revised change asks everyone again and says why, and its author can take it back', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'First step', 'First step, slowly', 'It went wrong', 'Send for');
			await expect(waiting(writer)).toBeVisible();
			await lead.goto(`${path}/activity`);
			await lead.waitForLoadState('networkidle');
			await lead.getByRole('button', { name: 'Agree', exact: true }).click();
			await expect(answers(lead)).toContainText('You agree');

			await writer.waitForLoadState('networkidle');
			await writer.getByRole('button', { name: 'Revise it' }).click();
			await expect(writer).toHaveURL(new RegExp(`${path}/edit$`));
			await expect(writer.getByRole('status')).toContainText(['everyone is asked again']);
			await submit(writer, 'slowly', 'very slowly', 'Slowly was not slow enough', 'Send for');
			await expect(waiting(writer)).toContainText('so everyone is asked again');
			await expect(waiting(writer)).toContainText('It went wrong');
			await expect(waiting(writer)).toContainText('Slowly was not slow enough');

			// The lead's answer to the old one no longer counts, and cannot be sent on the old page.
			await lead.getByText('Object after all', { exact: true }).click();
			await lead.getByLabel('Why do you object?').fill('Not like this');
			await lead.getByRole('button', { name: 'Send objection' }).click();
			await expect(lead.getByRole('alert')).toContainText('was revised since you looked at it');
			await lead.reload();
			await expect(waiting(lead)).toContainText('very slowly');
			await expect(answers(lead)).toContainText('You have not answered yet');

			await writer.waitForLoadState('networkidle');
			await writer.getByRole('button', { name: 'Take it back' }).click();
			await expect(writer.getByText('Nothing is waiting.')).toBeVisible();
			const back = writer.getByRole('list', { name: 'Back with you' });
			await expect(back).toContainText('You took it back.');
			await back.getByRole('button', { name: 'Let it go' }).click();
			await expect(back).toHaveCount(0);
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});

	test('a change too long for the list is answered where all of it shows', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info);
		try {
			await writer.goto(`${path}/edit`);
			const steps = Array.from({ length: 14 }, (_, i) => `${i + 2}. Extra ${i + 1}\n`).join('');
			const all = `1. First step\n${steps}16. Second step`;
			await submit(writer, '1. First step\n2. Second step', all, 'So much to do', 'Send for');
			await expect(waiting(writer)).toContainText('You want to add 14 steps');
			await expect(waiting(writer)).toContainText('1 other step only gets a new number');

			// The start of it, and no way to answer before seeing the rest.
			await lead.goto(`${path}/activity`);
			await expect(waiting(lead)).toContainText('and 2 more steps');
			await expect(waiting(lead)).not.toContainText('Extra 14');
			await expect(lead.getByRole('button', { name: 'Agree', exact: true })).toHaveCount(0);
			await lead.waitForLoadState('networkidle');
			await lead.getByRole('link', { name: 'Read it and answer' }).click();
			await expect(lead.getByRole('heading', { level: 1 })).toHaveText('One change');
			await expect(waiting(lead)).toContainText('Extra 14');
			await expect(waiting(lead)).not.toContainText('more steps');
			expect(await noSideways(lead)).toBe(0);
			await lead.waitForLoadState('networkidle');
			await lead.getByRole('button', { name: 'Agree', exact: true }).click();
			await expect(answers(lead)).toContainText('You agree');
			const address = new URL(lead.url()).pathname;
			expect(address).toMatch(new RegExp(`^${path}/activity/[0-9a-f-]{36}$`));

			// Taken back, it is whole for its author, and waits for nobody.
			await writer.goto(address);
			await writer.waitForLoadState('networkidle');
			await writer.getByRole('button', { name: 'Take it back' }).click();
			await expect(writer.getByRole('list', { name: 'Back with you' })).toContainText('Extra 14');
			await lead.goto(address);
			await expect(lead.getByText('This change is not waiting any more.')).toBeVisible();
			const viewer = await windowFor(browser, VIEWER, info);
			expect((await viewer.goto(address))!.status()).toBe(404);
			await viewer.context().close();
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});

	test('a second change the same day waits for the next round, until the owner lets each go at once', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'First step', 'Step one', 'Shorter', 'Send for');
			await expect(waiting(writer)).toContainText('Open until');
			await lead.goto(`${path}/edit`);
			await submit(lead, 'Second step', 'Step two', 'Shorter too', 'Send for');
			await expect(waiting(lead).locator(':scope > li').last()).toContainText('Goes out');

			await page.goto(`${path}/activity`);
			await page.waitForLoadState('networkidle');
			await page.getByText('changes go out at most once a day').click();
			await page.getByLabel('Changes go out').selectOption({ label: 'At once' });
			await page.getByLabel('People have this long to answer').selectOption({ label: '24 hours' });
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			await expect(page.getByText('Here each change goes out at once')).toBeVisible();
			await expect(waiting(page)).not.toContainText('Goes out');
			await expect(waiting(page).getByText('Open until')).toHaveCount(2);
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});
});

test.describe('TSK-707A42 only the people asked can answer, and only the owner can switch it', () => {
	test('a stranger finds nothing, and someone who may not approve changes nothing', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path, department } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		const viewer = await windowFor(browser, VIEWER, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'First step', 'First step, done', 'Shorter', 'Send for');
			await expect(waiting(writer)).toBeVisible();
			await page.goto(`${path}/activity`);
			// The owner reads it and is not one of the people asked: no buttons, and no from the server.
			await expect(waiting(page)).toContainText(`${WRITER} wants to change 1 step`);
			await expect(page.getByRole('button', { name: 'Agree', exact: true })).toHaveCount(0);
			const change = await writer.locator('input[name=change]').first().getAttribute('value');
			const form = { change: change!, revision: '1', answer: 'agree' };
			for (const on of [`${path}?/answer`, `${path}/activity?/answer`])
				for (const [who, says] of [
					[page, 'You were not asked about this change.'],
					// Its own author has no say either.
					[writer, 'You were not asked about this change.']
				] as const) {
					const no = await send(who, on, form);
					expect(no.status()).toBe(400);
					expect(await no.text()).toContain(says);
				}
			for (const action of ['revise', 'takeBack', 'letGo', 'answer']) {
				// A reader who is not its author, then someone who cannot read the document at all.
				expect((await send(page, `${path}?/${action}`, form)).status()).toBe(400);
				const none = await send(viewer, `${path}?/${action}`, form);
				expect([400, 404]).toContain(none.status());
				expect(await none.text()).not.toContain('Shorter');
			}
			for (const p of [writer, viewer]) {
				const rounds = { every: '0', within: '24' };
				expect([400, 404]).toContain((await send(p, `${path}?/rounds`, rounds)).status());
				const off = { department: department.id, to: 'off' };
				const gate = await send(p, '/team/departments?/gate', off);
				expect([400, 404]).toContain(gate.status());
			}
			for (const address of [path, `${path}/activity`])
				expect((await viewer.goto(address))!.status()).toBe(404);

			// Nothing of all that did anything.
			await page.reload();
			await expect(waiting(page).getByText('has not answered yet')).toHaveCount(2);
			await page.goto('/team/departments');
			await expect(gateOf(page, department.name)).toHaveAttribute('aria-checked', 'true');
		} finally {
			for (const p of [writer, viewer]) await p.context().close();
		}
	});

	test('where nobody can approve, the switch says so and changes stay official at once', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const department = await makeDepartment(page, [WRITER], 'Editor');
		const on = { department: department.id, to: 'on' };
		expect((await send(page, '/team/departments?/gate', on)).ok()).toBe(true);
		await page.goto('/team/departments');
		await expect(card(page, department.name)).toContainText(
			'nobody here has a role that can approve'
		);
		const { path } = await makeDocument(page, department.id);
		const writer = await windowFor(browser, WRITER, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'First step', 'Step one', 'Shorter', 'Submit changes');
			await expect(writer).toHaveURL(new RegExp(`${path}$`));
			await expect(writer.getByRole('listitem').filter({ hasText: /^Step one$/ })).toBeVisible();
		} finally {
			await writer.context().close();
		}
	});
});

test.describe('TSK-FF980F the review before sending', () => {
	test('a step added above others is the one change shown, and they only get a new number', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		try {
			await writer.goto(`${path}/edit`);
			await writer.waitForLoadState('networkidle');
			await writer
				.getByLabel('Markdown', { exact: true })
				.fill('## Start\n\n1. Before it all\n2. First step\n3. Second step\n');
			await writer.getByRole('button', { name: 'Review changes' }).click();
			const changes = writer.getByRole('list', { name: 'Changes' }).locator(':scope > li');
			await expect(changes).toHaveCount(1);
			await expect(changes).toContainText('Before it all');
			await expect(writer.getByText('2 other steps only get a new number')).toBeVisible();
		} finally {
			await writer.context().close();
		}
	});
});

test.describe('TSK-D695CF the demo checklist', () => {
	test('shows three changes waiting, the one the owner overtook marked, and fits the screen', async ({
		page
	}) => {
		const problems: string[] = [];
		page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
		page.on('pageerror', (e) => problems.push(e.message));
		await signInAs(page, OWNER);
		await page.goto(`${CHECKLIST}/activity`);
		const changes = waiting(page).locator(':scope > li');
		await expect(changes).toHaveCount(3);
		await expect(changes.nth(0)).toContainText('editor@kairan.test wants to change 1 step');
		await expect(changes.nth(0)).toContainText('changed by the owner since');
		await expect(changes.nth(0)).toContainText('it goes back to editor@kairan.test');
		await expect(changes.nth(1)).toContainText('trainer@kairan.test objects');
		await expect(changes.nth(1)).toContainText('Two weeks is too early');
		await expect(changes.nth(2)).toContainText('lead@kairan.test wants to add 1 step');
		await expect(changes.nth(2)).toContainText('Goes out');
		expect(await noSideways(page)).toBe(0);
		await page.waitForLoadState('networkidle');
		expect(problems).toEqual([]);
	});
});
