import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDocumentPlacement } from '#lib/server/access/manage.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { document, event, membership, submission } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { ownerApprove } from '#lib/server/rounds/owner.ts';
import { at, shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { createDepartment, NOT_FOUND, removeMember } from '#lib/server/team/index.ts';
import { ownerStanding, ownerWait, setOwner, setSignOff } from './owner.ts';

describe('TSK-67A80C a document’s owner and its sign-off', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes } = shops(db);

	const entries = (documentId: string, type: string) =>
		db()
			.select({
				who: event.actorLabel,
				at: event.at,
				before: event.before,
				after: event.after,
				reason: event.reason
			})
			.from(event)
			.where(and(eq(event.documentId, documentId), eq(event.type, type)))
			.orderBy(event.id);
	const count = async (documentId: string) =>
		(await db().select({ id: event.id }).from(event).where(eq(event.documentId, documentId)))
			.length;
	const labelOf = async (accountId: string) =>
		(
			await db()
				.select({ label: membership.label })
				.from(membership)
				.where(eq(membership.accountId, accountId))
		)[0]!.label;
	const settings = async (id: string) =>
		(
			await db()
				.select({ owner: document.ownerAccountId, signOff: document.signOff })
				.from(document)
				.where(eq(document.id, id))
		)[0]!;

	it('lets the team owner name an owner and switch sign-off on and off, each one entry with before and after', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [editor, approver] = s.people as [string, string];
		expect(
			await setOwner(db(), s.owner, s.id, { ownerId: approver, reason: 'Knows it.' }, T0)
		).toEqual({
			ok: true
		});
		expect(await settings(s.id)).toEqual({ owner: approver, signOff: false });
		expect(await entries(s.id, 'document.owner_set')).toEqual([
			{
				who: await labelOf(s.owner),
				at: T0,
				before: '',
				after: await labelOf(approver),
				reason: 'Knows it.'
			}
		]);

		expect(await setSignOff(db(), s.owner, s.id, { on: true }, at(1))).toEqual({ ok: true });
		expect(await entries(s.id, 'document.sign_off')).toEqual([
			{ who: await labelOf(s.owner), at: at(1), before: 'off', after: 'on', reason: null }
		]);
		// Doing the same again changes nothing and writes nothing.
		const before = await count(s.id);
		expect(await setSignOff(db(), s.owner, s.id, { on: true }, at(2))).toEqual({ ok: true });
		expect(await setOwner(db(), s.owner, s.id, { ownerId: approver }, at(2))).toEqual({ ok: true });
		expect(await count(s.id)).toBe(before);

		// Another owner: the old one is named in the entry.
		await setOwner(db(), s.owner, s.id, { ownerId: editor, reason: '  ' }, at(3));
		expect((await entries(s.id, 'document.owner_set')).at(-1)).toMatchObject({
			before: await labelOf(approver),
			after: await labelOf(editor),
			reason: null
		});
		await setSignOff(db(), s.owner, s.id, { on: false, reason: 'Not needed now.' }, at(4));
		expect((await entries(s.id, 'document.sign_off')).at(-1)).toMatchObject({
			before: 'on',
			after: 'off',
			reason: 'Not needed now.'
		});
		expect(await settings(s.id)).toEqual({ owner: editor, signOff: false });
	});

	it('lets the creator do the same while they can read it, and nobody else, with nothing written', async () => {
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [maker, other, approver] = s.people as [string, string, string];
		const made = await createDocument(
			db(),
			maker,
			{ title: 'Closing', text: TEXT, departmentIds: [] },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		const id = made.id;
		expect(await setOwner(db(), maker, id, { ownerId: approver }, at(1))).toEqual({ ok: true });
		expect(await setSignOff(db(), maker, id, { on: true }, at(1))).toEqual({ ok: true });

		const outsider = await shop([]);
		const written = await count(id);
		for (const who of [other, approver, outsider.owner]) {
			expect(await setOwner(db(), who, id, { ownerId: other }, at(2))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
			expect(await setSignOff(db(), who, id, { on: false }, at(2))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
		}
		expect(await count(id)).toBe(written);
		expect(await settings(id)).toEqual({ owner: approver, signOff: true });

		// The creator's powers last only while they can read the document.
		const dept = await createDepartment(
			db(),
			s.owner,
			{ name: 'Back room', roleId: await s.roleId('Approver') },
			T0
		);
		if (!dept.ok) throw new Error(dept.problem);
		expect(
			await setDocumentPlacement(
				db(),
				s.owner,
				id,
				{ departmentIds: [dept.departmentId], confirmed: true },
				at(3)
			)
		).toMatchObject({ ok: true });
		expect(await setSignOff(db(), maker, id, { on: false }, at(4))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		// The team owner still can.
		expect(await setSignOff(db(), s.owner, id, { on: false }, at(4))).toEqual({ ok: true });
	});

	it('asks for a member who can read it, and sign-off needs an owner', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [editor, approver] = s.people as [string, string];
		const stranger = await shop([]);
		const written = await count(s.id);
		const nobody = await setSignOff(db(), s.owner, s.id, { on: true }, T0);
		expect(nobody.ok).toBe(false);
		expect(await settings(s.id)).toEqual({ owner: null, signOff: false });
		for (const ownerId of [stranger.owner, 'not an id']) {
			const refused = await setOwner(db(), s.owner, s.id, { ownerId }, T0);
			expect(refused.ok).toBe(false);
		}
		expect(await setOwner(db(), s.owner, s.id, { ownerId: 'x'.repeat(10) }, T0)).toMatchObject({
			ok: false
		});
		expect(
			await setOwner(db(), s.owner, s.id, { ownerId: approver, reason: 'x'.repeat(501) }, T0)
		).toMatchObject({ ok: false });
		expect(await settings(s.id)).toEqual({ owner: null, signOff: false });
		expect(await count(s.id)).toBe(written);

		// Someone who left cannot be named.
		await removeMember(db(), s.owner, editor, at(1));
		expect(await setOwner(db(), s.owner, s.id, { ownerId: editor }, at(2))).toMatchObject({
			ok: false
		});
		await setOwner(db(), s.owner, s.id, { ownerId: approver }, at(2));
		await setSignOff(db(), s.owner, s.id, { on: true }, at(2));
		// With sign-off on the owner cannot be taken away.
		expect(await setOwner(db(), s.owner, s.id, { ownerId: null }, at(3))).toMatchObject({
			ok: false
		});
		expect((await settings(s.id)).owner).toBe(approver);
	});

	it('names the team owner as the one who decides when the owner is gone, and nobody to wait for without sign-off', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: false });
		const [editor, approver] = s.people as [string, string];
		expect((await ownerStanding(db(), s.id))!.effective).toBeNull();
		await setOwner(db(), s.owner, s.id, { ownerId: approver }, T0);
		expect((await ownerStanding(db(), s.id))!.effective).toEqual({
			accountId: approver,
			standingIn: false
		});
		// Sign-off off: nobody waits.
		expect(await ownerWait(db(), s.id, editor)).toBeNull();
		await setSignOff(db(), s.owner, s.id, { on: true }, T0);
		expect(await ownerWait(db(), s.id, editor)).toEqual({ accountId: approver, standingIn: false });
		// The owner's own changes need no sign-off.
		expect(await ownerWait(db(), s.id, approver)).toBeNull();

		await submit(
			s,
			editor,
			TEXT.replace('Count the till', 'Count the till twice'),
			'Again.',
			at(1)
		);
		await removeMember(db(), s.owner, approver, at(2));
		expect(await ownerStanding(db(), s.id)).toMatchObject({
			ownerCanRead: false,
			effective: { accountId: s.owner, standingIn: true }
		});
		// The team owner stands in: their own changes do not wait for themselves, others' wait for them.
		expect(await ownerWait(db(), s.id, s.owner)).toBeNull();
		expect(await ownerWait(db(), s.id, editor)).toEqual({ accountId: s.owner, standingIn: true });
		// And their yes decides what already waits.
		const [waiting] = await changes(s);
		expect(waiting).toMatchObject({ status: 'waiting', ownerDueAt: at(1) });
		expect(
			await ownerApprove(db(), s.owner, s.id, { submissionId: waiting!.id, revision: 1 }, at(3))
		).toEqual({ ok: true });
		const [done] = await db().select().from(submission).where(eq(submission.id, waiting!.id));
		expect(done!.status).toBe('agreed');
	});
});
