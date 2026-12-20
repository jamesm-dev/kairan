import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';
import { OWNER, send, signInAs, VIEWER, windowFor } from './agreeing.ts';

/** TSK-0CCC77: the team owner downloads a signed full copy of the team; nobody else can. */

test('TSK-0CCC77 the owner downloads a full copy: a zip with the record and no secret in it', async ({
	page
}) => {
	await signInAs(page, OWNER);
	await page.goto('/team/backup');
	await expect(page.getByRole('heading', { name: 'A full copy of your team' })).toBeVisible();
	await expect(page.getByText('Keep it as carefully as you keep the site itself.')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Full copy' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	await page.waitForLoadState('networkidle');

	// A wrong password gives no file, and says so.
	await page.getByLabel('Your password, to confirm').fill('not the password');
	await page.getByRole('button', { name: 'Download the full copy' }).click();
	await expect(page.getByRole('alert')).toHaveText('That is not your password.');

	await page.getByLabel('Your password, to confirm').fill('demo-password');
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download the full copy' }).click()
	]);
	expect(file.suggestedFilename()).toMatch(/^kairan-full-copy-[0-9a-f]{8}-\d{4}-\d{2}-\d{2}\.zip$/);
	const zip = await JSZip.loadAsync(readFileSync(await file.path()));
	const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as {
		format: number;
		signature: string;
		files: Record<string, { rows: number }>;
	};
	expect(manifest.format).toBe(1);
	expect(manifest.signature).toMatch(/^[0-9a-f]{64}$/);
	expect(manifest.files.document!.rows).toBeGreaterThan(5);
	let all = '';
	for (const f of Object.values(zip.files)) if (!f.dir) all += await f.async('string');
	expect(all).toContain('Holiday requests');
	expect(all).toContain(OWNER);
	expect(all).not.toContain('scrypt$');
});

test('TSK-0CCC77 without script, the same form downloads, and a refusal comes back as words', async ({
	browser
}, info) => {
	// The owner of the demo's second team: its copy is made nowhere else, and a team may make one in ten minutes.
	const page = await windowFor(browser, 'other@kairan.test', info, false);
	await page.goto('/team/backup');
	await page.getByLabel('Your password, to confirm').fill('wrong');
	await page.getByRole('button', { name: 'Download the full copy' }).click();
	await expect(page.getByRole('alert')).toHaveText('That is not your password.');
	await expect(page).toHaveURL(/\/team\/backup\?refused=password$/);
	await page.getByLabel('Your password, to confirm').fill('demo-password');
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download the full copy' }).click()
	]);
	expect(file.suggestedFilename()).toMatch(/^kairan-full-copy-[0-9a-f]{8}-\d{4}-\d{2}-\d{2}\.zip$/);
	// A second copy at once is refused, in words, and no file comes.
	await page.getByLabel('Your password, to confirm').fill('demo-password');
	await page.getByRole('button', { name: 'Download the full copy' }).click();
	await expect(page).toHaveURL(/\/team\/backup\?refused=copy_soon$/);
	await expect(page.getByRole('alert')).toContainText('Wait ten minutes');
});

test('TSK-0CCC77 nobody but the team owner sees the page or gets the file', async ({
	browser
}, info) => {
	const page = await windowFor(browser, VIEWER, info);
	expect((await page.goto('/team/backup'))?.status()).toBe(404);
	const posted = await send(page, '/team/backup/copy', { password: 'demo-password' }, info);
	expect(posted.status()).toBe(404);
	// A link or a prefetch cannot pull a copy: it is a form that asks for the password, never a GET.
	const owner = await windowFor(browser, OWNER, info);
	const got = await owner.request.get('/team/backup/copy');
	expect(got.status()).toBe(405);
});
