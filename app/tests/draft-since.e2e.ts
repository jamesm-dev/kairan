import { expect, test, type Page } from '@playwright/test';
import {
	makeDepartment,
	makeDocument,
	send,
	OWNER,
	LEAD,
	SEVERAL_PEOPLE,
	signInAs,
	submit,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * TSK-D7EB30, TSK-CAC64D: a draft that started on older text lists what became official since, keeps the newer
 * words where it did not change them, and asks which words to keep where both changed a step. Its own
 * documents, named "E2E …".
 */
const TEXT = '## Start\n\n1. First step\n2. Second step\n3. Third step\n';

/** Types over the editor's box and keeps it as a draft, as a person does. */
async function keepDraft(page: Page, text: string) {
	const box = page.getByLabel('Markdown', { exact: true });
	await page.waitForLoadState('networkidle');
	await expect(async () => {
		await box.fill(text);
		await expect(box).toHaveValue(text, { timeout: 1_000 });
	}).toPass();
	await page.getByRole('button', { name: 'Save draft' }).first().click();
	await expect(page.getByText(/Draft saved/).filter({ visible: true })).toBeVisible({
		timeout: 15_000
	});
}

test.describe('TSK-D7EB30 a draft that knows the ground moved', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('lists what became official, and uses the draft on the new version without losing the newer words', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const department = await makeDepartment(page, [WRITER, LEAD]);
		const { path } = await makeDocument(page, department.id, TEXT);
		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info);
		try {
			await writer.goto(`${path}/edit`);
			await keepDraft(writer, TEXT.replace('First step', 'First step, early'));
			await lead.goto(`${path}/edit`);
			await submit(lead, 'Second step', 'Second step, twice', 'Twice is safer', 'Submit changes');

			await writer.goto(`${path}/edit`);
			await writer.waitForLoadState('networkidle');
			const since = writer.getByRole('region', { name: 'What changed since you started' });
			await expect(since).toContainText('Twice is safer');
			await expect(since).toContainText('2. Second step');
			await expect(since).toContainText('2. Second step, twice');
			await writer.getByRole('button', { name: 'Use my draft on the new version' }).click();
			const box = writer.getByLabel('Markdown', { exact: true });
			await expect(box).toHaveValue(
				'## Start\n\n1. First step, early\n2. Second step, twice\n3. Third step\n'
			);
			await expect(
				writer.getByRole('region', { name: 'What changed since you started' })
			).toHaveCount(0);
		} finally {
			await writer.context().close();
			await lead.context().close();
		}
	});

	test('a step both changed stands side by side, needs a choice, and the review says what it replaces', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const department = await makeDepartment(page, [WRITER, LEAD]);
		const { path } = await makeDocument(page, department.id, TEXT);
		// Without script: the choices go with a plain form.
		const writer = await windowFor(browser, WRITER, info, false);
		const lead = await windowFor(browser, LEAD, info);
		try {
			await writer.goto(`${path}/edit`);
			await writer
				.getByLabel('Markdown', { exact: true })
				.fill(TEXT.replace('Second step', 'Second step, mine'));
			await writer.getByRole('button', { name: 'Save draft' }).first().click();
			await expect(writer.getByText(/Draft saved/).filter({ visible: true })).toBeVisible();
			await lead.goto(`${path}/edit`);
			await submit(lead, 'Second step', 'Second step, theirs', 'Theirs is right', 'Submit changes');

			await writer.goto(`${path}/edit`);
			const clash = writer.getByRole('region', { name: 'Steps you both changed' });
			await expect(clash).toContainText('2. Second step, mine');
			await expect(clash).toContainText('2. Second step, theirs');
			// No choice: the server refuses in words and nothing is lost.
			await writer.getByRole('button', { name: 'Use my draft on the new version' }).click();
			await expect(writer.getByRole('alert')).toContainText('Choose whose words');
			await expect(clash).toBeVisible();
			await expect(writer.getByLabel('Markdown', { exact: true })).toContainText(
				'Second step, mine'
			);
			// An open clash does not stop the draft from being saved.
			await writer.getByRole('button', { name: 'Save draft' }).first().click();
			await expect(writer.getByText(/Draft saved/).filter({ visible: true })).toBeVisible();
			await expect(writer.getByRole('region', { name: 'Steps you both changed' })).toBeVisible();
			await clash.getByLabel('Keep my words').check();
			await writer.getByRole('button', { name: 'Use my draft on the new version' }).click();
			await expect(writer.getByRole('region', { name: 'Steps you both changed' })).toHaveCount(0);
			await writer.getByRole('button', { name: 'Review changes' }).first().click();
			await expect(writer.getByRole('heading', { level: 1 })).toHaveText('Review your changes');
			await expect(writer.getByText(/^Replaces .+'s change of /)).toBeVisible();
		} finally {
			await writer.context().close();
			await lead.context().close();
		}
	});

	test('a page sent twice, without script, never puts its older words back over the merged draft', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const department = await makeDepartment(page, [WRITER, LEAD]);
		const { path } = await makeDocument(page, department.id, TEXT);
		const writer = await windowFor(browser, WRITER, info, false);
		const lead = await windowFor(browser, LEAD, info);
		try {
			await writer.goto(`${path}/edit`);
			const early = TEXT.replace('First step', 'First step, early');
			await writer.getByLabel('Markdown', { exact: true }).fill(early);
			await writer.getByRole('button', { name: 'Save draft' }).first().click();
			await expect(writer.getByText(/Draft saved/).filter({ visible: true })).toBeVisible();
			await lead.goto(`${path}/edit`);
			await submit(lead, 'Second step', 'Second step, twice', 'Twice is safer', 'Submit changes');

			await writer.goto(`${path}/edit`);
			// What the older page holds: its words and when the draft was saved.
			const old = {
				text: await writer.getByLabel('Markdown', { exact: true }).inputValue(),
				baseVersion: await writer.locator('input[name=baseVersion]').inputValue(),
				savedAt: await writer.locator('input[name=savedAt]').inputValue()
			};
			await writer.getByRole('button', { name: 'Use my draft on the new version' }).click();
			const merged = '## Start\n\n1. First step, early\n2. Second step, twice\n3. Third step\n';
			const box = writer.getByLabel('Markdown', { exact: true });
			await expect(box).toHaveValue(merged);
			// The same page again, as a double click or a resend does, and a save from it.
			for (const action of ['rebase', 'save']) {
				const refused = await send(writer, `${path}/edit?/${action}`, old);
				expect(await refused.text()).toContain('older than your saved draft');
				await writer.goto(`${path}/edit`);
				await expect(box).toHaveValue(merged);
			}
		} finally {
			await writer.context().close();
			await lead.context().close();
		}
	});
});
