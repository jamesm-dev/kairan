import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument, saveDraft } from '#lib/server/editor/index.ts';

// The pages ask for the database by name; here it is the one this test opened.
const current: { db?: Db } = {};
vi.mock('#lib/server/db/index.ts', async (original) => ({
	...(await original<object>()),
	getDb: () => Promise.resolve(current.db!)
}));

/**
 * TSK-FF1499, ADR-0044 rule 5: a solo account (no team) reaches no team page, team setting, assistant key or AI
 * check. This is the table of every server file under (app): each page's load and each form action, run as a solo
 * account. A new route fails "every route is in the table" until someone decides which kind it is.
 */
type Kind =
	/** Refused: a 404, or a refusal in words. What a team's tool says to someone in no team. */
	| 'team'
	/** Works for a solo account, on its own documents. */
	| 'solo'
	/** Another slice owns the page and its own test; it only has to be named here. */
	| 'elsewhere';

const ROUTES: Record<string, { kind: Kind; only?: string[]; layout?: true }> = {
	'+layout.server.ts': { kind: 'solo' },
	'account/+page.server.ts': { kind: 'solo', only: ['load'] },
	'account/claude-code/+page.server.ts': { kind: 'team' },
	'account/notices/+page.server.ts': { kind: 'team' },
	'account/sign-in/+page.server.ts': { kind: 'elsewhere' },
	'admin/requests/+page.server.ts': { kind: 'team' },
	'dashboard/+page.server.ts': { kind: 'solo', only: ['load'] },
	'documents/+page.server.ts': { kind: 'solo', only: ['load'] },
	'documents/[id]/+page.server.ts': {
		kind: 'solo',
		only: ['load', 'archive', 'restore']
	},
	'documents/[id]/activity/+page.server.ts': { kind: 'team' },
	'documents/[id]/activity/[change]/+page.server.ts': { kind: 'team' },
	'documents/[id]/download/+server.ts': { kind: 'solo' },
	'documents/[id]/edit/review/+page.server.ts': { kind: 'solo', only: ['load'] },
	// After the review: the editor's own "discard" works for a solo account and removes the draft the review reads.
	'documents/[id]/edit/+page.server.ts': { kind: 'solo', only: ['load', 'discard'] },
	'documents/[id]/fresh/+page.server.ts': { kind: 'team' },
	'documents/[id]/link/+page.server.ts': { kind: 'elsewhere' },
	'documents/[id]/owner/+page.server.ts': { kind: 'team' },
	'documents/[id]/reopen/+page.server.ts': { kind: 'team' },
	'documents/archived/+page.server.ts': { kind: 'solo', only: ['load'] },
	'documents/new/+page.server.ts': { kind: 'solo', only: ['load'] },
	'documents/vault/+server.ts': { kind: 'team' },
	'invite/[token]/+page.server.ts': { kind: 'elsewhere' },
	'team/+layout.server.ts': { kind: 'team' },
	'team/+page.server.ts': { kind: 'team', layout: true },
	'team/backup/+page.server.ts': { kind: 'team', layout: true },
	'team/backup/copy/+server.ts': { kind: 'team' },
	'team/costs/+page.server.ts': { kind: 'team', layout: true },
	'team/departments/+page.server.ts': { kind: 'team', layout: true },
	'team/roles/+page.server.ts': { kind: 'team', layout: true }
};
// The document page's own actions that need a team (placing, sharing, a round's answers) come with the
// "team" file kinds above: the solo list names the few that work, and every other action of a solo file is
// asserted refused below.

/** The server files under (app), relative, with forward slashes. */
function serverFiles(dir: string, base = ''): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const path = base ? `${base}/${e.name}` : e.name;
		if (e.isDirectory()) return serverFiles(join(dir, e.name), path);
		return /^\+(page|layout)?\.?server\.ts$|^\+server\.ts$/.test(e.name) ? [path] : [];
	});
}

type Outcome = { status: number; ok: boolean };
async function outcome(run: () => unknown): Promise<Outcome> {
	try {
		const value = (await run()) as { status?: number } | Response | undefined;
		// A failed action carries its status; a plain answer is a success.
		const status =
			value && typeof value === 'object' && 'status' in value ? Number(value.status) : 200;
		return { status, ok: status < 300 };
	} catch (error) {
		const status = (error as { status?: number })?.status;
		if (typeof status !== 'number') throw error;
		return { status, ok: status < 300 };
	}
}

describe('TSK-FF1499 a solo account reaches no team page, team setting, assistant key or AI check', () => {
	let opened: Opened;
	let me = '';
	let docId = '';
	const email = 'solo-routes@example.com';

	beforeAll(async () => {
		opened = await openLocal('memory://');
		current.db = opened.db;
		const made = await createAccount(
			opened.db,
			{ email, password: 'correct horse battery', confirm: 'correct horse battery' },
			new Date(),
			'c-routes'
		);
		if (!made.ok) throw new Error('account not made');
		me = made.account.id;
		const doc = await createDocument(
			opened.db,
			me,
			{ title: 'Mine', text: '# Mine\n\n1. A step.\n', departmentIds: [] },
			new Date()
		);
		if (!doc.ok) throw new Error(doc.problem);
		docId = doc.id;
		const saved = await saveDraft(
			opened.db,
			me,
			docId,
			{ text: '# Mine\n\n1. Two.\n', baseVersion: 1 },
			new Date()
		);
		if (!saved.ok) throw new Error(saved.problem);
	});
	afterAll(() => opened.close());

	const event = (url = 'http://kairan.test/x') => ({
		locals: { account: { id: me, email }, member: null },
		params: { id: docId, token: 'nope', change: '00000000-0000-4000-8000-000000000000' },
		url: new URL(url),
		request: new Request(url, { method: 'POST', body: new URLSearchParams({}) }),
		cookies: { get: () => undefined, set: () => {}, delete: () => {} },
		getClientAddress: () => 'c-routes',
		depends: () => {},
		setHeaders: () => {},
		parent: () => Promise.resolve({}),
		route: { id: '' }
	});

	const root = fileURLToPath(new URL('./', import.meta.url));

	it('every server file under (app) is in the table', () => {
		const found = serverFiles(root).sort();
		expect(found).toEqual(Object.keys(ROUTES).sort());
	});

	for (const [file, rule] of Object.entries(ROUTES)) {
		if (rule.kind === 'elsewhere') continue;
		it(`${file} (${rule.kind})`, async () => {
			const mod = (await import(/* @vite-ignore */ `./${file}`)) as Record<string, unknown>;
			const entries: [string, (e: unknown) => unknown][] = [];
			if (typeof mod.load === 'function') entries.push(['load', mod.load as never]);
			if (typeof mod.GET === 'function') entries.push(['GET', mod.GET as never]);
			if (typeof mod.POST === 'function') entries.push(['POST', mod.POST as never]);
			for (const [name, fn] of Object.entries((mod.actions ?? {}) as Record<string, never>))
				entries.push([name, fn]);
			expect(entries.length).toBeGreaterThan(0);

			for (const [name, run] of entries) {
				// A page under /team is shut by team/+layout.server.ts, tested on its own line: SvelteKit sends no page data when a layout refuses.
				if (rule.layout && name === 'load') continue;
				const works = rule.kind === 'solo' && (!rule.only || rule.only.includes(name));
				const url = file.includes('download')
					? 'http://kairan.test/download?format=md'
					: 'http://kairan.test/x';
				const got = await outcome(() => run(event(url)));
				if (works)
					expect(got.ok, `${file} ${name} works for a solo account (${got.status})`).toBe(true);
				else
					expect(got.status, `${file} ${name} is refused to a solo account`).toBeGreaterThanOrEqual(
						400
					);
			}
		});
	}
});
