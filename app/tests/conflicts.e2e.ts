import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import {
	APPROVER,
	CHECKLIST,
	gatedDocument,
	history,
	LEAD,
	noSideways,
	OWNER,
	postWithoutScript,
	send,
	SEVERAL_PEOPLE,
	signInAs,
	submit,
	VIEWER,
	waiting,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * Two waiting changes to the same step (ADR-0018 rule 5, ADR-0020; epic "Document Activity Panel"). Each
 * test makes its own document; the demo checklist's own clash is only looked at.
 */
const clashes = (page: Page) => page.getByRole('list', { name: 'Clashes' });
const versions = (page: Page) =>
	clashes(page).getByRole('list', { name: 'Versions' }).locator(':scope > li');
const heading = (page: Page) => page.getByRole('heading', { name: /^Conflicts/ });
const back = (page: Page) => page.getByRole('list', { name: 'Back with you' });

/** A document whose second step the writer and the lead both want to say something else. */
async function clashing(owner: Page, browser: Browser, info: TestInfo, script = true) {
	await signInAs(owner, OWNER);
	const made = await gatedDocument(owner);
	const writer = await windowFor(browser, WRITER, info);
	const lead = await windowFor(browser, LEAD, info);
	await writer.goto(`${made.path}/edit`);
	await submit(writer, 'Second step', 'Second step, twice', 'Once was not enough', 'Send for');
	await expect(waiting(writer)).toBeVisible();
	await lead.goto(`${made.path}/edit`);
	await submit(lead, 'Second step', 'Second step, slowly', 'It went too fast', 'Send for');
	await expect(clashes(lead)).toBeVisible();
	if (script) return { ...made, writer, lead };
	for (const page of [writer, lead]) await page.context().close();
	return {
		...made,
		writer: await windowFor(browser, WRITER, info, false),
		lead: await windowFor(browser, LEAD, info, false)
	};
}

test.describe('TSK-496B7B a clash over one step', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('both authors see both versions; one combines them, the other accepts, and it carries on', async ({
		page,
		browser
	}, info) => {
		const { title, path, writer, lead } = await clashing(page, browser, info);
		try {
			await expect(heading(lead)).toHaveText(/^Conflicts\s*1\s*1 waits for you\s*$/);
			await expect(clashes(lead)).toContainText('want different things for the same step');
			await expect(clashes(lead)).toContainText('Neither counts until this is settled');
			await expect(versions(lead)).toHaveCount(2);
			await expect(versions(lead).nth(0)).toContainText('Once was not enough');
			await expect(versions(lead).nth(0).locator('mark')).toHaveText(', twice');
			await expect(versions(lead).nth(1)).toContainText('You want it to say');
			await expect(versions(lead).nth(1).locator('mark')).toHaveText(', slowly');
			await expect(waiting(lead)).toContainText('Neither counts until that is settled');
			expect(await noSideways(lead)).toBe(0);

			// It is on the writer's Dashboard, and leads them to it.
			await writer.goto('/dashboard');
			await writer.waitForLoadState('networkidle');
			const row = writer
				.getByRole('region', { name: 'Waiting for you' })
				.getByRole('link', { name: title })
				.filter({ hasText: '1 conflict for you to settle' });
			await row.click();
			await expect(writer).toHaveURL(new RegExp(`${path}/activity$`));
			await writer.waitForLoadState('networkidle');
			await writer.getByText('Write a combined version', { exact: true }).click();
			const box = writer.getByLabel('What should the step say?');
			await expect(box).toHaveValue('Second step, twice');
			await box.fill('Second step');
			await writer.getByRole('button', { name: 'Send it' }).click();
			await expect(writer.getByRole('alert')).toContainText('what the step says now');
			await box.fill('Second step, twice and slowly');
			await writer.getByRole('button', { name: 'Send it' }).click();
			await expect(versions(writer).nth(1)).toContainText('twice and slowly');
			await expect(box).toBeHidden();
			await expect(waiting(writer)).toContainText('so everyone is asked again');

			// What the lead still has open is the version before it: their answer to that is refused.
			await lead.waitForLoadState('networkidle');
			await lead.getByRole('button', { name: 'Accept this version' }).click();
			await expect(lead.getByRole('alert')).toContainText('Another version came in');
			await lead.reload();
			await lead.waitForLoadState('networkidle');
			await expect(versions(lead).nth(0)).toContainText('twice and slowly');
			await lead.getByRole('button', { name: 'Accept this version' }).click();
			await expect(lead.getByText('No clashes.')).toBeVisible();
			await expect(lead.getByRole('status')).toHaveText('Settled.');
			await expect(history(lead).first()).toContainText('You accepted another version of a step');
			await expect(history(lead).first()).toContainText('was taken');
			// Nothing of theirs is left to wait, and the writer's change is like any other now.
			await expect(waiting(lead).locator(':scope > li')).toHaveCount(1);
			await expect(back(lead)).toHaveCount(0);
			await lead.getByRole('button', { name: 'Agree', exact: true }).click();
			await expect(waiting(lead)).toContainText('You agree');
			const approver = await windowFor(browser, APPROVER, info);
			await approver.goto(`${path}/activity`);
			await approver.waitForLoadState('networkidle');
			await approver.getByRole('button', { name: 'Agree', exact: true }).click();
			await expect(approver.getByText('Nothing is waiting.')).toBeVisible();
			await approver.goto(path);
			await expect(
				approver
					.getByRole('listitem')
					.filter({ hasText: /^Second step, twice and slowly\s*(Why\?)?$/ })
			).toBeVisible();
			await approver.context().close();
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});

	test('both keep theirs, and the owner settles it, all without script', async ({
		page,
		browser
	}, info) => {
		const { path, writer, lead } = await clashing(page, browser, info, false);
		try {
			await writer.goto(`${path}/activity`);
			await postWithoutScript(writer, writer.getByRole('button', { name: 'Keep mine' }));
			await expect(versions(writer).nth(1)).toContainText('you keep yours');
			await expect(writer.getByRole('button', { name: 'Keep mine' })).toHaveCount(0);
			await expect(heading(writer)).toHaveText(/^Conflicts\s*1\s*$/);

			await lead.goto(`${path}/activity`);
			await expect(versions(lead).nth(0)).toContainText('keeps this version');
			await postWithoutScript(lead, lead.getByRole('button', { name: 'Keep mine' }));
			await expect(clashes(lead)).toContainText(
				'Both keep their own, so the team owner settles it'
			);

			await page.goto(path);
			await page.waitForLoadState('networkidle');
			const round = page.getByRole('button', { name: /^Activity, 1 conflict waits/ });
			if (await round.first().isVisible()) await round.first().click();
			const panel = page.getByRole('complementary', { name: 'Activity' });
			await expect(clashes(page)).toContainText('so it is up to you');
			await expect(panel.getByRole('button', { name: 'Keep mine' })).toHaveCount(0);
			await versions(page)
				.filter({ hasText: 'slowly' })
				.getByRole('button', { name: 'Use this version' })
				.click();
			await expect(panel.getByText('No clashes.')).toBeVisible();

			await writer.goto(`${path}/activity`);
			await expect(back(writer)).toContainText('The team owner settled a clash');
			await expect(back(writer)).toContainText('Once was not enough');
			await expect(history(writer).first()).toContainText('settled a clash over a step');
			await lead.goto(`${path}/activity`);
			await expect(waiting(lead)).toContainText('You want to change 1 step');
			await expect(waiting(lead)).not.toContainText('Neither counts');
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});

	test('someone who only reads it has no buttons and no say, and a stranger finds nothing', async ({
		page,
		browser
	}, info) => {
		const { path, writer, lead } = await clashing(page, browser, info);
		const approver = await windowFor(browser, APPROVER, info);
		const viewer = await windowFor(browser, VIEWER, info);
		try {
			await approver.goto(`${path}/activity`);
			await expect(versions(approver)).toHaveCount(2);
			for (const name of ['Accept this version', 'Use this version', 'Keep mine'])
				await expect(approver.getByRole('button', { name })).toHaveCount(0);
			await expect(approver.getByText('Write a combined version')).toHaveCount(0);

			const value = (name: string) =>
				clashes(lead).locator(`input[name=${name}]`).first().getAttribute('value');
			const form = {
				clash: (await value('clash'))!,
				seen: (await value('seen'))!,
				take: (await value('take'))!,
				change: (await value('take'))!,
				words: 'Something else'
			};
			for (const action of ['take', 'keep', 'combine'])
				for (const who of [approver, viewer])
					for (const on of [path, `${path}/activity`]) {
						const no = await send(who, `${on}?/${action}`, form);
						expect([400, 404]).toContain(no.status());
						expect(await no.text()).not.toContain('Settled');
					}
			expect((await viewer.goto(`${path}/activity`))!.status()).toBe(404);
			// Nothing of all that did anything.
			await lead.reload();
			await expect(versions(lead)).toHaveCount(2);
			await expect(heading(lead)).toHaveText(/^Conflicts\s*1\s*1 waits for you\s*$/);
		} finally {
			for (const p of [writer, lead, approver, viewer]) await p.context().close();
		}
	});
});

test('TSK-D695CF the demo checklist has one clash, which the owner can settle, and it fits', async ({
	page
}) => {
	const problems: string[] = [];
	page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
	page.on('pageerror', (e) => problems.push(e.message));
	await signInAs(page, OWNER);
	await page.goto(`${CHECKLIST}/activity`);
	await expect(clashes(page).locator(':scope > li')).toHaveCount(1);
	await expect(clashes(page)).toContainText('writer@kairan.test and trainer@kairan.test want');
	await expect(versions(page).nth(0)).toContainText('two weeks ahead');
	await expect(versions(page).nth(1)).toContainText('one week ahead');
	await expect(page.getByRole('button', { name: 'Use this version' })).toHaveCount(2);
	expect(await noSideways(page)).toBe(0);
	await page.waitForLoadState('networkidle');
	expect(problems).toEqual([]);
});
