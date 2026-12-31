/** The person behind an official line (ADR-0006 rule 8). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { account, membership } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { at, shops, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { lastEditorOf } from './last-editor.ts';

describe('lastEditorOf', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit } = shops(db);

	it('is the person behind the newest edit of the line, and the creator for one never edited', async () => {
		const s = await shop(['Editor'], { gated: false });
		const ana = s.people[0]!;
		const [first, second] = await sectionsOf(db(), s.id);
		expect((await lastEditorOf(db(), s.id, s.orgId, first!.id))!.accountId).toBe(s.owner);
		await submit(s, ana, TEXT.replace('Count the till', 'Count the till twice'), 'Clearer.', at(1));
		expect(await lastEditorOf(db(), s.id, s.orgId, second!.id)).toMatchObject({
			accountId: ana,
			at: at(1)
		});
		// A line nobody touched since is still its creator's.
		expect((await lastEditorOf(db(), s.id, s.orgId, first!.id))!.accountId).toBe(s.owner);
	});

	it('counts a removal and a move as the newest entry about the line', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		const [one, two, three] = await sectionsOf(db(), s.id);
		// Ana removes step 3: she is behind that line, though it is gone from the document.
		expect(
			await submit(s, ana, '1. Open the shop\n2. Count the till\n', 'Not needed.', at(1))
		).toMatchObject({ ok: true });
		expect((await lastEditorOf(db(), s.id, s.orgId, three!.id))!.accountId).toBe(ana);
		// Ben moves step 2 above step 1.
		expect(
			await submit(s, ben, '1. Count the till\n2. Open the shop\n', 'Order.', at(2))
		).toMatchObject({ ok: true });
		const moved = [one!, two!].map((x) => x.id);
		const editors = await Promise.all(moved.map((id) => lastEditorOf(db(), s.id, s.orgId, id)));
		expect(editors.some((e) => e?.accountId === ben && e.at.getTime() === at(2).getTime())).toBe(
			true
		);
	});

	it('has nobody for a person who left or deleted their account, and null for an unknown line', async () => {
		const s = await shop(['Editor'], { gated: false });
		const ana = s.people[0]!;
		const [, second] = await sectionsOf(db(), s.id);
		await submit(s, ana, TEXT.replace('Count the till', 'Count the till twice'), 'Clearer.', at(1));
		await db()
			.update(account)
			.set({ deletedAt: at(2) })
			.where(eq(account.id, ana));
		expect(await lastEditorOf(db(), s.id, s.orgId, second!.id)).toMatchObject({ accountId: null });
		await db().update(account).set({ deletedAt: null }).where(eq(account.id, ana));
		await db()
			.update(membership)
			.set({ removedAt: at(2) })
			.where(eq(membership.accountId, ana));
		expect(await lastEditorOf(db(), s.id, s.orgId, second!.id)).toMatchObject({ accountId: null });
		expect(await lastEditorOf(db(), s.id, s.orgId, crypto.randomUUID())).toBeNull();
	});

	it('with wordsOnly, skips a move and a change of list number only', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		const [, two] = await sectionsOf(db(), s.id);
		await submit(s, ana, TEXT.replace('Count the till', 'Count the till twice'), 'Clearer.', at(1));
		// Ben removes step 1: the others are only renumbered.
		await submit(s, ben, '1. Count the till twice\n2. Lock the door\n', 'No opening.', at(2));
		expect((await lastEditorOf(db(), s.id, s.orgId, two!.id))!.accountId).toBe(ben);
		expect((await lastEditorOf(db(), s.id, s.orgId, two!.id, { wordsOnly: true }))!.accountId).toBe(
			ana
		);
	});
});
