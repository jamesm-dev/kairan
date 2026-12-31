import { expect, test, type Page } from '@playwright/test';

/**
 * Starts a team the only way a person can (ADR-0044): they ask for access, a site admin (the demo owner, by the
 * seed) approves, and the approval's link signs them up and starts the team. A plain sign-up gets no team.
 *
 * `page` ends signed in as the new owner, on the team's page, past the recovery codes. The asking and the
 * approving happen in contexts of their own, so `page` holds no other session.
 */
export async function startTeam(
	page: Page,
	who: { email: string; password: string; teamName?: string; baseURL?: string }
): Promise<{ teamName: string }> {
	const info = test.info();
	// Three pages and two sign-ins before the test's own work: on a phone during a full run that alone can take
	// most of a 30-second test, so each team started gives the test (or hook) 30 seconds more.
	info.setTimeout(info.timeout + 30_000);
	const browser = page.context().browser();
	if (!browser) throw new Error('startTeam needs a page of a browser, not a persistent context.');
	const teamName = who.teamName ?? `Team ${who.email.split('@')[0]}`;
	// A test with a server of its own (three-people.e2e.ts) names it: the request, the approval and the link all go there.
	const baseURL = who.baseURL ?? info.project.use.baseURL ?? 'http://localhost:4173';
	const origin = new URL(baseURL).origin;

	const asker = await browser.newContext({ ...info.project.use, baseURL });
	try {
		const ask = await asker.newPage();
		await ask.goto('/request-access');
		await ask.waitForLoadState('networkidle');
		await ask.getByLabel('Email').fill(who.email);
		await ask.getByLabel('Your role').fill('Team lead');
		await ask.getByLabel('Company or team name').fill(teamName);
		await ask.getByRole('button', { name: 'Ask for access' }).click();
		// Under a whole push's load on Android the form was still sending 5 s after the press (its fields greyed
		// out, 2026-12-25), so its answer gets 15 s.
		await expect(ask.getByRole('heading', { name: 'Thank you' })).toBeVisible({ timeout: 15_000 });
	} finally {
		await asker.close();
	}

	let link: string;
	const admin = await browser.newContext({ ...info.project.use, baseURL });
	try {
		const approve = await admin.newPage();
		const signedIn = await approve.request.post('/signin?/password', {
			form: { email: 'demo@kairan.test', password: 'demo-password' },
			headers: { origin }
		});
		expect(signedIn.ok()).toBe(true);
		await approve.goto('/admin/requests');
		await approve.waitForLoadState('networkidle');
		await approve
			.getByRole('listitem')
			.filter({ hasText: who.email })
			.getByRole('button', { name: /^Approve/ })
			.click();
		link = await approve.getByLabel('Link to copy').inputValue();
	} finally {
		await admin.close();
	}

	await page.goto(new URL(link).pathname);
	await page.waitForLoadState('networkidle');
	await page.getByLabel('Password', { exact: true }).fill(who.password);
	await page.getByLabel('Retype password').fill(who.password);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { name: 'Your recovery codes' })).toBeVisible();
	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: `Start ${teamName}` }).click();
	await expect(page).toHaveURL(/\/team$/);
	// The address changes before the team page has finished loading: a visit started now can be cut off by it.
	await page.waitForLoadState('networkidle');
	return { teamName };
}
