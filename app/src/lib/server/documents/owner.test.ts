import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDocumentPlacement } from '#lib/server/access/manage.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { document, event, membership, submission } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { archiveDocument } from '#lib/server/documents/archive.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { ownerApprove } from '#lib/server/rounds/owner.ts';
import { at, shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { createDepartment, createRole, NOT_FOUND, removeMember } from '#lib/server/team/index.ts';
import {
	OWNER_CHOICES,
	ownerSettings,
	ownerStanding,
	ownerWait,
	setOwner,
	setSignOff
} from './owner.ts';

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

	it('TSK-78C2C6 B2 the current owner typed in capitals changes nothing, writes nothing and asks no one again', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: false });
		const [editor, approver] = s.people as [string, string];
		expect(await setOwner(db(), s.owner, s.id, { ownerId: approver }, T0)).toEqual({ ok: true });
		await setSignOff(db(), s.owner, s.id, { on: true }, T0);
		await submit(s, editor, TEXT.replace('Count the till', 'Count it twice'), 'Again.', at(1));
		const before = await count(s.id);
		const asked = await db().select({ at: submission.ownerDueAt }).from(submission);
		expect(await setOwner(db(), s.owner, s.id, { ownerId: approver.toUpperCase() }, at(2))).toEqual(
			{ ok: true }
		);
		expect(await count(s.id)).toBe(before);
		expect(await entries(s.id, 'document.owner_set')).toHaveLength(1);
		expect(await db().select({ at: submission.ownerDueAt }).from(submission)).toEqual(asked);
		// A different person typed in capitals still works, and is stored in lower case.
		expect(await setOwner(db(), s.owner, s.id, { ownerId: editor.toUpperCase() }, at(3))).toEqual({
			ok: true
		});
		expect((await settings(s.id)).owner).toBe(editor);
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

	it('shows every reader who owns the document, and the forms’ members only to the one who may change it', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: false });
		const [editor, approver] = s.people as [string, string];
		await setOwner(db(), s.owner, s.id, { ownerId: approver }, T0);
		await setSignOff(db(), s.owner, s.id, { on: true }, T0);

		const read = await ownerSettings(db(), editor, s.id);
		expect(read).toMatchObject({
			signOff: true,
			mayChange: false,
			named: { you: false, canRead: true },
			decides: { you: false, standingIn: false },
			choices: [],
			more: false
		});
		expect(read!.named!.who).toBe(await labelOf(approver));
		expect(await ownerSettings(db(), approver, s.id)).toMatchObject({
			mayChange: false,
			named: { you: true },
			decides: { you: true }
		});

		const own = await ownerSettings(db(), s.owner, s.id);
		expect(own!.mayChange).toBe(true);
		// The team owner picks people by email, as on the Team page; the owner named is shown the same way.
		expect(own!.choices.find((c) => c.accountId === editor)!.name).toContain('@');
		expect(own!.named!.who).toContain('@');
		expect(own!.choices.map((c) => c.accountId)).toEqual(
			expect.arrayContaining([editor, approver, s.owner])
		);
		// A person who left is not offered, and the team owner stands in for an owner who left.
		await removeMember(db(), s.owner, approver, at(1));
		const gone = await ownerSettings(db(), s.owner, s.id);
		expect(gone!.choices.some((c) => c.accountId === approver)).toBe(false);
		expect(gone).toMatchObject({
			named: { canRead: false },
			decides: { you: true, standingIn: true }
		});
	});

	it('is the same 404 for a reader who cannot read the document, or for one that is not there', async () => {
		const s = await shop(['Editor']);
		const other = await shop(['Editor']);
		expect(await ownerSettings(db(), other.people[0]!, s.id)).toBeNull();
		expect(await ownerSettings(db(), s.owner, 'not-an-id')).toBeNull();
		expect(await ownerSettings(db(), s.owner, '00000000-0000-4000-8000-000000000000')).toBeNull();
	});

	it('lists at most OWNER_CHOICES members, and finds one by part of a name, a % being only itself', async () => {
		const s = await shop([]);
		const first = await ownerSettings(db(), s.owner, s.id);
		expect(first!.choices.length).toBeLessThanOrEqual(OWNER_CHOICES);
		const name = await labelOf(s.owner);
		const part = name.slice(0, 3).toUpperCase();
		const found = await ownerSettings(db(), s.owner, s.id, ` ${part} `);
		expect(found!.choices.some((c) => c.accountId === s.owner)).toBe(true);
		expect(found!.find).toBe(part);
		expect((await ownerSettings(db(), s.owner, s.id, '%'))!.choices).toEqual([]);
		expect((await ownerSettings(db(), s.owner, s.id, 'a'.repeat(100_000)))!.find).toHaveLength(100);
	});

	it('lists 50 members and says there are more, finds one by part of a name, and keeps the owner named in a search', async () => {
		const s = await shop([]);
		const outsider = await shop([]);
		for (let i = 0; i < 51; i++) await s.join('Viewer');
		const all = await ownerSettings(db(), s.owner, s.id);
		expect(all!.choices).toHaveLength(OWNER_CHOICES);
		expect(all!.more).toBe(true);
		// Sorted by what is shown (the email, for the team owner).
		const names = all!.choices.map((c) => c.name);
		expect(names).toEqual([...names].sort());
		// Another team's member is never offered, whatever is typed.
		expect(all!.choices.some((c) => c.accountId === outsider.owner)).toBe(false);
		const found = await ownerSettings(db(), s.owner, s.id, 'ROUND');
		expect(found!.choices.some((c) => c.accountId === outsider.owner)).toBe(false);
		// A search narrows the list, whatever case it is typed in.
		const one = all!.choices.at(-1)!;
		const narrowed = await ownerSettings(db(), s.owner, s.id, one.name.toUpperCase());
		expect(narrowed!.choices.map((c) => c.accountId)).toEqual([one.accountId]);
		expect(narrowed!.more).toBe(false);
		// A NUL byte is dropped, not sent to the database.
		expect((await ownerSettings(db(), s.owner, s.id, `${one.name}\0`))!.choices).toHaveLength(1);
		// The owner named stays in the list during a search, so saving cannot take the owner away.
		const named = all!.choices[3]!;
		await setOwner(db(), s.owner, s.id, { ownerId: named.accountId }, T0);
		const during = await ownerSettings(db(), s.owner, s.id, one.name);
		expect(during!.choices.map((c) => c.accountId)).toContain(named.accountId);
		expect(during!.selected).toBe(named.accountId);
	});

	it('leaves out members who cannot read the document, with and without a search', async () => {
		const s = await shop(['Editor', 'Viewer']);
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
				s.id,
				{ departmentIds: [dept.departmentId], confirmed: true },
				at(1)
			)
		).toMatchObject({ ok: true });
		const [editor, viewer] = s.people as [string, string];
		for (const find of ['', 'round', 'example.com']) {
			const ids = (await ownerSettings(db(), s.owner, s.id, find))!.choices.map((c) => c.accountId);
			expect(ids).not.toContain(editor);
			expect(ids).not.toContain(viewer);
		}
		expect((await ownerSettings(db(), s.owner, s.id))!.choices.map((c) => c.accountId)).toEqual([
			s.owner
		]);
	});

	it('gives the creator the forms with names, not emails, and no forms once the document is archived', async () => {
		const s = await shop(['Editor', 'Viewer']);
		const [maker, viewer] = s.people as [string, string];
		// Only someone holding doc:delete archives a document.
		const kept = await createRole(
			db(),
			s.owner,
			{ name: 'Keeper', permissions: ['doc:read', 'doc:delete'] },
			T0
		);
		if (!kept.ok) throw new Error(kept.problem);
		const keeper = await s.join('Keeper');
		const made = await createDocument(
			db(),
			maker,
			{ title: 'Closing', text: TEXT, departmentIds: [] },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		const seen = await ownerSettings(db(), maker, made.id);
		expect(seen!.mayChange).toBe(true);
		expect(seen!.choices.length).toBeGreaterThan(1);
		expect(seen!.choices.every((c) => !c.name.includes('@'))).toBe(true);
		expect((await ownerSettings(db(), viewer, made.id))!.mayChange).toBe(false);
		expect((await ownerSettings(db(), s.owner, made.id))!.mayChange).toBe(true);
		expect(await archiveDocument(db(), keeper, made.id, { reason: 'Done' }, at(1))).toEqual({
			ok: true
		});
		for (const who of [s.owner, maker]) {
			const archived = await ownerSettings(db(), who, made.id);
			expect(archived).toMatchObject({ archived: true, mayChange: false, choices: [] });
		}
	});
});
