import { expect, test } from '@playwright/test';
import {
	gatedDocument,
	makeDepartment,
	makeDocument,
	noSideways,
	OWNER,
	SEVERAL_PEOPLE,
	signInAs,
	VIEWER,
	waiting,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * TSK-4A0F7A, TSK-95FD4C: an editor goes from a line's "Why?" to Reopen, reads its record, gives a
 * reason, and the change shows in Pending. Its own gated document, named "E2E …".
 */
test.describe('TSK-4A0F7A reopening a line', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('a reader who cannot edit gets no link and the same 404 for the real line', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const readers = await makeDepartment(page, [VIEWER], 'Viewer');
		const { path } = await makeDocument(page, readers.id);
		const viewer = await windowFor(browser, VIEWER, info);
		try {
			await viewer.goto(path);
			await viewer.waitForLoadState('networkidle');
			await viewer.getByRole('link', { name: /^Why it says this: Second step/ }).click();
			await expect(viewer).toHaveURL(/\?line=[0-9a-f-]{36}#line-record$/);
			const line = new URL(viewer.url()).search;
			await expect(viewer.getByRole('region', { name: 'Why it says this' })).toBeVisible();
			await viewer.waitForLoadState('networkidle');
			await expect(viewer.getByRole('link', { name: 'Close' })).toBeVisible();
			await expect(viewer.getByRole('link', { name: 'Ask to reopen' })).toHaveCount(0);
			const response = await viewer.goto(`${path}/reopen${line}`);
			expect(response?.status()).toBe(404);
		} finally {
			await viewer.context().close();
		}
	});

	test('from "Why?" to Reopen: the record first, then words and a reason, then Pending', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		try {
			await writer.goto(path);
			await writer.waitForLoadState('networkidle');
			await writer.getByRole('link', { name: /^Why it says this: Second step$/ }).click();
			const record = writer.getByRole('region', { name: 'Why it says this' });
			await expect(record).toBeVisible();
			await record.getByRole('link', { name: 'Ask to reopen' }).click();

			await expect(writer).toHaveURL(/\/reopen\?line=[0-9a-f-]{36}$/);
			await expect(writer.getByRole('heading', { level: 1 })).toHaveText('Ask to reopen a line');
			// The record comes before the form.
			const entries = writer
				.getByRole('list', { name: 'This line, oldest first' })
				.locator(':scope > li');
			await expect(entries.first()).toContainText('wrote it when the document was made');
			const before = await writer.getByRole('heading', { name: 'Why it says this' }).boundingBox();
			const form = await writer.getByLabel('Why should it change?').boundingBox();
			expect(before!.y).toBeLessThan(form!.y);
			expect(await noSideways(writer)).toBeLessThanOrEqual(0);

			await writer.waitForLoadState('networkidle');
			await writer.getByLabel('New words for this line').fill('2. Second step, twice');
			await writer.getByLabel('Why should it change?').fill('Once was not enough');
			await writer.getByRole('button', { name: 'Ask to reopen' }).click();

			await expect(writer).toHaveURL(new RegExp(`${path}/activity$`));
			await expect(waiting(writer)).toContainText('Once was not enough');
			await expect(waiting(writer).locator('mark')).toContainText('twice');

			// A refusal without script: the form's own address keeps the line, so the page shows the
			// record again with the plain message, not a 404.
			const quiet = await windowFor(browser, WRITER, info, false);
			try {
				await quiet.goto(path);
				await quiet.getByRole('link', { name: /^Why it says this: Second step/ }).click();
				await quiet.getByRole('link', { name: 'Ask to reopen' }).click();
				await quiet.getByLabel('New words for this line').fill('2. Second step, once more');
				await quiet.getByLabel('Why should it change?').fill('   ');
				await quiet.getByRole('button', { name: 'Ask to reopen' }).click();
				await expect(quiet.getByRole('alert')).toContainText('Say why');
				await expect(quiet.getByRole('heading', { name: 'Why it says this' })).toBeVisible();
			} finally {
				await quiet.context().close();
			}
		} finally {
			await writer.context().close();
		}
	});
});
