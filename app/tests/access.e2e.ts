import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

/**
 * TSK-D158DB TSK-7D274A TSK-8A66A7 TSK-CC6CFA TSK-3060F3 Who may open a document, and what the owner can
 * change about it. The demo team's people and documents are in src/lib/server/accounts/demo.ts. The three
 * projects share one database: only the laptop project changes anything.
 */
const PASSWORD = 'demo-password';
const PEOPLE = {
	owner: { email: 'demo@kairan.test', password: PASSWORD },
	viewer: { email: 'viewer@kairan.test', password: PASSWORD },
	editor: { email: 'editor@kairan.test', password: PASSWORD },
	approver: { email: 'approver@kairan.test', password: PASSWORD }
};
type Person = keyof typeof PEOPLE;

const doc = (n: number) => `00000000-0000-4000-8000-000000000${n}`;
const HOLIDAY = { id: doc(101), title: 'Holiday requests' };
const PRICE = { id: doc(102), title: 'Price list' };
const OPENING = { id: doc(104), title: 'Office opening hours' };
const DISCOUNT = { id: doc(105), title: 'Discount approvals' };
const BOARD = { id: doc(106), title: 'Board meeting notes' };
const OTHER_TEAM = { id: doc(201), title: 'Other team checklist' };
const EXAMPLE = { id: '00000000-0000-4000-8000-000000000001', title: 'New hire onboarding' };

/**
 * Titles each person sees on the lists. Board meeting notes is left out: one test changes who sees it. The
 * Phase 4 demo's three (Visitor sign-in, Equipment loans, Parking) are in HR, so everyone but the viewer reads them.
 */
const LISTS: Record<Person, string[]> = {
	owner: [
		'Visitor sign-in',
		'Equipment loans',
		'Parking',
		'Day one handover',
		'New starter checklist',
		'Customer promises',
		'Holiday requests',
		'Price list',
		'Expense claims',
		'Office opening hours',
		'Discount approvals'
	],
	viewer: ['Price list', 'Expense claims', 'Office opening hours', 'Discount approvals'],
	editor: [
		'Visitor sign-in',
		'Equipment loans',
		'Parking',
		'Day one handover',
		'New starter checklist',
		'Customer promises',
		'Holiday requests',
		'Expense claims',
		'Office opening hours',
		'Discount approvals'
	],
	approver: [
		'Visitor sign-in',
		'Equipment loans',
		'Parking',
		'Day one handover',
		'New starter checklist',
		'Customer promises',
		'Holiday requests',
		'Price list',
		'Expense claims',
		'Office opening hours',
		'Discount approvals'
	]
};

const originOf = (info: TestInfo) =>
	new URL(info.project.use.baseURL ?? 'http://localhost:4173').origin;

/** Straight to the password step: no email lookup, which is rate-limited. */
async function signInAs(page: Page, who: Person, info = test.info()) {
	const response = await page.request.post('/signin?/password', {
		form: PEOPLE[who],
		headers: { origin: originOf(info) }
	});
	expect(response.ok()).toBe(true);
}

/** A second browser window, for another person at the same time. */
async function windowFor(browser: Browser, who: Person, info: TestInfo): Promise<Page> {
	const context = await browser.newContext({ baseURL: info.project.use.baseURL });
	const page = await context.newPage();
	await signInAs(page, who, info);
	return page;
}

/** The dynamic routes of the app, read from the source: a new one has to be decided on here. */
function dynamicRoutes(): string[] {
	const root = fileURLToPath(new URL('../src/routes', import.meta.url));
	const found: string[] = [];
	const walk = (dir: string) => {
		const entries = readdirSync(dir, { withFileTypes: true });
		if (entries.some((e) => /^\+(page|server)/.test(e.name))) {
			// (groups) are not part of the address.
			const path =
				'/' +
				relative(root, dir)
					.split(sep)
					.filter((part) => part && !/^\(.*\)$/.test(part))
					.join('/');
			if (path.includes('[')) found.push(path);
		}
		for (const e of entries) if (e.isDirectory()) walk(join(dir, e.name));
	};
	walk(root);
	return found.sort();
}

/** Dynamic routes that are not about a document, each with the reason it is not walked. */
const NOT_DOCUMENT_ROUTES: Record<string, string> = {
	'/invite/[token]': 'a one-use invite link, not a document: its own tests (team.e2e.ts) cover it',
	'/join/[token]':
		'a one-use approval link, not a document: access-requests.e2e.ts and access-requests/access-requests.test.ts cover it',
	'/reset/[token]':
		'a one-use access reset link, not a document: reset.e2e.ts and accounts/reset.test.ts cover it',
	'/management/api/[...op]': 'the development dashboard, which is not in the built production app',
	'/s/[token]':
		'a public read-only link to a solo document, never a team’s (ADR-0044 rule 8): public-link.e2e.ts and links/routes.test.ts cover it',
	'/signin/[provider]/callback':
		'where Google or GitHub sends someone back, not a document: sign-in-providers.e2e.ts and sign-in/sign-in.test.ts cover it',
	'/signin/[provider]/claim':
		'asks whether an account no provider vouched for is the person’s (ADR-0049 rule 4), not a document: sign-in-providers.e2e.ts and sign-in/security-review.test.ts cover it',
	'/dev/sign-in/[provider]':
		'the stand-in for Google and GitHub on a computer, missing when published: sign-in-providers.e2e.ts and sign-in/sign-in.test.ts cover it',
	'/dev/sign-in/[provider]/[end]':
		'the stand-in’s token and user answers, missing when published: sign-in/sign-in.test.ts covers it'
};
const DOCUMENT_ROUTES = [
	'/documents/[id]',
	'/documents/[id]/activity',
	'/documents/[id]/activity/[change]',
	'/documents/[id]/edit',
	'/documents/[id]/edit/review',
	'/documents/[id]/fresh',
	'/documents/[id]/link',
	'/documents/[id]/owner',
	'/documents/[id]/reopen'
];
/** A file, not a page: walked on its own below, with the format it needs. */
const DOWNLOAD_ROUTE = '/documents/[id]/download';
const FORMATS = ['md', 'html', 'pdf', 'docx'];

// No such change: the document is what decides here. approval.e2e.ts asks for a change that is there.
const fill = (route: string, id: string) => route.replace('[id]', id).replace('[change]', doc(999));

/**
 * What a route reads besides the document: reopening names a line, and without a well-formed one it is a 404
 * whatever the document is, which would walk nothing. A line that does not exist cannot prove the document check: this
 * only gets the walk as far as the reopen view. The document check on real lines is in rounds/reopen.test.ts.
 */
const queryFor = (route: string) => (route === '/documents/[id]/reopen' ? `?line=${doc(998)}` : '');

/** What a person sees of a refusal: the address, the tab title, the heading and the words. */
async function sees(page: Page, path: string) {
	const response = await page.goto(path);
	return {
		status: response?.status(),
		html: (await response?.text()) ?? '',
		title: await page.title(),
		h1: await page.getByRole('heading', { level: 1 }).allInnerTexts(),
		// The reference number is the one thing that is meant to differ.
		words: (await page.locator('p').allInnerTexts()).map((t) =>
			t.replace(/^Reference: .*/, 'Reference')
		)
	};
}

test('every route with a dynamic part is either a document route or has a reason to be left out', () => {
	const routes = dynamicRoutes();
	expect(routes).toContain('/documents/[id]');
	expect(routes).toContain('/documents/[id]/activity');
	expect(routes).toContain('/documents/[id]/edit');
	expect(routes).toContain('/documents/[id]/edit/review');
	expect(routes).toContain(DOWNLOAD_ROUTE);
	const unknown = routes.filter(
		(r) => !DOCUMENT_ROUTES.includes(r) && r !== DOWNLOAD_ROUTE && !(r in NOT_DOCUMENT_ROUTES)
	);
	expect(unknown, 'a new dynamic route: walk it below, or give a reason').toEqual([]);
});

for (const who of ['viewer', 'owner'] as const) {
	test(`TSK-7D274A ${who} gets the same 404 for a document that is not there, not theirs or not readable`, async ({
		page
	}) => {
		// Every document address, up to five times over, each a whole page: on the iPhone browser that
		// took 17 to 30 s of the usual 30 (2026-12-17). Slow, not stuck.
		test.slow();
		await signInAs(page, who);
		const cases = [
			{ name: 'an unknown id', id: doc(999), secret: null },
			{ name: 'a word', id: 'nope', secret: null },
			{ name: 'the example', id: EXAMPLE.id, secret: EXAMPLE.title },
			{ name: 'the other team', id: OTHER_TEAM.id, secret: OTHER_TEAM.title },
			// Only the viewer cannot read it.
			...(who === 'viewer' ? [{ name: 'unreadable', id: HOLIDAY.id, secret: HOLIDAY.title }] : [])
		];
		for (const route of DOCUMENT_ROUTES) {
			let first: Awaited<ReturnType<typeof sees>> | undefined;
			let firstData: { status: number } | undefined;
			for (const { name, id, secret } of cases) {
				const path = fill(route, id);
				const now = await sees(page, `${path}${queryFor(route)}`);
				expect(now.status, name).toBe(404);
				expect(now.h1, name).toEqual(["We can't find that page"]);
				if (secret) expect(now.html, name).not.toContain(secret);
				first ??= now;
				expect({ ...now, html: '' }, name).toEqual({ ...first, html: '' });

				const data = await page.request.get(`${path}/__data.json${queryFor(route)}`);
				const dataText = await data.text();
				if (secret) expect(dataText, `${name} data`).not.toContain(secret);
				firstData ??= { status: data.status() };
				expect(data.status(), `${name} data`).toBe(firstData.status);
			}
		}
	});
}

for (const who of ['viewer', 'owner'] as const) {
	test(`TSK-7D274A TSK-2CC8CC ${who} downloads only what they can read, and gets the same 404 for the rest`, async ({
		page
	}) => {
		await signInAs(page, who);
		const cases = [
			{ name: 'an unknown id', id: doc(999), secret: null },
			{ name: 'a word', id: 'nope', secret: null },
			{ name: 'the example', id: EXAMPLE.id, secret: EXAMPLE.title },
			{ name: 'the other team', id: OTHER_TEAM.id, secret: OTHER_TEAM.title },
			...(who === 'viewer' ? [{ name: 'unreadable', id: HOLIDAY.id, secret: HOLIDAY.title }] : [])
		];
		const readable = who === 'viewer' ? PRICE : HOLIDAY;
		for (const format of FORMATS) {
			let first: { status: number; message: string } | undefined;
			for (const { name, id, secret } of cases) {
				const response = await page.request.get(`${fill(DOWNLOAD_ROUTE, id)}?format=${format}`);
				const body = await response.text();
				const now = {
					status: response.status(),
					message: String((JSON.parse(body) as { message: string }).message)
				};
				expect(now.status, `${name} as ${format}`).toBe(404);
				if (secret) expect(body, `${name} as ${format}`).not.toContain(secret);
				first ??= now;
				expect(now, `${name} as ${format}`).toEqual(first);
			}
			// A format that is not one of the four is the same refusal, even for a readable document.
			const odd = await page.request.get(`${fill(DOWNLOAD_ROUTE, readable.id)}?format=txt`);
			expect(odd.status()).toBe(404);
			expect(String((JSON.parse(await odd.text()) as { message: string }).message)).toBe(
				first!.message
			);

			const ok = await page.request.get(
				`${fill(DOWNLOAD_ROUTE, readable.id)}?format=${format}&look=plain`
			);
			expect(ok.status(), format).toBe(200);
			const headers = ok.headers();
			expect(headers['content-disposition'], format).toMatch(
				new RegExp(`^attachment; filename="${readable.title}\\.${format}"`)
			);
			expect(headers['x-content-type-options'], format).toBe('nosniff');
			expect(headers['cache-control'], format).toBe('private, no-store');
			if (format === 'html') expect(headers['content-type']).toContain('text/html');
			if (format === 'md') expect(await ok.text()).toContain(`title: "${readable.title}"`);
		}
	});
}

test('TSK-7D274A signed out, every download address leads to the same sign-in', async ({
	request
}) => {
	for (const id of [doc(999), PRICE.id, HOLIDAY.id]) {
		const path = `${fill(DOWNLOAD_ROUTE, id)}?format=md`;
		const response = await request.get(path, { maxRedirects: 0 });
		expect(response.status(), id).toBe(303);
		const to = new URL(response.headers().location!, new URL(path, 'http://app.test'));
		expect(to.pathname + to.search, id).toBe(`/signin?to=${encodeURIComponent(path)}`);
	}
});

test('TSK-7D274A signed out, every document address leads to the same sign-in', async ({
	request
}) => {
	for (const id of [doc(999), 'nope', EXAMPLE.id, OTHER_TEAM.id, HOLIDAY.id, PRICE.id]) {
		const path = fill('/documents/[id]', id);
		const response = await request.get(path, { maxRedirects: 0 });
		expect(response.status(), id).toBe(303);
		// The address may be written relative to the page's own: resolve it the way a browser does.
		const to = new URL(response.headers().location!, new URL(path, 'http://app.test'));
		expect(to.pathname + to.search, id).toBe(`/signin?to=${encodeURIComponent(path)}`);
		const data = await request.get(`${path}/__data.json`, { maxRedirects: 0 });
		expect(await data.text(), id).not.toContain(HOLIDAY.title);
		expect(await data.text(), id).not.toContain(PRICE.title);
	}
});

test('TSK-7D274A only the team owner can change who sees a document, and the others see nothing change', async ({
	page
}) => {
	await signInAs(page, 'viewer');
	const origin = originOf(test.info());
	// A form post in the way the page's own forms send it, answered as data instead of a page.
	const post = async (who: Page, path: string, action: string, form: Record<string, string>) =>
		(
			await who.request.post(`${path}?/${action}`, {
				form,
				headers: { origin, 'x-sveltekit-action': 'true', accept: 'application/json' }
			})
		).text();
	const someone = doc(300);
	const attempts: [string, Record<string, string>][] = [
		['place', { department: doc(300) }],
		['share', { account: someone, role: someone }],
		['unshare', { account: someone }]
	];
	for (const target of [PRICE, HOLIDAY]) {
		for (const [action, form] of attempts) {
			expect(
				await post(page, `/documents/${target.id}`, action, form),
				`${target.title} ${action}`
			).toContain('Only the team owner can do that.');
		}
	}
	// Nothing changed: the viewer still reads the Price list, still not the Holiday requests.
	await page.goto(`/documents/${PRICE.id}`);
	await expect(page.getByLabel('Who can see this: Sales', { exact: true })).toBeVisible();
	expect((await page.request.get(`/documents/${HOLIDAY.id}`)).status()).toBe(404);

	const owner = await signInOwner(page);
	for (const target of [OTHER_TEAM, EXAMPLE]) {
		for (const [action, form] of attempts) {
			expect(
				await post(owner, `/documents/${target.id}`, action, form),
				`${target.title} ${action}`
			).toContain('could not be found');
		}
	}
	await owner.context().close();
});

test('TSK-5C9359 the editor actions answer a viewer the same for a readable and an unreadable document', async ({
	page
}) => {
	await signInAs(page, 'viewer');
	const origin = originOf(test.info());
	const post = async (path: string, action: string, form: Record<string, string>) =>
		(
			await page.request.post(`${path}?/${action}`, {
				form,
				headers: { origin, 'x-sveltekit-action': 'true', accept: 'application/json' }
			})
		).text();
	// Price list: the viewer reads it but cannot edit it. Holiday requests: they cannot even read it.
	const attempts: [string, string, Record<string, string>][] = [
		['edit', 'save', { text: 'x', baseVersion: '1' }],
		['edit', 'rebase', { text: 'x', baseVersion: '1' }],
		['edit', 'review', { text: 'x', baseVersion: '1' }],
		['edit', 'discard', {}],
		['edit/review', 'submit', { reason: 'x', baseVersion: '1', savedAt: new Date(0).toISOString() }]
	];
	for (const [where, action, form] of attempts) {
		const answers = [];
		// Each answer names the address it was sent to; past that, the two must be the same.
		for (const target of [PRICE, HOLIDAY])
			answers.push(
				(await post(`/documents/${target.id}/${where}`, action, form)).replaceAll(target.id, '<id>')
			);
		expect(answers[0], `${where} ${action}`).toContain('That could not be found in your team.');
		expect(answers[1], `${where} ${action}`).toBe(answers[0]);
	}
	// Nothing was made: the viewer still reads the Price list.
	expect((await page.request.get(`/documents/${PRICE.id}`)).status()).toBe(200);
});

/** The owner in a window of their own. */
async function signInOwner(page: Page): Promise<Page> {
	const browser = page.context().browser()!;
	return windowFor(browser, 'owner', test.info());
}

for (const who of Object.keys(LISTS) as Person[]) {
	test(`TSK-7D274A ${who} sees exactly their documents on the lists`, async ({ page }) => {
		await signInAs(page, who);
		for (const path of ['/documents', '/dashboard']) {
			await page.goto(path);
			// Links may be written relative to the page, so read the id at the end of the address.
			const links = await page
				.getByRole('main')
				.locator('a')
				.evaluateAll((all) =>
					all.map((a) => ({
						href: a.getAttribute('href') ?? '',
						text: (a as HTMLElement).innerText,
						// The Dashboard's chart links the busiest documents again, each title in its first span.
						chart: a.closest('[aria-labelledby="busiest-heading"]') !== null,
						title: a.querySelector('span')?.textContent?.trim() ?? ''
					}))
				);
			const toDocuments = links.filter((link) => /documents\/[0-9a-f-]{36}$/.test(link.href));
			// Documents the editor tests make are called "E2E …".
			const named = (title: string) => title !== BOARD.title && !title.startsWith('E2E ');
			const titles = toDocuments
				.filter((link) => !link.chart)
				.map((link) => link.text.split('\n')[0]!.trim())
				.filter(named);
			expect(titles.sort(), `${who} on ${path}`).toEqual([...LISTS[who]].sort());
			// The chart names only documents the lists give this person, never another's.
			for (const { title } of toDocuments.filter((link) => link.chart && named(link.title)))
				expect(LISTS[who], `${who}'s chart on ${path}`).toContain(title);
		}
	});
}

test.describe('TSK-8A66A7 who can see a document, on the document', () => {
	test('a viewer sees the department it is in', async ({ page }) => {
		await signInAs(page, 'viewer');
		await page.goto(`/documents/${PRICE.id}`);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(PRICE.title);
		await expect(page.getByLabel('Who can see this: Sales', { exact: true })).toBeVisible();
	});

	test('a person it was shared with sees the share, and is in the list through it', async ({
		page
	}) => {
		await signInAs(page, 'editor');
		await page.goto(`/documents/${DISCOUNT.id}`);
		const summary = page.getByLabel(/^Who can see this: Sales,? and 1 person$/);
		await expect(summary).toBeVisible();
		await summary.click();
		const list = page.getByRole('list', { name: 'People who can see this' });
		const you = list.getByRole('listitem').filter({ hasText: '(you)' });
		await expect(you).toHaveCount(1);
		await expect(you).toContainText('Shared: Viewer');
		await expect(you).toContainText(/read/i);
		// The owner's forms are not there for anyone else.
		await expect(page.getByRole('form', { name: 'Share' })).toHaveCount(0);
	});

	test('the owner sees a document open to the whole team, and everyone who reads it', async ({
		page
	}) => {
		await signInAs(page, 'owner');
		await page.goto(`/documents/${OPENING.id}`);
		const summary = page.getByLabel('Who can see this: Whole team', { exact: true });
		await expect(summary).toBeVisible();
		await summary.click();
		// By name, not by number: other tests invite people into the same team meanwhile.
		const people = page
			.getByRole('list', { name: 'People who can see this' })
			.getByRole('listitem');
		for (const name of ['demo', 'viewer', 'editor', 'approver', 'writer', 'trainer', 'lead'])
			await expect(people.filter({ hasText: `${name}@kairan.test` })).toHaveCount(1);
		await expect(people.filter({ hasText: 'other@kairan.test' })).toHaveCount(0);
		// Someone outside the team would be listed with no address.
		await expect(people.filter({ hasNotText: '@' })).toHaveCount(0);
	});
});

test.describe('TSK-CC6CFA TSK-3060F3 the owner places and shares a document', () => {
	test('a share, withdrawing it, opening to the whole team and narrowing back, each seen by the person it concerns', async ({
		browser
	}, info) => {
		test.skip(info.project.name !== 'laptop', 'It changes the shared database: one project only');

		const owner = await windowFor(browser, 'owner', info);
		const viewer = await windowFor(browser, 'viewer', info);
		const opens = async () => (await viewer.request.get(`/documents/${BOARD.id}`)).status();
		// The dashed "+" in the bar: its name says who can see the document, and it opens the drawer.
		const summaryOf = () => owner.getByRole('button', { name: /^Who can see this:/ });
		const drawerOpen = () => owner.getByRole('heading', { name: 'Who can see this' });
		const openReach = async () => {
			await owner.goto(`/documents/${BOARD.id}`);
			await summaryOf().click();
			await expect(drawerOpen()).toBeVisible();
		};
		// The share sheet opens from the bar's Share button, once the drawer is out of the way.
		const openShare = async () => {
			if (await drawerOpen().isVisible()) await owner.keyboard.press('Escape');
			await owner.getByRole('button', { name: 'Share', exact: true }).click();
			await expect(owner.getByRole('heading', { name: /^Share / })).toBeVisible();
		};
		const saved = async (name: string) => {
			await owner.getByRole('button', { name, exact: true }).click();
		};

		// The owner sees people by their email.
		const label = PEOPLE.viewer.email;

		const leadership = () => owner.getByRole('checkbox', { name: /Leadership/ });
		const place = async (leadershipOn: boolean, expectWords: RegExp) => {
			await leadership().setChecked(leadershipOn);
			await saved('Save departments');
			// Opening to the whole team and narrowing to departments are refused until the owner agrees.
			const agree = owner.getByRole('checkbox', { name: 'I understand' });
			await expect(agree).toBeVisible();
			await agree.check();
			await saved('Save departments');
			await expect(summaryOf()).toHaveAttribute('aria-label', expectWords);
		};
		const withdrawAll = async () => {
			const withdraw = owner.getByRole('button', { name: /^Withdraw share with / });
			while ((await withdraw.count()) > 0) {
				const before = await withdraw.count();
				await withdraw.first().click();
				await expect(withdraw).toHaveCount(before - 1);
			}
		};

		try {
			await openReach();
			await expect(summaryOf()).toHaveAttribute('aria-label', /^Who can see this: Leadership/);
			expect(await opens()).toBe(404);

			// Shared with the viewer: it opens for them.
			await openShare();
			const form = owner.getByRole('form', { name: 'Share' });
			await form.getByLabel('Person').selectOption({ label });
			await form.getByLabel('Role').selectOption({ label: 'Viewer' });
			await saved('Give access');
			await expect(
				owner.getByRole('button', { name: `Withdraw share with ${label}` })
			).toBeVisible();
			expect(await opens()).toBe(200);

			// Withdrawn: it is gone again.
			await saved(`Withdraw share with ${label}`);
			await expect(owner.getByRole('button', { name: /^Withdraw share with / })).toHaveCount(0);
			expect(await opens()).toBe(404);
			// Escape closes the sheet; the "+" opens the drawer again.
			await owner.keyboard.press('Escape');
			await summaryOf().click();
			await expect(drawerOpen()).toBeVisible();

			// Open to the whole team, through the warning.
			await place(false, /Who can see this: Whole team/);
			expect(await opens()).toBe(200);

			// And narrowed back to Leadership, through the warning.
			await place(true, /Who can see this: Leadership/);
			expect(await opens()).toBe(404);
		} finally {
			// The start state: in Leadership alone, shared with nobody.
			await openReach();
			const reach = summaryOf();
			if ((await reach.getAttribute('aria-label'))?.includes('Whole team')) {
				await leadership().setChecked(true);
				await saved('Save departments');
				await owner.getByRole('checkbox', { name: 'I understand' }).check();
				await saved('Save departments');
				await expect(reach).toHaveAttribute('aria-label', /Leadership/);
			}
			await openShare();
			await withdrawAll();
			await owner.context().close();
			await viewer.context().close();
		}
	});
});
