import { expect, test } from '@playwright/test';
import {
	APPROVER,
	found,
	gatedDocument,
	history,
	LEAD,
	OWNER,
	SEVERAL_PEOPLE,
	signInAs,
	submit,
	untilShown,
	waiting,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * Phase 2 exit criterion, played on a laptop with the free practice checker (ADR-0031, ADR-0032): three
 * people and a gated onboarding document whose line "Laptop on day 1" Ana wrote. Ben sends "day 3" with a
 * reason; the checker flags it, marked as practice; Ana sees Ben's reason quoted and accepts; Ben's change
 * carries on and becomes official, and the record shows what was relayed and what Ana replied.
 */
test.describe('the clash checker demo', () => {
	test.describe.configure({ ...SEVERAL_PEOPLE, timeout: 150_000 });

	test("Ben says day 3 against Ana's day 1: the practice checker asks Ana, who accepts", async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const ana = await windowFor(browser, WRITER, info);
		const ben = await windowFor(browser, LEAD, info);
		const approver = await windowFor(browser, APPROVER, info);
		try {
			// The owner lets each change go out at once, so Ben's does not wait for tomorrow's round.
			await page.goto(`${path}/activity`);
			await page.waitForLoadState('networkidle');
			await page.getByRole('button', { name: 'Change how changes go out' }).click();
			await page
				.getByRole('dialog', { name: 'How changes go out' })
				.getByLabel('Changes go out', { exact: true })
				.selectOption({ label: 'At once' });
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			await expect(page.getByText('Here each change goes out at once')).toBeVisible();
			// Ana's line becomes official: the other two agree.
			await ana.goto(`${path}/edit`);
			await submit(
				ana,
				'Second step',
				'Second step\n3. Laptop on day 1',
				'New starters lose a morning without a laptop',
				'Send for'
			);
			for (const p of [ben, approver]) {
				await p.goto(`${path}/activity`);
				await p.waitForLoadState('networkidle');
				await p.getByRole('button', { name: 'Agree', exact: true }).click();
			}
			await expect(approver.getByText('Nothing is waiting.')).toBeVisible();

			// Ben changes it, with a reason.
			await ben.goto(`${path}/edit`);
			await submit(
				ben,
				'Laptop on day 1',
				'Laptop on day 3',
				'The laptops arrive on Wednesday',
				'Send for'
			);
			await expect(waiting(ben)).toBeVisible();

			// The checker flags it as practice, and asks Ana, whose line it is.
			await ana.goto('/dashboard');
			const row = ana
				.getByRole('region', { name: 'Waiting for you' })
				.getByRole('link', { name: /.*/ })
				.filter({ hasText: '1 conflict for you to settle' });
			await untilShown(ana, row.first());
			await ana.goto(`${path}/activity`);
			await ana.waitForLoadState('networkidle');
			await expect(found(ana)).toHaveCount(1);
			await expect(found(ana).getByText('practice', { exact: true }).first()).toBeVisible();
			// Ben's reason is quoted, apart from our words.
			await expect(
				found(ana).locator('blockquote', { hasText: 'The laptops arrive on Wednesday' })
			).toBeVisible();
			await expect(
				found(ana).locator('blockquote', { hasText: 'Laptop on day 3' }).first()
			).toBeVisible();
			await found(ana).getByRole('button', { name: 'Accept theirs' }).click();
			await expect(ana.getByText('Settled.')).toBeVisible();

			// The change carries on: Ana and the approver agree, and it is official.
			await ana.getByRole('button', { name: 'Agree', exact: true }).click();
			await approver.goto(`${path}/activity`);
			await approver.waitForLoadState('networkidle');
			await approver.getByRole('button', { name: 'Agree', exact: true }).click();
			await expect(approver.getByText('Nothing is waiting.')).toBeVisible();
			await approver.goto(path);
			await expect(
				approver.getByRole('listitem').filter({ hasText: /^Laptop on day 3\s*(Why\?)?$/ })
			).toBeVisible();

			// The line's own record shows what was relayed and Ana's reply.
			await ana.goto(path);
			await ana.getByRole('link', { name: /^Why it says this: Laptop on day 3$/ }).click();
			const record = ana.getByRole('list', { name: 'This line, oldest first' });
			await expect(record).toContainText('Kairan practice checker found a clash over it');
			await expect(record).toContainText(
				'Kairan practice checker asked a person to answer a clash over it.'
			);
			await expect(record).toContainText('accepted');

			// The record shows Ana's reply.
			await approver.goto(`${path}/activity`);
			await expect(history(approver).first()).toContainText('changed 1 step');
			await expect(history(approver).filter({ hasText: 'accepted' }).first()).toBeVisible();
		} finally {
			for (const p of [ana, ben, approver]) await p.context().close();
		}
	});
});
