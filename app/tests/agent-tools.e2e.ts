import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect, test, type Page } from '@playwright/test';
import { makeDepartment, makeDocument, send } from './agreeing.ts';
import { startTeam } from './start-team.ts';

/**
 * TSK-6445E2, Phase 3 exit criteria 1 and 3: Claude Code connects with a key, reads an SOP, drafts, sends a
 * change in and answers when its person says so; and a key that is switched off stops working on the next
 * request. The SDK's own HTTP client plays Claude Code, against the real server. Keys are made on the Account
 * page, as a person makes them; History is read in the browser.
 *
 * Ana and Ben have a team of their own, made here, with unique addresses, so no other test's notices or
 * signals can disturb it.
 */
const PASSWORD = 'correct horse battery';

async function signUp(page: Page, email: string, to: string) {
	await page.goto(`/signin?to=${encodeURIComponent(to)}`);
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Retype password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Create account' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
	await page.getByRole('link', { name: 'Continue', exact: true }).click();
}

/** A key through the Account page, as a person makes one: shown once. */
async function makeKey(page: Page, name: string) {
	await page.goto('/account');
	const section = page.getByRole('region', { name: 'Keys for your AI assistant' });
	await section.getByLabel('Name of the new key').fill(name);
	await section.getByRole('button', { name: 'Make a key' }).click();
	await expect(section.getByText('shown only once')).toBeVisible();
	const token = (await section.locator('code').first().textContent())?.trim() ?? '';
	expect(token).toMatch(/^kairan_[\w-]{43}$/);
	return token;
}

/** The Activity panel with History in it: on a phone it is a sheet that a round button brings. */
async function history(page: Page, path: string) {
	await page.goto(path);
	const panel = page.getByRole('complementary', { name: 'Activity' });
	if (!(await panel.isVisible()))
		await page.getByRole('button', { name: /^Activity(, \d+ changes? waits? for|$)/ }).click();
	await expect(panel).toBeVisible();
	return panel.locator('#history');
}

type Said = { ok: boolean; problem?: string; [key: string]: unknown };

/** An assistant as the SDK's client: it signs in with the key in a header, like `claude mcp add --header`. */
async function assistant(base: string, key: string) {
	const client = new Client({ name: 'claude-code', version: '1' }, { capabilities: {} });
	await client.connect(
		new StreamableHTTPClientTransport(new URL('/mcp', base), {
			requestInit: { headers: { authorization: `Bearer ${key}` } }
		})
	);
	const use = async (name: string, args: Record<string, unknown> = {}): Promise<Said> => {
		const out = await client.callTool({ name, arguments: args });
		const first = (out.content as { type: string; text: string }[])[0]!;
		return JSON.parse(first.text) as Said;
	};
	return { client, use };
}

test('TSK-6445E2 an assistant reads, drafts, sends in and answers through its key, History says so, and a switched-off key stops', async ({
	browser
}, info) => {
	test.setTimeout(180_000);
	const tag = `${info.project.name}-${Math.random().toString(36).slice(2, 8)}`;
	const ana = `tools-ana-${tag}@example.test`;
	const ben = `tools-ben-${tag}@example.test`;
	const base = String(info.project.use.baseURL);
	const owner = await browser.newContext({ ...info.project.use });
	const joiner = await browser.newContext({ ...info.project.use });
	const first = await owner.newPage();
	const second = await joiner.newPage();
	const clients: Client[] = [];
	try {
		await startTeam(first, { email: ana, password: PASSWORD });
		await first.getByLabel('Role they get').selectOption({ label: 'Editor' });
		await first.getByRole('button', { name: 'Create invite link' }).click();
		const link = await first.getByLabel('Your invite link').inputValue();
		const path = new URL(link).pathname;
		await signUp(second, ben, path);
		await expect(second).toHaveURL(new RegExp(`${path}$`));
		await second.getByRole('button', { name: /^Join / }).click();
		await expect(second).toHaveURL(/\/dashboard$/);

		// Two documents, each in a department of Ana and Ben. In one nothing waits: what Ben sends in is
		// official at once. In the other the gate is on: it asks Ana first.
		const open = await makeDepartment(first, [ana, ben]);
		const direct = await makeDocument(first, open.id);
		const gated = await makeDepartment(first, [ana, ben]);
		expect(
			(await send(first, '/team/departments?/gate', { department: gated.id, to: 'on' })).ok()
		).toBe(true);
		const asking = await makeDocument(first, gated.id);
		const idOf = (made: { path: string }) => made.path.split('/').pop()!;

		const anaKey = await makeKey(first, 'Ana key');
		const benKey = await makeKey(second, 'Ben key');

		// Ben's assistant finds a document, reads it, saves a draft and sends it in with his reason.
		const bens = await assistant(base, benKey);
		clients.push(bens.client);
		const listed = await bens.use('list_documents');
		expect(listed.ok).toBe(true);
		const titles = listed.documents as { documentId: string; title: string }[];
		expect(titles.find((d) => d.documentId === idOf(direct))?.title).toBe(direct.title);
		expect(titles.find((d) => d.documentId === idOf(asking))?.title).toBe(asking.title);
		const sendIn = async (made: { path: string }, reason: string) => {
			const documentId = idOf(made);
			const read = await bens.use('read_document', { documentId });
			expect(read.ok).toBe(true);
			const text = (read.lines as { text: string }[]).map((l) => l.text).join('');
			expect(text).toContain('Second step');
			const draft = await bens.use('save_draft', {
				documentId,
				text: text.replace('Second step', 'Second step, twice'),
				baseVersion: read.version
			});
			expect(draft.ok, draft.problem).toBe(true);
			const sent = await bens.use('submit_update', { documentId, reason, savedAt: draft.savedAt });
			expect(sent.ok, sent.problem).toBe(true);
			return sent;
		};
		expect(
			(await sendIn(direct, 'Counting twice would have caught Friday.')).waitingForAgreement
		).toBe(false);
		const BEN_WHY = 'Counting twice would have caught Friday’s mistake.';
		expect((await sendIn(asking, BEN_WHY)).waitingForAgreement).toBe(true);

		// Ana's assistant sees what waits for her and answers only because she said so, in her words.
		const anas = await assistant(base, anaKey);
		clients.push(anas.client);
		const pending = await anas.use('get_pending');
		const waiting = (
			pending.documents as {
				documentId: string;
				toAnswer: { change: string; revision: number; reason: string }[];
			}[]
		).find((d) => d.documentId === idOf(asking))!;
		const change = waiting.toAnswer.find((c) => c.reason === BEN_WHY)!;
		expect(change).toBeTruthy();
		const WORDS = 'Yes, go ahead and agree to this one for me, it looks right.';
		const answered = await anas.use('respond', {
			documentId: idOf(asking),
			action: 'agree',
			change: change.change,
			revision: change.revision,
			evidence: WORDS
		});
		expect(answered.ok, answered.problem).toBe(true);

		// History in the browser. The entry Ben's assistant made names its key, to him and to Ana.
		await expect(await history(first, direct.path)).toContainText("via assistant 'Ben key'");
		await expect(await history(second, direct.path)).toContainText("via assistant 'Ben key'");
		// The answer names Ana's key in the answers list (which once silently lost its edit); the words she gave it are shown to her and never to Ben.
		const hers = await history(first, asking.path);
		await expect(hers).toContainText("via assistant 'Ana key'");
		await expect(
			hers.getByRole('list', { name: 'Answers' }).getByText("via assistant 'Ana key'")
		).toBeVisible();
		await expect(hers).toContainText(`What you told it: “${WORDS}”`);
		const his = await history(second, asking.path);
		// Ben's own change, approved by Ana's answer, still says it came through his assistant.
		await expect(his).toContainText("via assistant 'Ben key'");
		await expect(his).toContainText("via assistant 'Ana key'");
		await expect(
			his.getByRole('list', { name: 'Answers' }).getByText("via assistant 'Ana key'")
		).toBeVisible();
		await expect(second.locator('body')).not.toContainText(WORDS);
		await expect(second.locator('body')).not.toContainText('What you told it');

		// Switch Ben's key off on the Account page: his next call is refused, and Ana's still works.
		await second.goto('/account');
		await second
			.getByRole('region', { name: 'Keys for your AI assistant' })
			.getByRole('button', { name: 'Switch off the key Ben key' })
			.click();
		await expect(second.getByText('The key is switched off.')).toBeVisible();
		await expect(bens.use('list_documents')).rejects.toMatchObject({ code: 401 });
		expect((await anas.use('list_documents')).ok).toBe(true);
	} finally {
		for (const client of clients) await client.close().catch(() => undefined);
		await owner.close();
		await joiner.close();
	}
});
