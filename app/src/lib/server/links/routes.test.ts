/**
 * TSK-C027E4 (ADR-0044 rule 8): the public page of a solo document's link, and the owner's page that turns it on.
 * Same plain 404 for every link that does not work, the headers that keep the page out of search and caches, the
 * words of the page without a name, an email or a record, and the owner only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { account, attemptCounter, document, event } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { createTeam } from '#lib/server/team/index.ts';
import { eq } from 'drizzle-orm';
import { linkClientKey, turnOff, turnOn } from '#lib/server/links/index.ts';

const current: { db?: Db } = {};
vi.mock('#lib/server/db/index.ts', () => ({ getDb: () => Promise.resolve(current.db!) }));

const T0 = new Date('2026-12-21T09:00:00Z');
const PHRASE = 'correct horse battery';

describe('TSK-C027E4 the public page and the owner’s sharing page', () => {
	let opened: Opened;
	let n = 0;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		current.db = opened.db;
	});
	afterAll(() => opened.close());
	const db = () => opened.db;

	async function person(email = `route${++n}@example.com`) {
		const made = await createAccount(db(), { email, password: PHRASE, confirm: PHRASE }, T0, 'c-r');
		if (!made.ok) throw new Error('account not made');
		return { id: made.account.id, email };
	}
	async function soloDoc() {
		const owner = await person();
		const doc = await createDocument(
			db(),
			owner.id,
			{
				title: `Route ${n}`,
				text: '## Start\n\n1. Open the shop, see [[Other]].\n',
				departmentIds: []
			},
			T0
		);
		if (!doc.ok) throw new Error(doc.problem);
		const made = await turnOn(db(), { accountId: owner.id, documentId: doc.id, now: T0 });
		if (!made.ok) throw new Error(made.problem);
		return { owner, id: doc.id, token: made.token };
	}

	const load = async (token: string, client = `203.0.113.${++n}`) => {
		const headers: Record<string, string> = {};
		const page = await import('../../../routes/s/[token]/+page.server.ts');
		const out = await page.load({
			params: { token },
			setHeaders: (h: Record<string, string>) => Object.assign(headers, h),
			getClientAddress: () => client
		} as never);
		return { out, headers };
	};
	const status = async (token: string) => {
		try {
			await load(token);
			return 200;
		} catch (error) {
			return (error as { status: number }).status;
		}
	};

	it('shows the title and the official text, with the headers that keep it private', async () => {
		const s = await soloDoc();
		const { out, headers } = await load(s.token);
		const shown = (out as { document: { title: string; html: string } }).document;
		expect(shown.title).toMatch(/^Route \d+$/);
		expect(shown.html).toContain('Open the shop');
		expect(headers).toMatchObject({
			'x-robots-tag': 'noindex, nofollow',
			'referrer-policy': 'no-referrer',
			'cache-control': 'no-store'
		});
		// No name, email, record or team in what the page is given.
		const everything = JSON.stringify(out);
		expect(everything).not.toContain(s.owner.email);
		expect(Object.keys(shown).sort()).toEqual(['html', 'title']);
		expect(shown.html).not.toContain('<a');
	});

	it('answers the same plain 404 for a wrong, stopped, archived or orphaned link', async () => {
		const stopped = await soloDoc();
		await turnOff(db(), { accountId: stopped.owner.id, documentId: stopped.id, now: T0 });
		const archived = await soloDoc();
		await db().update(document).set({ archivedAt: T0 }).where(eq(document.id, archived.id));
		const orphan = await soloDoc();
		await db().update(account).set({ deletedAt: T0 }).where(eq(account.id, orphan.owner.id));
		const bad = [
			'A'.repeat(43),
			'not a token',
			stopped.token,
			archived.token,
			orphan.token,
			'x'.repeat(5000)
		];
		for (const token of bad) expect(await status(token), token.slice(0, 12)).toBe(404);
		const errors = [];
		for (const token of bad)
			errors.push(await load(token).catch((e: { body?: unknown }) => JSON.stringify(e.body)));
		expect(new Set(errors).size).toBe(1);
	});

	it('slows a client that keeps asking, counting under a hash of its address', async () => {
		const client = '198.51.100.9';
		let slowed = 0;
		const page = await import('../../../routes/s/[token]/+page.server.ts');
		for (let i = 0; i < 105; i++) {
			try {
				await page.load({
					params: { token: 'A'.repeat(43) },
					setHeaders: () => {},
					getClientAddress: () => client
				} as never);
			} catch (error) {
				if ((error as { status: number }).status === 429) slowed++;
			}
		}
		expect(slowed).toBeGreaterThan(0);
		const keys = (await db().select().from(attemptCounter)).map((r) => r.key);
		expect(keys).toContain(linkClientKey(client));
		expect(keys.join(' ')).not.toContain(client);
	});

	it('leaves no entry behind for looking', async () => {
		const s = await soloDoc();
		const before = await db().select().from(event).where(eq(event.documentId, s.id));
		await load(s.token);
		expect(await db().select().from(event).where(eq(event.documentId, s.id))).toHaveLength(
			before.length
		);
	});

	describe('the owner’s page', () => {
		const sharing = () => import('../../../routes/(app)/documents/[id]/link/+page.server.ts');
		const ask = (accountId: string | null, id: string) => ({
			params: { id },
			locals: { account: accountId ? { id: accountId, email: 'x@example.com' } : null }
		});
		const post = (accountId: string, id: string, headers: Record<string, string> = {}) => ({
			params: { id },
			url: new URL('http://kairan.test/documents/x/link'),
			locals: { account: { id: accountId, email: 'x@example.com' } },
			setHeaders: (h: Record<string, string>) => Object.assign(headers, h)
		});

		it('opens for the owner of a solo document only', async () => {
			const s = await soloDoc();
			const other = await person();
			const page = await sharing();
			expect(await page.load(ask(s.owner.id, s.id) as never)).toMatchObject({ on: true });
			for (const who of [other.id, null])
				await expect(page.load(ask(who, s.id) as never)).rejects.toMatchObject({ status: 404 });
			await expect(page.load(ask(s.owner.id, 'not-an-id') as never)).rejects.toMatchObject({
				status: 404
			});
		});

		it('is a 404 for a team’s document, even for its owner', async () => {
			const owner = await person();
			const team = await createTeam(db(), owner.id, `Sharing team ${n}`, T0);
			if (!team.ok) throw new Error(team.problem);
			const doc = await createDocument(
				db(),
				owner.id,
				{ title: 'Team doc', text: '1. A\n', departmentIds: [] },
				T0
			);
			if (!doc.ok) throw new Error(doc.problem);
			const page = await sharing();
			await expect(page.load(ask(owner.id, doc.id) as never)).rejects.toMatchObject({
				status: 404
			});
		});

		it('turns on, shows the link once, makes a new one, and turns off; others are refused', async () => {
			const s = await soloDoc();
			const other = await person();
			const page = await sharing();
			const headers: Record<string, string> = {};
			const refused = await page.actions.on(post(other.id, s.id) as never);
			expect(refused).toMatchObject({ status: 400 });
			const again = (await page.actions.again(post(s.owner.id, s.id, headers) as never)) as {
				link: string;
			};
			expect(again.link).toMatch(/^http:\/\/kairan\.test\/s\/[A-Za-z0-9_-]{43}$/);
			expect(headers['cache-control']).toBe('no-store');
			expect(await status(s.token)).toBe(404);
			expect(await status(again.link.split('/s/')[1]!)).toBe(200);
			// The page never hands the token back.
			const state = await page.load(ask(s.owner.id, s.id) as never);
			expect(JSON.stringify(state)).not.toContain(again.link.split('/s/')[1]);
			expect(await page.actions.off(post(s.owner.id, s.id) as never)).toEqual({
				where: 'off',
				saved: true
			});
			expect(await status(again.link.split('/s/')[1]!)).toBe(404);
		});
	});
});
