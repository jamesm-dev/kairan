import { expect, test } from '@playwright/test';
import {
	APPROVER,
	gatedDocument,
	history,
	LEAD,
	makeDepartment,
	makeDocument,
	OWNER,
	SEVERAL_PEOPLE,
	signInAs,
	submit,
	waiting,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * ADR-0031, TSK-F61FD0: with the clash checker switched off (`MEDIATOR=off`, this project's own server),
 * Phase 1 works as it did: a change is sent, answered and becomes official, and every change says plainly
 * that it was not checked for clashes.
 */
test.describe('the clash checker is off', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('submit, answer and becoming official work, and each change says it is not checked', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		const lead = await windowFor(browser, LEAD, info);
		const approver = await windowFor(browser, APPROVER, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'Second step', 'Second step, twice', 'Once was not enough', 'Send for');
			await expect(waiting(writer)).toContainText('You want to change 1 step');
			await expect(waiting(writer)).toContainText('The clash checker is off');
			await expect(waiting(writer)).not.toContainText('Checked for clashes');

			await lead.goto(`${path}/activity`);
			await lead.waitForLoadState('networkidle');
			await expect(waiting(lead)).toContainText('The clash checker is off');
			await lead.getByRole('button', { name: 'Agree', exact: true }).click();
			await expect(waiting(lead)).toContainText('You agree');
			await approver.goto(`${path}/activity`);
			await approver.waitForLoadState('networkidle');
			await approver.getByRole('button', { name: 'Agree', exact: true }).click();
			await expect(approver.getByText('Nothing is waiting.')).toBeVisible();
			await approver.goto(path);
			await expect(
				approver.getByRole('listitem').filter({ hasText: /^Second step, twice\s*(Why\?)?$/ })
			).toBeVisible();
		} finally {
			for (const p of [writer, lead, approver]) await p.context().close();
		}
	});

	test('a change made at once says it was not checked, in History', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const department = await makeDepartment(page, [WRITER]);
		const { path } = await makeDocument(page, department.id);
		const writer = await windowFor(browser, WRITER, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(
				writer,
				'Second step',
				'Second step, twice',
				'Once was not enough',
				'Submit changes'
			);
			await writer.goto(`${path}/activity`);
			await expect(history(writer).first()).toContainText('The clash checker is off');
		} finally {
			await writer.context().close();
		}
	});
});
