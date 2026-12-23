import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import {
	APPROVER,
	gatedDocument,
	history,
	LEAD,
	OWNER,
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
 * The document's owner and its sign-off on the web (ADR-0037; TSK-67A80C, TSK-828FA5, TSK-11AB03). Each test
 * makes its own department and document, named "E2E …": the projects share one database. The team owner sees
 * people by their email, so the people here are named by it.
 */
test.describe('ADR-0037 the owner, sign-off and overrides on the web', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	/** The team owner, with no script, names an owner and switches sign-off on, each with a reason. */
	async function signOffOn(browser: Browser, info: TestInfo, path: string, owner: string) {
		const plain = await windowFor(browser, OWNER, info, false);
		try {
			// Found by its link in Pending, not by typing the address.
			await plain.goto(`${path}/activity`);
			await plain.getByRole('link', { name: 'Owner and sign-off' }).click();
			await expect(plain).toHaveURL(new RegExp(`${path}/owner$`));
			await expect(plain.getByText('This document has no owner.')).toBeVisible();
			await plain.locator('#owner').selectOption({ label: owner });
			await plain.locator('#owner-reason').fill('They know this document best');
			await plain.getByRole('button', { name: 'Save the owner' }).click();
			await expect(plain.getByRole('status')).toHaveText('Saved.');
			await expect(plain.getByText(`Owner: ${owner}`)).toBeVisible();
			await plain.locator('#sign-reason').fill('Nothing goes out without them');
			await plain.getByRole('button', { name: 'Switch sign-off on' }).click();
			await expect(plain.getByRole('status')).toHaveText('Saved.');
			await expect(plain.getByText('Owner sign-off is on')).toBeVisible();
		} finally {
			await plain.context().close();
		}
	}

	/** The writer sends a change, and the lead and the approver agree to it, with no script. */
	async function agreedChange(
		writer: Page,
		agree: Page[],
		path: string,
		from: string,
		to: string,
		reason: string,
		long = false
	) {
		await writer.goto(`${path}/edit`);
		await submit(writer, from, to, reason, 'Send for');
		await expect(waiting(writer)).toBeVisible();
		for (const p of agree) {
			await p.goto(`${path}/activity`);
			// A change cut short in the list is answered on a page of its own, where it is shown whole.
			if (long) await p.getByRole('link', { name: 'Read it and answer' }).click();
			// Taken by the server before the next page opens, which would otherwise cut the answer off.
			const taken = p.waitForResponse((r) => r.request().method() === 'POST');
			await p.getByRole('button', { name: 'Agree', exact: true }).click();
			await taken;
		}
	}

	test('the team owner names an owner and switches sign-off on with a reason, with no script, and everyone reads it', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const plain = await windowFor(browser, OWNER, info, false);
		const lead = await windowFor(browser, LEAD, info);
		try {
			// Refused: sign-off needs an owner. The words come back beside the form, and the reason stays.
			await plain.goto(`${path}/owner`);
			await plain.locator('#sign-reason').fill('Before anyone is named');
			await plain.getByRole('button', { name: 'Switch sign-off on' }).click();
			await expect(plain.getByRole('alert')).toContainText('Name an owner');
			await expect(plain.locator('#sign-reason')).toHaveValue('Before anyone is named');

			await signOffOn(browser, info, path, APPROVER);
			// Every reader sees who owns it and that sign-off is on, and has no forms.
			await lead.goto(`${path}/owner`);
			await expect(lead.getByText(/Owner: .+\./)).toBeVisible();
			await expect(lead.getByText('Owner sign-off is on')).toBeVisible();
			await expect(lead.getByRole('button', { name: 'Save the owner' })).toHaveCount(0);
			await expect(lead.getByText('Only the person who made the document')).toBeVisible();
			// The record has both, with their reasons.
			await lead.goto(`${path}/activity`);
			await expect(history(lead).first()).toContainText('changed the owner sign-off');
			await expect(history(lead).first()).toContainText('Nothing goes out without them');
			await expect(history(lead).nth(1)).toContainText('They know this document best');
		} finally {
			await plain.context().close();
			await lead.context().close();
		}
	});

	test('an agreed change waits for the owner, every reader sees for whom, and the owner approves it', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path, title } = await gatedDocument(page);
		await signOffOn(browser, info, path, APPROVER);
		const writer = await windowFor(browser, WRITER, info);
		// Without script everything below works the same.
		const lead = await windowFor(browser, LEAD, info, false);
		const approver = await windowFor(browser, APPROVER, info, false);
		try {
			await agreedChange(
				writer,
				[lead, approver],
				path,
				'Second step',
				'Second step, twice',
				'Once was not enough'
			);
			// Agreed, not official: it waits for the owner, who is named, since when. No deadline, no "goes out".
			await expect(waiting(approver)).toContainText(/Waits for you since/);
			await writer.goto(`${path}/activity`);
			await expect(waiting(writer)).toContainText(/Waits for .+ since/);
			await expect(waiting(writer)).not.toContainText('Open until');
			await expect(waiting(writer)).not.toContainText('Goes out');
			await expect(waiting(writer).getByRole('button', { name: 'Approve' })).toHaveCount(0);
			await page.goto(`${path}/activity`);
			await expect(waiting(page)).toContainText(`Waits for ${APPROVER} since`);
			await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
			await approver.goto('/dashboard');
			// This document's row: the demo's own signed-off document waits for the same owner.
			await expect(
				approver
					.getByRole('region', { name: 'Waiting for you' })
					.getByRole('listitem')
					.filter({ hasText: title })
			).toContainText('for your yes or no as the owner');

			// The official text is as it was, until the owner says yes.
			await lead.goto(path);
			await expect(
				lead.getByRole('listitem').filter({ hasText: /^Second step, twice/ })
			).toHaveCount(0);
			await approver.goto(`${path}/activity`);
			await approver.getByLabel(/^Why \(needed to turn it down/).fill('Good, thank you');
			await approver.getByRole('button', { name: 'Approve', exact: true }).click();
			await expect(approver.getByText('Nothing is waiting.')).toBeVisible();
			await lead.goto(path);
			await expect(
				lead.getByRole('listitem').filter({ hasText: /^Second step, twice/ })
			).toBeVisible();
			await lead.goto(`${path}/activity`);
			await expect(history(lead).first()).toContainText('approved a change as the owner');
			await expect(history(lead).first()).toContainText('Good, thank you');
		} finally {
			for (const p of [writer, lead, approver]) await p.context().close();
		}
	});

	test('a change the owner turns down needs a reason, which its author reads, and stays unofficial', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		await signOffOn(browser, info, path, APPROVER);
		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info, false);
		const approver = await windowFor(browser, APPROVER, info, false);
		try {
			await agreedChange(
				writer,
				[lead, approver],
				path,
				'First step',
				`First step, again ${'word '.repeat(450)}`,
				'A second try',
				true
			);
			await approver.goto(`${path}/activity`);
			await expect(waiting(approver)).toContainText(/Waits for you since/);
			// Too long for the list: nobody decides on what they were not shown, so there is no form here.
			await expect(approver.getByRole('button', { name: 'Reject', exact: true })).toHaveCount(0);
			await expect(approver.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
			await approver.getByRole('link', { name: 'Read it and decide' }).click();
			// No reason: refused, beside the change.
			await approver.getByRole('button', { name: 'Reject', exact: true }).click();
			await expect(approver.getByRole('alert')).toBeVisible();
			await approver.getByLabel(/^Why \(needed to turn it down/).fill('Not this quarter');
			await approver.getByRole('button', { name: 'Reject', exact: true }).click();
			await expect(approver.getByText('not waiting any more')).toBeVisible();
			await writer.goto(`${path}/activity`);
			await expect(writer.getByRole('list', { name: 'Back with you' })).toContainText(
				'turned it down'
			);
			await expect(history(writer).first()).toContainText('rejected a change as the owner');
			await expect(history(writer).first()).toContainText('Not this quarter');
			await lead.goto(path);
			await expect(
				lead.getByRole('listitem').filter({ hasText: /^First step, again/ })
			).toHaveCount(0);
		} finally {
			for (const p of [writer, lead, approver]) await p.context().close();
		}
	});

	test('the team owner’s own edit of a signed-off document waits for the owner, with no script, and the text stays', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		await signOffOn(browser, info, path, APPROVER);
		const plain = await windowFor(browser, OWNER, info, false);
		try {
			await plain.goto(`${path}?edit`);
			const box = plain.getByLabel('Markdown', { exact: true });
			await box.fill((await box.inputValue()).replace('Second step', 'Second step, edited'));
			await plain.getByRole('button', { name: 'Save', exact: true }).click();
			// Not official: it lands where the wait is said.
			await expect(plain).toHaveURL(new RegExp(`${path}/activity$`));
			await expect(waiting(plain)).toContainText(`Waits for ${APPROVER} since`);
			await plain.goto(path);
			await expect(
				plain.getByRole('listitem').filter({ hasText: /^Second step, edited/ })
			).toHaveCount(0);
			await expect(plain.getByRole('listitem').filter({ hasText: /^Second step/ })).toBeVisible();
		} finally {
			await plain.context().close();
		}
	});

	test('someone allowed to override does it with a reason, and a reader who can only view sees that reason in History', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		// The viewer reads it through a share with the Viewer role.
		await page.goto(path);
		const account = await page
			.locator('#share-person option', { hasText: VIEWER })
			.getAttribute('value');
		const role = await page
			.locator('#share-role option', { hasText: /^Viewer$/ })
			.getAttribute('value');
		expect((await send(page, `${path}?/share`, { account: account!, role: role! })).ok()).toBe(
			true
		);

		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info, false);
		const approver = await windowFor(browser, APPROVER, info, false);
		const viewer = await windowFor(browser, VIEWER, info);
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
				// The answer is in once the server has sent it back: only then may the next person answer, or theirs
				// could arrive first and find nothing settled. A folded box is no proof: with the answer held back
				// 6.5 s, the box folded before it came 9 times in 10. And with every browser's server busy at once
				// (a full run before a push), the box was still open after the usual 5 s on iPhone on 2026-12-24, so
				// the wait is longer, as in submit().
				const answered = p.waitForResponse((r) => r.request().method() === 'POST', {
					timeout: 15_000
				});
				await p.getByRole('button', { name: 'Send objection' }).click();
				// A yes: a refusal would open the box again.
				expect((await answered).status(), 'the objection is taken').toBe(200);
				await expect(p.getByLabel('Why do you object?')).toBeHidden();
			}
			await expect(approver.getByText('Nothing is waiting.')).toBeVisible();

			// The team owner may override: it is said plainly what that does, and a reason is asked for.
			await page.goto(`${path}/activity`);
			await page.waitForLoadState('networkidle');
			const over = page.getByRole('list', { name: 'Changes you can override' });
			await expect(over).toContainText('goes through over the objections');
			await expect(over).toContainText('everyone');
			await expect(over).toContainText('The law asks for it');
			await over.getByLabel('Why do you override the objections?').fill('The shop can wait a day');
			await over.getByRole('button', { name: 'Override the objections' }).click();
			await expect(over).toHaveCount(0);
			await page.goto(path);
			await expect(page.getByRole('listitem').filter({ hasText: /^Skip this/ })).toBeVisible();

			// Someone who can only view reads why, in History.
			await viewer.goto(`${path}/activity`);
			await expect(history(viewer).first()).toContainText('made a change official over objections');
			await expect(history(viewer).first()).toContainText('The shop can wait a day');
			await expect(viewer.getByRole('button', { name: /Override|Approve|Reject/ })).toHaveCount(0);
		} finally {
			for (const p of [writer, lead, approver, viewer]) await p.context().close();
		}
	});
});
