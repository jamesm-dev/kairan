import { expect, test } from '@playwright/test';
import { OWNER, signInAs } from './agreeing.ts';

/**
 * TSK-1E2A52 TSK-B58243 TSK-0CCC77 the roadmap's Phase 5 demo (accounts/demo.ts, "Try Phase 5" in
 * app/README.md). Read-only: the demo team has practice checks in both months and a limit above this month's
 * estimate; one member has an open access reset link; the full copy page is there. Nothing is changed, so it is
 * safe beside every other test on the same database (lowering and raising the limit is tests/costs.e2e.ts, on a
 * team of its own).
 */
const VIEWER = 'viewer@kairan.test';

test.describe('TSK-1E2A52 TSK-B58243 TSK-0CCC77 the Phase 5 demo', () => {
	test('Costs shows both months with checks, and the limit is above this month\u2019s estimate', async ({
		page
	}) => {
		await signInAs(page, OWNER);
		await page.goto('/team/costs');
		await page.waitForLoadState('networkidle');
		for (const name of ['This month', 'Last month']) {
			const table = page.getByRole('region', { name: `${name}, by payer and model` });
			await expect(table).toBeVisible();
			await expect(table).toContainText('practice, no money spent');
			const checks = await table.locator('tfoot td').first().innerText();
			expect(Number(checks)).toBeGreaterThan(0);
		}
		const estimate = await page
			.getByRole('region', { name: 'This month, by payer and model' })
			.locator('tfoot td')
			.last()
			.innerText();
		const spent = Number(estimate.replace(/[^0-9.]/g, ''));
		const limit = Number(await page.getByLabel('Limit in dollars').inputValue());
		expect(limit).toBeGreaterThan(spent);
		await expect(
			page.getByRole('status').filter({ hasText: 'monthly limit for checks is reached' })
		).toHaveCount(0);
	});

	test('the Team page shows the viewer\u2019s open reset link with Withdraw, and the full copy page is there', async ({
		page
	}) => {
		await signInAs(page, OWNER);
		await page.goto('/team');
		await expect(page.getByText(/Access reset link open until/).first()).toBeVisible();
		await expect(
			page.getByRole('button', { name: `Withdraw the reset link for ${VIEWER}` })
		).toBeVisible();
		await page.goto('/team/backup');
		await expect(page.getByRole('heading', { name: 'A full copy of your team' })).toBeVisible();
	});
});
