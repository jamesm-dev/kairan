import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';
import { OWNER, send, signInAs, VIEWER, windowFor } from './agreeing.ts';

/** TSK-0CCC77: the team owner downloads a signed copy of the team’s data (the full copy); nobody else can. */

test('TSK-0CCC77 the owner downloads a full copy: a zip with the record and no secret in it', async ({
	page
}) => {
	await signInAs(page, OWNER);
	await page.goto('/team/backup');
	await expect(page.getByRole('heading', { name: 'Your team’s data' })).toBeVisible();
	await expect(page.getByText('Keep it as carefully as you keep the site itself.')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Team data' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	await page.waitForLoadState('networkidle');

	// One button on the page; the password is asked in a sheet of its own.
	const sheet = page.getByRole('dialog', { name: 'Download your team’s data' });
	await expect(sheet).toBeHidden();
	await page.getByRole('button', { name: 'Download', exact: true }).click();
	await expect(sheet).toBeVisible();

	// A wrong password gives no file, and says so: the page comes back with the sheet open on the answer.
	await sheet.getByLabel('Your password, to confirm').fill('not the password');
	await sheet.getByRole('button', { name: 'Confirm and download' }).click();
	await expect(page).toHaveURL(/\/team\/backup\?refused=password$/);
	await expect(sheet).toBeVisible();
	await expect(sheet.getByRole('alert')).toHaveText('That is not your password.');

	await page.waitForLoadState('networkidle');
	await sheet.getByLabel('Your password, to confirm').fill('demo-password');
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		sheet.getByRole('button', { name: 'Confirm and download' }).click()
	]);
	// The file came, so the page stays: the sheet closes and does not keep the password.
	await expect(sheet).toBeHidden();
	// Hidden, the sheet is out of the page's roles: its field is found by its id.
	await expect(page.locator('#download-team-data-password')).toHaveValue('');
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
	// The sheet opens without script too: the button names it, and the browser does the rest.
	const sheet = page.getByRole('dialog', { name: 'Download your team’s data' });
	const confirm = async (password: string) => {
		await page.getByRole('button', { name: 'Download', exact: true }).click();
		await sheet.getByLabel('Your password, to confirm').fill(password);
		await sheet.getByRole('button', { name: 'Confirm and download' }).click();
	};
	const said = page.getByRole('region', { name: 'Your team’s data' });
	await confirm('wrong');
	await expect(page).toHaveURL(/\/team\/backup\?refused=password$/);
	await expect(said.getByText('That is not your password.')).toBeVisible();
	const [file] = await Promise.all([page.waitForEvent('download'), confirm('demo-password')]);
	expect(file.suggestedFilename()).toMatch(/^kairan-full-copy-[0-9a-f]{8}-\d{4}-\d{2}-\d{2}\.zip$/);
	// A second copy at once is refused, in words, and no file comes.
	// Without script the sheet is still open after the file: the button would close it, so send straight away.
	await sheet.getByLabel('Your password, to confirm').fill('demo-password');
	await sheet.getByRole('button', { name: 'Confirm and download' }).click();
	await expect(page).toHaveURL(/\/team\/backup\?refused=copy_soon$/);
	await expect(said.getByText(/Wait ten minutes/)).toBeVisible();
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
