import { expect, test, type Page } from '@playwright/test';
import {
	makeDepartment,
	makeDocument,
	OWNER,
	SEVERAL_PEOPLE,
	signInAs,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * Archiving a document and bringing it back (TSK-20EB87). The test makes its own document, and a role
 * that holds doc:delete for the writer in a department of its own: the demo documents are never archived.
 */
const origin = (info: { project: { use: { baseURL?: string } } }) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

test.describe('TSK-20EB87 archive and restore', () => {
	test('someone with doc:delete archives a document from its page and restores it from Archived', async ({
		browser,
		page
	}, info) => {
		test.setTimeout(SEVERAL_PEOPLE.timeout);
		await signInAs(page, OWNER);
		// A role that may read and archive, for the writer, in a department of its own.
		const role = `E2E archivist ${info.project.name} ${Date.now()}`;
		const made = await page.request.post('/team/roles?/create', {
			data: new URLSearchParams([
				['name', role],
				['permissions', 'doc:read'],
				['permissions', 'doc:delete']
			]).toString(),
			headers: {
				origin: origin(info),
				accept: 'text/html',
				'content-type': 'application/x-www-form-urlencoded'
			},
			maxRedirects: 0
		});
		expect(made.ok(), await made.text()).toBe(true);
		const department = await makeDepartment(page, [WRITER], role);
		const doc = await makeDocument(page, department.id);
		// The document's own entry in a list, by its address: the notices bar above a list can name it too.
		const listed = (p: Page) => p.locator(`main a[href="${doc.path}"]`);

		// The owner holds no doc:delete here: no control, and the server refuses it.
		await page.goto(doc.path);
		await expect(page.getByRole('heading', { level: 1, name: doc.title })).toBeVisible();
		await expect(page.getByText('Archive this document')).toHaveCount(0);
		const refused = await page.request.post(`${doc.path}?/archive`, {
			form: { reason: 'No right' },
			headers: { origin: origin(info), accept: 'text/html' },
			maxRedirects: 0
		});
		expect(refused.status()).toBe(400);
		await page.goto('/documents');
		await expect(listed(page)).toBeVisible();

		// The writer archives it, with a reason.
		const writer = await windowFor(browser, WRITER, info);
		await writer.goto(doc.path);
		await writer.waitForLoadState('networkidle');
		await writer.getByText('Archive this document').click();
		await writer.getByLabel('Why? (optional)').fill('Not needed any more');
		await writer.getByRole('button', { name: 'Archive', exact: true }).click();
		await expect(writer.getByRole('heading', { name: 'Archived', exact: true })).toBeVisible();
		await expect(writer.getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
		// On a phone the activity panel is closed: its words are in the page all the same.
		await expect(writer.getByText('Archived it').first()).toBeAttached();

		// It is in no list, and the owner (who may not restore) sees it read-only, marked Archived.
		await page.goto('/documents');
		await expect(listed(page)).toHaveCount(0);
		await page.goto(doc.path);
		await expect(page.getByRole('heading', { name: 'Archived', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Restore', exact: true })).toHaveCount(0);
		await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
		expect((await page.goto('/documents/archived'))?.status()).toBe(404);

		// The writer finds it under Archived and brings it back.
		await writer.goto('/documents');
		await expect(listed(writer)).toHaveCount(0);
		await writer.getByRole('link', { name: 'Archived', exact: true }).click();
		await expect(writer.getByRole('heading', { level: 1, name: 'Archived' })).toBeVisible();
		await writer.waitForLoadState('networkidle');
		await writer.getByRole('button', { name: `Restore ${doc.title}` }).click();
		await expect(listed(writer)).toHaveCount(0);
		await writer.goto('/documents');
		await expect(listed(writer)).toBeVisible();
		await writer.goto(doc.path);
		await expect(writer.getByText('Archive this document')).toBeVisible();
		await expect(writer.getByText('Brought it back').first()).toBeAttached();
	});
});
