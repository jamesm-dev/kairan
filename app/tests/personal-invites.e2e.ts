import { expect, test } from '@playwright/test';
import { OWNER, send, signInAs, WRITER } from './agreeing.ts';

/**
 * TSK-9AA506 (ADR-0016): a personal invite, made with a new document for someone outside the team,
 * is listed on the Team page with its email and the document, and withdrawn like any invite.
 */
test('TSK-9AA506 the Team page lists a personal invite with its email and document, and withdraws it', async ({
	page
}, info) => {
	await signInAs(page, OWNER);
	const tag = `${info.project.name}-${Math.random().toString(36).slice(2, 8)}`;
	const title = `E2E personal invite ${tag}`;
	const email = `outside-${tag}@example.test`;

	await page.goto('/team');
	const viewer = await page
		.locator('#invite-role option', { hasText: /^Viewer$/ })
		.getAttribute('value');
	expect(viewer).toBeTruthy();

	const made = await send(page, '/documents/new?/create', {
		title,
		text: '## Start\n\n1. First step\n',
		'invite-email': email,
		'invite-role': viewer!
	});
	const answer = await made.text();
	expect(made.ok(), answer).toBe(true);
	const doc = /\/documents\/([0-9a-f-]{36})/.exec(answer);
	expect(doc, 'the answer names the new document').not.toBeNull();
	// The link exists only in this answer: Kairan keeps only its hash.
	const link = /\/invite\/([\w-]+)/.exec(answer);
	expect(link, 'the answer holds the invite link').not.toBeNull();
	const path = `/invite/${link![1]}`;

	try {
		await page.goto(`/documents/${doc![1]}`);
		await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
		await page.goto('/team');
		await page.waitForLoadState('networkidle');
		const row = page.getByRole('listitem').filter({ hasText: email });
		await expect(row).toHaveCount(1);
		await expect(row).toContainText(`with “${title}”`);

		// The link is open before; any signed-in person sees its state.
		const guest = await page
			.context()
			.browser()!
			.newContext({ ...info.project.use });
		try {
			const visitor = await guest.newPage();
			await signInAs(visitor, WRITER);
			await visitor.goto(path);
			await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Team invite');
			await expect(visitor.getByText(/was withdrawn/)).toHaveCount(0);

			await row.getByRole('button', { name: 'Withdraw' }).click();
			await expect(page.getByRole('listitem').filter({ hasText: email })).toHaveCount(0);

			await visitor.goto(path);
			await expect(visitor.getByText(/was withdrawn/)).toBeVisible();
		} finally {
			await guest.close();
		}
	} finally {
		// The demo team's lists stay as they were: the document is archived, and a link still open goes.
		await send(page, `/documents/${doc![1]}?/archive`, { reason: 'E2E clean-up' });
		await page.goto('/team');
		const invite = page
			.getByRole('listitem')
			.filter({ hasText: email })
			.locator('input[name=invite]');
		if ((await invite.count()) > 0)
			await send(page, '/team?/withdraw', { invite: await invite.inputValue() });
	}
});
