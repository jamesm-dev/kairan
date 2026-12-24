import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import {
	APPROVER,
	found,
	gatedDocument,
	history,
	LEAD,
	OWNER,
	postWithoutScript,
	SEVERAL_PEOPLE,
	TWO_DOORS,
	signInAs,
	submit,
	untilShown,
	waiting,
	windowFor,
	WRITER
} from './agreeing.ts';

/**
 * The clash checker on Pending and Conflicts (ADR-0008, ADR-0031, ADR-0032; epics "Clash Check On Submit",
 * "Settling A Clash", "Wording And Combined Versions"). With nothing set, a laptop and these tests run the free
 * practice checker, so what it finds is marked practice.
 */
const checked = 'Checked by the practice checker';

/** A document where the writer and the lead say different numbers for one thing, on different steps. */
async function clashing(owner: Page, browser: Browser, info: TestInfo, script = true) {
	await signInAs(owner, OWNER);
	const made = await gatedDocument(owner, TWO_DOORS);
	const writer = await windowFor(browser, WRITER, info);
	const lead = await windowFor(browser, LEAD, info);
	await writer.goto(`${made.path}/edit`);
	await submit(writer, 'closes', 'closes within 24 hours', 'It must be quick', 'Send for');
	await expect(waiting(writer)).toBeVisible();
	await lead.goto(`${made.path}/edit`);
	await submit(
		lead,
		'back door when the shop closes',
		'back door when the shop closes within 48 hours',
		'Two days is fairer',
		'Send for'
	);
	await expect(waiting(lead)).toBeVisible();
	for (const p of [lead, writer]) {
		await p.goto(`${made.path}/activity`);
		await untilShown(p, found(p).first());
	}
	if (script) return { ...made, writer, lead };
	for (const p of [writer, lead]) await p.context().close();
	return {
		...made,
		writer: await windowFor(browser, WRITER, info, false),
		lead: await windowFor(browser, LEAD, info, false)
	};
}

test.describe('the clash checker, as people see it', () => {
	test.describe.configure(SEVERAL_PEOPLE);

	test('TSK-813902 a change shows its label, that it was checked by the practice checker, and what is suggested', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'Second step', 'Second step, twice', 'Once was not enough', 'Send for');
			await expect(waiting(writer)).toBeVisible();
			await untilShown(writer, waiting(writer).getByText(checked));
			const list = writer.getByRole('list', { name: 'What the checker found' });
			await expect(list).toContainText('Addition');
			await expect(waiting(writer).getByText('practice', { exact: true }).first()).toBeVisible();
			await expect(waiting(writer)).toContainText('Kairan practice checker');
		} finally {
			await writer.context().close();
		}
	});

	test('TSK-DD3D4E the author takes, edits or ignores a wording suggestion', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'Second step', 'second  step', 'Tidier please', 'Send for');
			const offer = writer.locator('[data-offer]');
			await expect(waiting(writer)).toBeVisible();
			await untilShown(writer, offer.first());
			await expect(waiting(writer)).toContainText('Wording');
			await expect(offer.first()).toContainText('The checker suggests this wording');
			await expect(offer.first()).toContainText('Second step');
			await writer.waitForLoadState('networkidle');

			// Ignore it: it is not offered again.
			await offer.first().getByRole('button', { name: 'Ignore it' }).click();
			await expect(offer).toHaveCount(0);
			await writer.reload();
			await expect(offer).toHaveCount(0);
		} finally {
			await writer.context().close();
		}
	});

	test('TSK-DD3D4E taking a wording suggestion revises the change; editing it opens a draft', async ({
		page,
		browser
	}, info) => {
		await signInAs(page, OWNER);
		const { path } = await gatedDocument(page);
		const writer = await windowFor(browser, WRITER, info);
		try {
			await writer.goto(`${path}/edit`);
			await submit(writer, 'Second step', 'second  step', 'Tidier please', 'Send for');
			const offer = writer.locator('[data-offer]');
			await expect(waiting(writer)).toBeVisible();
			await untilShown(writer, offer.first());
			await writer.waitForLoadState('networkidle');
			await offer.first().getByRole('button', { name: 'Take it' }).click();
			await expect(waiting(writer)).toContainText('so everyone is asked again');

			// A second change, to edit its suggestion first.
			await writer.goto(`${path}/activity`);
			await writer.getByRole('button', { name: 'Take it back' }).click();
			await writer.goto(`${path}/edit`);
			await submit(writer, 'Second step', 'second  step', 'Once more', 'Send for');
			await expect(waiting(writer)).toBeVisible();
			await untilShown(writer, offer.first());
			await writer.waitForLoadState('networkidle');
			await offer.first().getByRole('button', { name: 'Edit it first' }).click();
			await expect(writer).toHaveURL(new RegExp(`${path}/edit$`));
			await expect(writer.getByLabel('Markdown', { exact: true })).toHaveValue(/Second step/);
		} finally {
			await writer.context().close();
		}
	});

	test('TSK-8CC4BB TSK-C70989 a clash the checker found shows quotes and both versions to all; keep and accept', async ({
		page,
		browser
	}, info) => {
		const { path, writer, lead } = await clashing(page, browser, info);
		try {
			await expect(waiting(writer)).toContainText(checked);
			await expect(found(writer)).toHaveCount(1);
			await expect(found(writer)).toContainText('Two changes may clash');
			await expect(found(writer).getByText('practice', { exact: true }).first()).toBeVisible();
			// Ben's words and reason are quoted, and the checker speaks apart.
			await expect(found(writer)).toContainText(
				'Lock the back door when the shop closes within 48 hours'
			);
			await expect(found(writer)).toContainText('Two days is fairer');
			await expect(found(writer)).toContainText('Kairan practice checker says');
			await expect(
				found(writer).locator('blockquote', { hasText: '48 hours' }).first()
			).toBeVisible();
			await expect(found(writer).locator('[data-version]')).toHaveCount(2);

			// Everyone who reads it sees the lines not settled.
			await writer.goto(path);
			await expect(writer.getByRole('list', { name: 'Lines not settled yet' })).toContainText(
				'Lock the front door when the shop closes within 24 hours'
			);
			await expect(writer.getByRole('list', { name: 'Lines not settled yet' })).toContainText(
				'Lock the back door when the shop closes within 48 hours'
			);
			// The tag is also in place, at the step in the document's text.
			await expect(writer.getByRole('link', { name: 'Not settled yet' }).first()).toBeVisible();

			// Someone on neither side sees the same lines, with both versions.
			const reader = await windowFor(browser, APPROVER, info);
			try {
				await reader.goto(path);
				const lines = reader.getByRole('list', { name: 'Lines not settled yet' });
				await expect(reader.getByRole('heading', { name: 'Lines not settled yet' })).toBeVisible();
				await expect(lines).toContainText(
					'Lock the front door when the shop closes within 24 hours'
				);
				await expect(lines).toContainText(
					'Lock the back door when the shop closes within 48 hours'
				);
			} finally {
				await reader.context().close();
			}

			await writer.goto(`${path}/activity`);
			await writer.waitForLoadState('networkidle');
			await found(writer).getByRole('button', { name: 'Keep mine' }).click();
			await expect(found(writer)).toContainText('you keep your own words');
			await lead.goto(`${path}/activity`);
			await lead.waitForLoadState('networkidle');
			await found(lead).getByRole('button', { name: 'Accept theirs' }).click();
			await expect(lead.getByText('Settled.')).toBeVisible();
			await expect(found(lead)).toHaveCount(0);
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});

	test('TSK-A7386C "not a clash" needs a reason, which everyone then sees', async ({
		page,
		browser
	}, info) => {
		const { path, writer, lead } = await clashing(page, browser, info);
		try {
			await writer.goto(`${path}/activity`);
			await writer.waitForLoadState('networkidle');
			await found(writer).getByText('This is not a clash', { exact: true }).click();
			await found(writer).getByLabel('Why is it not a clash?').fill('   ');
			await found(writer).getByRole('button', { name: 'It is not a clash' }).click();
			await expect(writer.getByRole('alert').first()).toContainText('Say why');
			await found(writer).getByLabel('Why is it not a clash?').fill('Two different doors');
			await found(writer).getByRole('button', { name: 'It is not a clash' }).click();
			await expect(found(writer)).toHaveCount(0);
			await lead.goto(`${path}/activity`);
			await expect(history(lead).first()).toContainText(
				'said a clash the practice checker found was not one'
			);
			await expect(history(lead).first()).toContainText('Two different doors');
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});

	test('TSK-E37F0A writing another version goes into the change, which is asked about again', async ({
		page,
		browser
	}, info) => {
		const { path, writer, lead } = await clashing(page, browser, info);
		try {
			await writer.goto(`${path}/activity`);
			await writer.waitForLoadState('networkidle');
			await found(writer).getByText('Write a combined version', { exact: true }).click();
			await found(writer)
				.getByLabel('What should the step say?')
				.fill('Lock the front door when the shop closes within 36 hours');
			await found(writer).getByRole('button', { name: 'Send it' }).click();
			await expect(waiting(writer)).toContainText('so everyone is asked again');
			// The change is a new one: the checker reads it again, and finds a clash with the lead's.
			await untilShown(writer, found(writer).first());
			await expect(found(writer)).toContainText(
				'Lock the front door when the shop closes within 36 hours'
			);
			void lead;
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});

	test('the same clash can be answered without script', async ({ page, browser }, info) => {
		const { path, writer, lead } = await clashing(page, browser, info, false);
		try {
			await lead.goto(`${path}/activity`);
			await postWithoutScript(lead, found(lead).getByRole('button', { name: 'Keep mine' }));
			await expect(found(lead)).toContainText('you keep your own words');
			await writer.goto(`${path}/activity`);
			await postWithoutScript(writer, found(writer).getByRole('button', { name: 'Accept theirs' }));
			await expect(writer.getByText('Settled.')).toBeVisible();
		} finally {
			for (const p of [writer, lead]) await p.context().close();
		}
	});
});
