import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { answers, history, SEVERAL_PEOPLE, submit, waiting } from './agreeing.ts';
import { startTeam } from './start-team.ts';

/**
 * Phase 1 exit criterion: three people play it from sign-up to an official SOP, one agreeing, one
 * objecting, one silent (ADR-0018, ADR-0019; ADR-0006 rules 3 and 4).
 *
 * The server's answer to "has the deadline passed?" is its own clock, which no browser test can reach.
 * So this test starts one more server of the same build, on a database of its own, whose clock reads
 * a number of hours ahead from a file the test writes. Nothing else changes: the deadline is the real
 * 48 hours, and the change closes the way it does when a person opens the page after it.
 */
const PORT = 4177;
const ORIGIN = `http://localhost:${PORT}`;
const PASSWORD = 'correct horse battery';

/** Loaded before the server: `Date` reads the file's number of hours ahead, on every call. */
const CLOCK = `
import { readFileSync } from 'node:fs';
const Real = Date;
const ahead = () => { try { return Number(readFileSync(process.env.KAIRAN_CLOCK_FILE, 'utf8')) * 3600000 || 0; } catch { return 0; } };
class Shifted extends Real {
  constructor(...args) { if (args.length === 0) super(Real.now() + ahead()); else super(...args); }
  static now() { return Real.now() + ahead(); }
}
globalThis.Date = Shifted;
`;

test.describe('three people, from sign-up to an official SOP', () => {
	test.describe.configure({ ...SEVERAL_PEOPLE, timeout: 150_000 });

	let server: ChildProcess | undefined;
	let folder = '';
	let clockFile = '';

	// eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures argument before `info`
	test.beforeAll(async ({}, info) => {
		test.skip(info.project.name !== 'laptop', 'one server on one port, and sign-ups are limited');
		// A hook has its own limit, 30 seconds unless set here; a busy laptop needs more to start a server.
		test.setTimeout(150_000);
		const began = Date.now();
		folder = mkdtempSync(join(tmpdir(), 'kairan-clock-'));
		clockFile = join(folder, 'hours');
		writeFileSync(clockFile, '0');
		server = spawn(
			process.execPath,
			[
				'--import',
				`data:text/javascript,${encodeURIComponent(CLOCK)}`,
				'node_modules/vite/bin/vite.js',
				'preview',
				'--port',
				String(PORT),
				'--strictPort',
				'--bypass-lock'
			],
			{
				env: {
					...process.env,
					DATABASE_URL: 'memory://',
					MANAGEMENT_STATE: '../.management/contract/fixtures/plan.json',
					MANAGEMENT_DB: ':memory:',
					KAIRAN_CLOCK_FILE: clockFile,
					// After the spread, so a setting in app/.env can never switch on a paid checker here.
					MEDIATOR: 'practice'
				},
				stdio: ['ignore', 'pipe', 'pipe']
			}
		);
		let output = '';
		let exited: number | null | undefined;
		server.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
		server.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
		server.on('exit', (code) => (exited = code));
		// Ready once /health answers. Each try gives up after 5 seconds, so a server that takes the
		// connection and never answers fails here, with what it printed, and not at the test's own limit.
		const until = Date.now() + 120_000;
		for (;;) {
			let last: string;
			try {
				const response = await fetch(`${ORIGIN}/health`, { signal: AbortSignal.timeout(5_000) });
				if (response.ok) {
					console.log(
						`The server on ${PORT} answered after ${Math.round((Date.now() - began) / 1000)} s.`
					);
					break;
				}
				last = `status ${response.status}`;
			} catch (error) {
				last = String(error);
			}
			if (exited !== undefined || Date.now() > until)
				throw new Error(
					`The server on ${PORT} never answered /health (${last}; exit code ${exited}).\n${output}`
				);
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
	});

	test.afterAll(() => {
		server?.kill();
		if (folder) rmSync(folder, { recursive: true, force: true });
	});

	const goAhead = (hours: number) => writeFileSync(clockFile, String(hours));

	const here = (browser: Browser) => browser.newContext({ baseURL: ORIGIN });

	/** Sends a form as the browser would, without the page. */
	const send = (page: Page, to: string, form: Record<string, string>) =>
		page.request.post(to, {
			form,
			headers: { origin: ORIGIN, accept: 'text/html' },
			maxRedirects: 0
		});

	/** A new account through the screen, ending where `to` says. */
	async function signUp(page: Page, email: string, to: string) {
		await page.goto(`/signin?to=${encodeURIComponent(to)}`);
		await page.waitForLoadState('networkidle');
		await page.getByLabel('Email').fill(email);
		await page.getByRole('button', { name: 'Continue', exact: true }).click();
		await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
		await page.getByLabel('Retype password').fill(PASSWORD);
		await page.getByRole('button', { name: 'Create account' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your recovery codes');
		await page.getByRole('link', { name: 'Continue', exact: true }).click();
	}

	test('Ana agrees, Ben objects, Cara never answers: the deadline passes and it is official', async ({
		browser
	}) => {
		const tag = Math.random().toString(36).slice(2, 8);
		const emails = {
			owner: `owner-${tag}@example.test`,
			ana: `ana-${tag}@example.test`,
			ben: `ben-${tag}@example.test`,
			cara: `cara-${tag}@example.test`
		};
		const contexts = await Promise.all([1, 2, 3, 4].map(() => here(browser)));
		const [owner, ana, ben, cara] = await Promise.all(contexts.map((c) => c.newPage()));
		try {
			// The owner asks for access, is approved, and starts a new team (ADR-0044).
			await startTeam(owner!, { email: emails.owner, password: PASSWORD, baseURL: ORIGIN });
			await owner!.waitForLoadState('networkidle');

			// Three invite links, one for each person, who sign up through them and join.
			for (const [page, email] of [
				[ana!, emails.ana],
				[ben!, emails.ben],
				[cara!, emails.cara]
			] as const) {
				await owner!.goto('/team');
				await owner!.waitForLoadState('networkidle');
				await owner!.getByLabel('Role they get').selectOption({ label: 'Editor' });
				await owner!.getByRole('button', { name: 'Create invite link' }).click();
				const link = await owner!.getByLabel('Your invite link').inputValue();
				const path = new URL(link).pathname;
				await signUp(page, email, path);
				await expect(page).toHaveURL(new RegExp(`${path}$`));
				await page.waitForLoadState('networkidle');
				await page.getByRole('button', { name: /^Join / }).click();
				await expect(page).toHaveURL(/\/dashboard$/);
			}

			// A department of the three, with approval on, and a document in it.
			const name = `E2E three ${tag}`;
			await owner!.goto('/team/departments');
			await owner!.waitForLoadState('networkidle');
			const role = await owner!
				.locator('#new-dep-role option', { hasText: /^Approver$/ })
				.getAttribute('value');
			expect((await send(owner!, '/team/departments?/create', { name, role: role! })).ok()).toBe(
				true
			);
			await owner!.goto('/team/departments');
			const card = owner!.getByRole('region', { name, exact: true });
			const heading = await card.getByRole('heading', { level: 2 }).getAttribute('id');
			const department = heading!.replace(/^dep-/, '');
			for (const email of [emails.ana, emails.ben, emails.cara]) {
				const account = await card
					.locator(`#add-${department} option`, { hasText: email })
					.getAttribute('value');
				const added = await send(owner!, '/team/departments?/add', {
					department,
					account: account!
				});
				expect(added.ok()).toBe(true);
			}
			expect((await send(owner!, '/team/departments?/gate', { department, to: 'on' })).ok()).toBe(
				true
			);
			const made = await send(owner!, '/documents/new?/create', {
				title: `Goods in ${tag}`,
				text: '## Start\n\n1. First step\n2. Second step\n',
				department
			});
			const path = new URL(made.headers()['location'] ?? '', made.url()).pathname;
			expect(path, await made.text()).toMatch(/^\/documents\/[0-9a-f-]{36}$/);

			// Ana submits a change to step 2 and so agrees to it. Ben objects, with a reason. Cara says nothing.
			await ana!.goto(`${path}/edit`);
			await submit(
				ana!,
				'Second step',
				'Second step, checked',
				'Nobody checks it today',
				'Send for'
			);
			await expect(waiting(ana!)).toContainText('You want to change 1 step');
			await expect(waiting(ana!)).toContainText('No response counts as agreeing');

			await ben!.goto(`${path}/activity`);
			await ben!.waitForLoadState('networkidle');
			await ben!.getByText('Object', { exact: true }).click();
			await ben!.getByLabel('Why do you object?').fill('Checking takes too long');
			await ben!.getByRole('button', { name: 'Send objection' }).click();
			await expect(answers(ben!)).toContainText('You object');
			await expect(waiting(ben!)).toContainText('1 of 3 people objects so far');

			// Before the deadline it is still waiting: Cara could yet answer, and the text is as it was.
			await cara!.goto(`${path}/activity`);
			await expect(waiting(cara!)).toContainText('Checking takes too long');
			await cara!.goto(path);
			await expect(
				cara!.getByRole('listitem').filter({ hasText: /^Second step\s*(Why\?)?$/ })
			).toBeVisible();

			// The deadline is 48 hours; the page of anyone who opens the document afterwards closes it.
			goAhead(49);
			await cara!.goto(path);
			await expect(
				cara!.getByRole('listitem').filter({ hasText: /^Second step, checked\s*(Why\?)?$/ })
			).toBeVisible();
			await cara!.goto(`${path}/activity`);
			await expect(cara!.getByText('Nothing is waiting.')).toBeVisible();
			await expect(history(cara!).first()).toContainText('changed 1 step');
			// Her silence counted as agreeing, and one objection of three is not more than half.
			await expect(history(cara!).first()).toContainText('Checking takes too long');

			// The owner sees the same, and Ben's step is the changed one too.
			await owner!.goto(path);
			await expect(
				owner!.getByRole('listitem').filter({ hasText: /^Second step, checked\s*(Why\?)?$/ })
			).toBeVisible();
			await ben!.goto(path);
			await expect(
				ben!.getByRole('listitem').filter({ hasText: /^Second step, checked\s*(Why\?)?$/ })
			).toBeVisible();
		} finally {
			for (const c of contexts) await c.close();
		}
	});
});
