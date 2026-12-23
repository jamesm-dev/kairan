import { expect, test } from '@playwright/test';
import { noSideways, OWNER, signInAs } from './agreeing.ts';

/**
 * The Dashboard at a glance: three numbers, the team's last two weeks on its documents as bars, with the
 * documents worked on under a pointer and in words for a screen reader, and notices one row a document. Read only: nothing here opens a notice, so the shared demo people are
 * left as they were.
 */
test('TSK-2DAEF9 the Dashboard shows three numbers, the team’s last two weeks, and one row a document', async ({
	page,
	isMobile
}) => {
	const problems: string[] = [];
	page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
	page.on('pageerror', (e) => problems.push(e.message));
	await signInAs(page, OWNER);
	await page.goto('/dashboard');

	const glance = page.getByRole('list', { name: 'At a glance' });
	await expect(glance.getByRole('link')).toHaveCount(3);
	await expect(glance.getByRole('link').nth(0)).toContainText(/\d+\s*waits? for you/);
	await expect(glance.getByRole('link').nth(1)).toContainText(/\d+\s*new notices?/);
	await expect(glance.getByRole('link').nth(2)).toContainText(/\d+\s*documents?/);
	await expect(glance.getByRole('link').nth(2)).toHaveAttribute('href', '/documents');

	const weeks = page.getByRole('region', { name: 'Your team’s last two weeks' });
	await expect(weeks).toBeVisible();
	// The bars are for the eye; a screen reader is told each day, with the documents worked on.
	const each = weeks.getByRole('list', { name: 'Each day, the oldest first' });
	await expect(each.getByRole('listitem')).toHaveCount(14);
	const said = (await each.getByRole('listitem').allTextContents()).map((l) => l.trim());
	for (const line of said)
		expect(line).toMatch(/^\w{3} \d{1,2} \w{3}: (No updates|\d+ updates?, on .+)\.$/);
	const total = said.reduce((n, l) => n + Number(/: (\d+)/.exec(l)?.[1] ?? 0), 0);
	await expect(weeks.locator('figcaption')).toContainText(
		`${total} ${total === 1 ? 'update' : 'updates'} on your team’s documents`
	);
	await expect(weeks.getByText('Show as a table')).toHaveCount(0);

	// The seeded team has been at work: its busiest documents are links, and a bar names its documents.
	expect(total).toBeGreaterThan(0);
	const busiest = weeks.getByRole('list', { name: 'Most worked on' });
	await expect(busiest.getByRole('link').first()).toHaveAttribute(
		'href',
		/^\/documents\/[0-9a-f-]{36}$/
	);
	if (!isMobile) {
		const day = said.findIndex((l) => !l.includes('No updates'));
		// The bars are hidden from a screen reader, so they are found by their markup, not by their role.
		const bar = weeks
			.locator('div[aria-hidden="true"] > ol')
			.first()
			.locator(':scope > li')
			.nth(day);
		const tip = bar.locator(':scope > span').last();
		await expect(tip).toHaveCSS('opacity', '0');
		await bar.hover();
		await expect(tip).toHaveCSS('opacity', '1');
		await expect(tip).toContainText(said[day]!.slice(0, said[day]!.indexOf(':')));
		await expect(tip).toContainText(/\d+ updates?/);
	}

	// Each document is one row, however many notices it has.
	const updates = page.getByRole('list', { name: 'Updates', exact: true });
	if ((await updates.count()) > 0) {
		const titles = await updates.getByRole('listitem').allTextContents();
		expect(new Set(titles).size).toBe(titles.length);
	}

	expect(await noSideways(page)).toBeLessThanOrEqual(0);
	expect(problems).toEqual([]);
});
