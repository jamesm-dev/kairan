/**
 * TSK-692F6B, TSK-C027E4, TSK-A6EA78 (ADR-0044 rule 8): a solo document's public link. Only the hash of the token is
 * kept; only the owner turns it on or off; a team's document can never have one; a stopped, archived or orphaned
 * link finds nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { account, document, documentLink, event } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { createTeam } from '#lib/server/team/index.ts';
import { and, eq } from 'drizzle-orm';
import { findByToken, liveLinkOf, linkClientKey, stopLinksOf, turnOff, turnOn } from './index.ts';

const T0 = new Date('2026-12-21T09:00:00Z');
const T1 = new Date('2026-12-21T10:00:00Z');
const PHRASE = 'correct horse battery';

describe('TSK-692F6B public links for solo documents', () => {
	let opened: Opened;
	let n = 0;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	/** A solo account with one solo document of official text. */
	async function solo(text = '## Start\n\n1. Count the till, see [[Closing]].\n') {
		const made = await createAccount(
			db(),
			{ email: `link${++n}@example.com`, password: PHRASE, confirm: PHRASE },
			T0,
			'c-link'
		);
		if (!made.ok) throw new Error('account not made');
		const doc = await createDocument(
			db(),
			made.account.id,
			{ title: `Opening ${n}`, text, departmentIds: [] },
			T0
		);
		if (!doc.ok) throw new Error(doc.problem);
		return { accountId: made.account.id, documentId: doc.id };
	}
	const on = async (s: { accountId: string; documentId: string }, now = T0) => {
		const result = await turnOn(db(), { ...s, now });
		if (!result.ok) throw new Error(result.problem);
		return result.token;
	};
	const entriesOf = (documentId: string) =>
		db().select().from(event).where(eq(event.documentId, documentId));

	it('turns on with a 256-bit token and keeps only its hash, in the table and in the record', async () => {
		const s = await solo();
		const token = await on(s);
		expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
		const rows = await db()
			.select()
			.from(documentLink)
			.where(eq(documentLink.documentId, s.documentId));
		expect(rows).toHaveLength(1);
		expect(rows[0]!.tokenHash).not.toContain(token);
		expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
		const record = JSON.stringify(await entriesOf(s.documentId));
		expect(record).not.toContain(token);
		expect(record).not.toContain(rows[0]!.tokenHash);
		const types = (await entriesOf(s.documentId)).map((e) => e.type);
		expect(types).toContain('document.link_on');
	});

	it('shows the owner whether a link is on and since when, never the token', async () => {
		const s = await solo();
		expect(await liveLinkOf(db(), s.accountId, s.documentId)).toMatchObject({
			on: false,
			since: null
		});
		await on(s, T1);
		const state = await liveLinkOf(db(), s.accountId, s.documentId);
		expect(state).toMatchObject({ on: true, since: T1, archived: false });
		expect(JSON.stringify(state)).not.toMatch(/token/i);
	});

	it('reads the title and official text through the token, and draws [[links]] as plain text', async () => {
		const s = await solo();
		const token = await on(s);
		const found = await findByToken(db(), token);
		expect(found?.title).toMatch(/^Opening/);
		expect(found?.html).toContain('Count the till');
		expect(found?.html).toContain('Closing');
		expect(found?.html).not.toContain('<a');
		expect(Object.keys(found!).sort()).toEqual(['html', 'title']);
	});

	it('a new link stops the old one at once; turning off stops the current one', async () => {
		const s = await solo();
		const first = await on(s);
		const second = await on(s, T1);
		expect(await findByToken(db(), first)).toBeNull();
		expect(await findByToken(db(), second)).not.toBeNull();
		expect(await turnOff(db(), { ...s, now: T1 })).toEqual({ ok: true });
		expect(await findByToken(db(), second)).toBeNull();
		expect(await liveLinkOf(db(), s.accountId, s.documentId)).toMatchObject({ on: false });
		const types = (await entriesOf(s.documentId)).map((e) => e.type);
		expect(types.filter((t) => t === 'document.link_on')).toHaveLength(2);
		expect(types).toContain('document.link_off');
		// Nothing left to turn off.
		expect(await turnOff(db(), { ...s, now: T1 })).toMatchObject({ ok: false });
	});

	it('refuses a team’s document in the module, and the database refuses it too', async () => {
		const made = await createAccount(
			db(),
			{ email: `link${++n}@example.com`, password: PHRASE, confirm: PHRASE },
			T0,
			'c-link'
		);
		if (!made.ok) throw new Error('account not made');
		const team = await createTeam(db(), made.account.id, `Link team ${n}`, T0);
		if (!team.ok) throw new Error(team.problem);
		const doc = await createDocument(
			db(),
			made.account.id,
			{ title: 'Team SOP', text: '1. A\n', departmentIds: [] },
			T0
		);
		if (!doc.ok) throw new Error(doc.problem);
		const asked = { accountId: made.account.id, documentId: doc.id, now: T0 };
		expect(await turnOn(db(), asked)).toMatchObject({ ok: false });
		expect(
			await db().select().from(documentLink).where(eq(documentLink.documentId, doc.id))
		).toEqual([]);
		// Around the module, straight into the table.
		const error = await db()
			.insert(documentLink)
			.values({ documentId: doc.id, tokenHash: 'a'.repeat(64), madeAt: T0 })
			.then(
				() => null,
				(e: { cause?: { message?: string }; message?: string }) => e
			);
		expect(error).not.toBeNull();
		expect(`${error?.cause?.message ?? ''} ${error?.message ?? ''}`).toMatch(/solo document/);
	});

	it('refuses someone else’s solo document, with the same words as a missing one', async () => {
		const mine = await solo();
		const theirs = await solo();
		const other = await turnOn(db(), {
			accountId: mine.accountId,
			documentId: theirs.documentId,
			now: T0
		});
		const missing = await turnOn(db(), {
			accountId: mine.accountId,
			documentId: '00000000-0000-4000-8000-000000000000',
			now: T0
		});
		expect(other).toMatchObject({ ok: false });
		expect(other).toEqual(missing);
		expect(
			await turnOff(db(), { accountId: mine.accountId, documentId: theirs.documentId, now: T0 })
		).toEqual(missing);
		expect(await liveLinkOf(db(), mine.accountId, theirs.documentId)).toBeNull();
		expect(
			await db().select().from(documentLink).where(eq(documentLink.documentId, theirs.documentId))
		).toEqual([]);
	});

	it('finds nothing for a bad token, an archived document or a deleted owner', async () => {
		expect(await findByToken(db(), 'short')).toBeNull();
		expect(await findByToken(db(), 'A'.repeat(43))).toBeNull();
		expect(await findByToken(db(), undefined)).toBeNull();

		const archived = await solo();
		const aToken = await on(archived);
		await db().update(document).set({ archivedAt: T1 }).where(eq(document.id, archived.documentId));
		expect(await findByToken(db(), aToken)).toBeNull();
		// An archived document cannot be given a new link, but its link can still be turned off.
		expect(await turnOn(db(), { ...archived, now: T1 })).toMatchObject({ ok: false });
		expect(await turnOff(db(), { ...archived, now: T1 })).toEqual({ ok: true });

		const gone = await solo();
		const gToken = await on(gone);
		expect(await findByToken(db(), gToken)).not.toBeNull();
		await db().update(account).set({ deletedAt: T1 }).where(eq(account.id, gone.accountId));
		expect(await findByToken(db(), gToken)).toBeNull();
	});

	it('stopLinksOf stops every live link of an account and says so in the record', async () => {
		const s = await solo();
		const second = await createDocument(
			db(),
			s.accountId,
			{ title: 'Second', text: '1. B\n', departmentIds: [] },
			T0
		);
		if (!second.ok) throw new Error(second.problem);
		const t1 = await on(s);
		const t2 = await on({ accountId: s.accountId, documentId: second.id });
		const bystander = await solo();
		const t3 = await on(bystander);
		expect(await stopLinksOf(db(), s.accountId, T1)).toBe(2);
		expect(await findByToken(db(), t1)).toBeNull();
		expect(await findByToken(db(), t2)).toBeNull();
		expect(await findByToken(db(), t3)).not.toBeNull();
		const offs = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, second.id), eq(event.type, 'document.link_off')));
		expect(offs).toHaveLength(1);
		expect(await stopLinksOf(db(), s.accountId, T1)).toBe(0);
	});

	it('keys the slowdown on a hash, never the address', () => {
		const key = linkClientKey('203.0.113.7');
		expect(key).toMatch(/^link-client:[0-9a-f]{64}$/);
		expect(key).not.toContain('203.0.113.7');
		expect(linkClientKey('203.0.113.7')).toBe(key);
	});
});
