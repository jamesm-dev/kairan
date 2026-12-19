import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { gateOf, makeDepartment, OWNER, send, signInAs } from './agreeing.ts';

/**
 * TSK-707A42: the approval gate is the team owner's alone, and only for a department of their own
 * team. Another team's owner, holding a department's id, is told "not found" at the route itself.
 */
const PASSWORD = 'correct horse battery';
const NOT_FOUND = 'That could not be found in your team.';

async function signUp(page: Page, email: string) {
	await page.goto('/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue' }).click();
	await expect(page).toHaveURL(/\/dashboard$/);
}

/** The gate form as the page's script sends it: the answer comes back as data, with its status. */
async function gateAnswer(page: Page, info: TestInfo, department: string, to: 'on' | 'off') {
	const origin = new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;
	const response = await page.request.post('/team/departments?/gate', {
		form: { department, to },
		headers: { origin, accept: 'application/json', 'x-sveltekit-action': 'true' },
		maxRedirects: 0
	});
	return { status: response.status(), body: await response.text() };
}

test('TSK-707A42 another team’s owner is refused the gate switch at the route, and the gate stays as it was', async ({
	page,
	browser
}, info) => {
	await signInAs(page, OWNER);
	const department = await makeDepartment(page, []);
	try {
		const stranger = await browser.newContext({ ...info.project.use });
		const outsider = await stranger.newPage();
		try {
			await signUp(
				outsider,
				`gate-${info.project.name}-${Math.random().toString(36).slice(2, 8)}@example.test`
			);

			const real = await gateAnswer(outsider, info, department.id, 'on');
			const missing = await gateAnswer(
				outsider,
				info,
				'00000000-0000-4000-8000-0000000fffff',
				'on'
			);
			// The same answer as for a department that does not exist: nothing tells that this one does.
			expect(real.status).toBe(400);
			expect(missing.status).toBe(real.status);
			expect(real.body).toContain(NOT_FOUND);
			expect(missing.body).toContain(NOT_FOUND);

			// The department's gate is as it was.
			await page.goto('/team/departments');
			await expect(gateOf(page, department.name)).not.toBeChecked();
		} finally {
			await stranger.close();
		}

		// The demo owner's own switch still works, and is put back.
		expect(
			(await send(page, '/team/departments?/gate', { department: department.id, to: 'on' })).ok()
		).toBe(true);
		await page.goto('/team/departments');
		await expect(gateOf(page, department.name)).toBeChecked();
		expect(
			(await send(page, '/team/departments?/gate', { department: department.id, to: 'off' })).ok()
		).toBe(true);
		await page.goto('/team/departments');
		await expect(gateOf(page, department.name)).not.toBeChecked();
	} finally {
		// No demo state left changed: the department made for this test goes, whatever happened.
		await send(page, '/team/departments?/delete', { department: department.id });
	}
});
