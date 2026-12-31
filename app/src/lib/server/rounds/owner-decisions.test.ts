import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDocumentPlacement } from '#lib/server/access/manage.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { createAccount } from '#lib/server/accounts/index.ts';
import { deleteAccount } from '#lib/server/accounts/delete.ts';
import {
	addToDepartment,
	createDepartment,
	createInvite,
	joinWithInvite,
	removeMember
} from '#lib/server/team/index.ts';
import { OWNER_DOCUMENTS, ownerDecisions } from './owner-decisions.ts';
import { at, shops, T0, TEXT } from './shop.fixture.ts';

const TWICE = TEXT.replace('Count the till', 'Count the till twice');

describe('TSK-828FA5 what waits for a person as the owner', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit } = shops(db);

	/** An open team with sign-off on, the person at `who` its owner, and one change waiting for them. */
	const waiting = async (who: number | 'team') => {
		const s = await shop(['Editor', 'Approver'], { gated: false });
		const owner = who === 'team' ? s.owner : s.people[who]!;
		expect(await setOwner(db(), s.owner, s.id, { ownerId: owner }, T0)).toEqual({ ok: true });
		expect(await setSignOff(db(), s.owner, s.id, { on: true }, T0)).toEqual({ ok: true });
		expect((await submit(s, s.people[0]!, TWICE, 'It was wrong on Friday.', at(1))).ok).toBe(true);
		return { s, owner };
	};

	it('lists the documents that wait for the owner, and nobody else’s', async () => {
		const { s, owner } = await waiting(1);
		expect((await ownerDecisions(db(), owner)).map((d) => d.id)).toEqual([s.id]);
		expect((await ownerDecisions(db(), owner))[0]).toMatchObject({ changes: 1 });
		// The author, and the team owner while the owner is present, decide nothing.
		expect(await ownerDecisions(db(), s.people[0]!)).toEqual([]);
		expect(await ownerDecisions(db(), s.owner)).toEqual([]);
	});

	it('gives a team owner the changes of an owner who is gone, standing in', async () => {
		const { s, owner } = await waiting(1);
		expect(await removeMember(db(), s.owner, owner, at(1))).toMatchObject({ ok: true });
		expect((await ownerDecisions(db(), s.owner)).map((d) => d.id)).toEqual([s.id]);
	});

	it('gives a team owner the changes of an owner who is still a member but can no longer read', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: false });
		const [editor, owner] = s.people as [string, string];
		const made = async (name: string, members: string[]) => {
			const dept = await createDepartment(
				db(),
				s.owner,
				{ name, roleId: await s.roleId('Editor') },
				T0
			);
			if (!dept.ok) throw new Error(dept.problem);
			for (const m of members) await addToDepartment(db(), s.owner, dept.departmentId, m, T0);
			return dept.departmentId;
		};
		const both = await made('Both', [editor, owner]);
		const editors = await made('Editors', [editor]);
		const place = async (ids: string[]) =>
			expect(
				await setDocumentPlacement(db(), s.owner, s.id, { departmentIds: ids, confirmed: true }, T0)
			).toMatchObject({ ok: true });
		await place([both]);
		expect(await setOwner(db(), s.owner, s.id, { ownerId: owner }, T0)).toEqual({ ok: true });
		expect(await setSignOff(db(), s.owner, s.id, { on: true }, T0)).toEqual({ ok: true });
		expect((await submit(s, editor, TWICE, 'It was wrong on Friday.', at(1))).ok).toBe(true);
		expect((await ownerDecisions(db(), owner)).map((d) => d.id)).toEqual([s.id]);
		expect(await ownerDecisions(db(), s.owner)).toEqual([]);
		// The owner is moved out of the document's department: still a member, no longer able to read it.
		await place([editors]);
		expect(await ownerDecisions(db(), owner)).toEqual([]);
		expect((await ownerDecisions(db(), s.owner)).map((d) => d.id)).toEqual([s.id]);
	});

	it('counts only what the person decides against the cap: 31 documents waiting on a present owner hide nothing', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: false });
		const [editor, owner] = s.people as [string, string];
		const { saveDraft, submitDraft } = await import('#lib/server/editor/index.ts');
		const waits = async (title: string, ownerId: string, now: Date) => {
			const made = await createDocument(
				db(),
				s.owner,
				{ title, text: TEXT, departmentIds: [] },
				at(-50)
			);
			if (!made.ok) throw new Error(made.problem);
			expect(await setOwner(db(), s.owner, made.id, { ownerId }, T0)).toEqual({ ok: true });
			expect(await setSignOff(db(), s.owner, made.id, { on: true }, T0)).toEqual({ ok: true });
			await saveDraft(db(), editor, made.id, { text: TWICE, baseVersion: 1 }, now);
			const sent = await submitDraft(
				db(),
				editor,
				made.id,
				{ reason: 'Counted twice.', baseVersion: 1, savedAt: now.toISOString() },
				now
			);
			expect(sent.ok).toBe(true);
			return made.id;
		};
		for (let i = 0; i <= OWNER_DOCUMENTS; i++) await waits(`Theirs ${i}`, owner, at(1));
		const mine = await waits('Mine', s.owner, at(5));
		expect((await ownerDecisions(db(), s.owner)).map((d) => d.id)).toEqual([mine]);
		expect(await ownerDecisions(db(), owner)).toHaveLength(OWNER_DOCUMENTS);
	}, 60_000);

	it('gives a team owner the changes of an owner who deleted their account', async () => {
		const s = await shop(['Editor'], { gated: false });
		const [editor] = s.people as [string];
		const password = 'correct horse battery';
		const made = await createAccount(
			db(),
			{ email: 'leaving.owner@example.com', password, confirm: password },
			T0,
			'c-owner'
		);
		if (!made.ok) throw new Error('account not made');
		const owner = made.account.id;
		const link = await createInvite(db(), s.owner, await s.roleId('Approver'), T0);
		if (!link.ok) throw new Error(link.problem);
		expect(await joinWithInvite(db(), owner, link.token, T0)).toMatchObject({ ok: true });
		expect(await setOwner(db(), s.owner, s.id, { ownerId: owner }, T0)).toEqual({ ok: true });
		expect(await setSignOff(db(), s.owner, s.id, { on: true }, T0)).toEqual({ ok: true });
		expect((await submit(s, editor, TWICE, 'It was wrong on Friday.', at(1))).ok).toBe(true);
		expect((await ownerDecisions(db(), owner)).map((d) => d.id)).toEqual([s.id]);
		expect(await ownerDecisions(db(), s.owner)).toEqual([]);
		expect(await deleteAccount(db(), owner, { password }, at(2), 'c-owner')).toEqual({ ok: true });
		expect((await ownerDecisions(db(), s.owner)).map((d) => d.id)).toEqual([s.id]);
	});
});
