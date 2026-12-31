import { and, asc, eq, gte } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shareDocument, setDocumentPlacement, unshareDocument } from '#lib/server/access/manage.ts';
import { KINDS, needsYou, type NoticeKind } from '#lib/notices.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { event, membership, notice, noticeSetting } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { archiveDocument, restoreDocument } from '#lib/server/documents/archive.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { listen } from '#lib/server/live/signals.ts';
import { advanceDocument, takeBack } from '#lib/server/rounds/index.ts';
import { at, shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { createDepartment, teamOverview, updateRole } from '#lib/server/team/index.ts';

const COUNTED = TEXT.replace('Count the till', 'Count the till twice');

describe('notices written by record() (TSK-5A77BB, TSK-C0DD7B)', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, only, say } = shops(db);

	/** What a person has been told about a document since T0 (the document itself was made before), oldest first. */
	const told = async (accountId: string, documentId: string) =>
		(
			await db()
				.select()
				.from(notice)
				.where(
					and(
						eq(notice.accountId, accountId),
						eq(notice.documentId, documentId),
						gte(notice.at, T0)
					)
				)
				.orderBy(asc(notice.id))
		).map((n) => ({ kind: n.kind, needsYou: n.needsYou, deadline: n.deadline, live: n.live }));
	const kinds = async (accountId: string, documentId: string) =>
		(await told(accountId, documentId)).map((n) => n.kind);

	it('tells everyone but the author when a change is sent in, and asks the approvers', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver', 'Viewer']);
		const [ben, ana, cat, vi] = s.people as [string, string, string, string];
		await submit(s, ben, COUNTED, 'It was wrong on Friday.', T0);
		// The change was sent in, then its round went out: the people asked are told again, with a deadline.
		for (const id of [ana, cat, s.owner])
			expect(await told(id, s.id)).toEqual([
				{ kind: 'submitted', needsYou: false, deadline: null, live: true },
				{ kind: 'needs_answer', needsYou: true, deadline: at(48), live: true }
			]);
		expect(await told(vi, s.id)).toEqual([
			{ kind: 'submitted', needsYou: false, deadline: null, live: true }
		]);
		// Not their own change, and nobody else's.
		expect(await told(ben, s.id)).toEqual([]);
		const outsider = await shop([]);
		expect(await told(outsider.owner, s.id)).toEqual([]);
	});

	it('tells the author of an objection, then of the change coming back', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver']);
		const [ben, ana, cat] = s.people as [string, string, string];
		await submit(s, ben, COUNTED, 'It was wrong on Friday.', T0);
		await say(s, ana, 'object', at(1), 'We count once.');
		expect(await kinds(ben, s.id)).toEqual(['objected_to_yours']);
		expect((await told(ben, s.id))[0]!.needsYou).toBe(true);
		// Others hear that it was answered; the one who answered does not.
		expect(await kinds(cat, s.id)).toEqual(['submitted', 'needs_answer', 'answered']);
		expect(await kinds(ana, s.id)).toEqual(['submitted', 'needs_answer']);

		await say(s, cat, 'object', at(2), 'No.');
		await say(s, s.owner, 'object', at(3), 'No.');
		await advanceDocument(db(), s.id, at(50));
		expect((await only(s)).status).toBe('back');
		expect((await kinds(ben, s.id)).at(-1)).toBe('returned_to_you');
		expect((await told(ben, s.id)).at(-1)!.needsYou).toBe(true);
		expect((await kinds(ana, s.id)).at(-1)).toBe('update');
	});

	it('tells everyone, the author too, when a change becomes official', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [ben, ana] = s.people as [string, string];
		await submit(s, ben, COUNTED, 'It was wrong on Friday.', T0);
		await advanceDocument(db(), s.id, at(48));
		expect((await only(s)).status).toBe('agreed');
		for (const id of [ben, ana, s.owner]) expect((await kinds(id, s.id)).at(-1)).toBe('official');
		// Folded: the silence of those who did not answer says nothing of its own.
		expect(await kinds(ben, s.id)).toEqual(['official']);
	});

	it('says nothing to the author who takes their own change back', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [ben, ana] = s.people as [string, string];
		await submit(s, ben, COUNTED, 'It was wrong on Friday.', T0);
		await takeBack(db(), ben, s.id, (await only(s)).id, at(1));
		expect(await kinds(ben, s.id)).toEqual([]);
		expect((await kinds(ana, s.id)).at(-1)).toBe('update');
	});

	it('TSK-C0DD7B warns the author of another waiting change on the same step', async () => {
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [ben, cat] = s.people as [string, string];
		await submit(s, ben, COUNTED, 'Twice.', T0);
		await submit(s, cat, TEXT.replace('Count the till', 'Count the cash'), 'The cash.', at(1));
		const c = await told(ben, s.id);
		expect(c.map((n) => n.kind)).toEqual(['clash_with_yours']);
		expect(c[0]).toMatchObject({ needsYou: true, deadline: at(48) });
		expect(await kinds(cat, s.id)).not.toContain('clash_with_yours');
	});

	it('tells the asked person of a clash, and only the author of a check result', async () => {
		const s = await shop(['Editor', 'Editor', 'Viewer']);
		const [ben, cat, vi] = s.people as [string, string, string];
		await submit(s, ben, COUNTED, 'Twice.', T0);
		const c = await only(s);
		const entry = (type: string): NewEvent => ({
			documentId: s.id,
			organizationId: s.orgId,
			submissionId: c.id,
			type,
			actorLabel: 'Practice checker',
			at: at(1)
		});
		await record(db(), [entry('clash.asked')], () => Promise.resolve());
		expect((await kinds(ben, s.id)).at(-1)).toBe('clash_with_yours');
		expect(await kinds(vi, s.id)).toEqual(['submitted']);

		await record(db(), [entry('change.checked'), entry('suggestion.offered')], () =>
			Promise.resolve()
		);
		expect(await kinds(ben, s.id)).toEqual(['clash_with_yours', 'update']);
		expect(await kinds(cat, s.id)).toEqual(['submitted']);
		expect(await kinds(vi, s.id)).toEqual(['submitted']);
	});

	it('tells readers of a direct change, an owner edit and archiving', async () => {
		const s = await shop(['Editor', 'Viewer'], { gated: false });
		const [ben, vi] = s.people as [string, string];
		await submit(s, ben, COUNTED, 'Twice.', T0);
		expect(await kinds(vi, s.id)).toEqual(['official']);
		expect(await kinds(ben, s.id)).toEqual([]);

		const edited = await ownerEdit(
			db(),
			s.owner,
			s.id,
			{ text: `${COUNTED}4. Go home\n`, baseVersion: 2, reason: 'Added.' },
			at(1)
		);
		expect(edited).toMatchObject({ ok: true });
		expect((await kinds(vi, s.id)).at(-1)).toBe('owner_edit');
		expect((await kinds(ben, s.id)).at(-1)).toBe('owner_edit');
		expect(await kinds(s.owner, s.id)).toEqual(['official']);

		// The viewer may archive here, and is not told of what they did themselves.
		const viewer = (await teamOverview(db(), s.owner, T0))!.roles.find((r) => r.name === 'Viewer')!;
		await updateRole(db(), s.owner, viewer.id, { permissions: ['doc:read', 'doc:delete'] }, T0);
		expect((await archiveDocument(db(), vi, s.id, {}, at(2))).ok).toBe(true);
		expect((await kinds(ben, s.id)).at(-1)).toBe('document');
		expect((await restoreDocument(db(), vi, s.id, {}, at(3))).ok).toBe(true);
		expect(await kinds(ben, s.id)).toEqual(['owner_edit', 'document', 'document']);
		expect(await kinds(vi, s.id)).toEqual(['official', 'owner_edit']);
		expect(await kinds(s.owner, s.id)).toEqual(['official', 'document', 'document']);
	});

	it('tells only those who can read it when a document moves to a department or is shared', async () => {
		const s = await shop(['Editor', 'Viewer'], { gated: false });
		const [ben, vi] = s.people as [string, string];
		const dept = await createDepartment(
			db(),
			s.owner,
			{ name: 'Tills', roleId: await s.roleId('Editor') },
			T0
		);
		if (!dept.ok) throw new Error(dept.problem);
		await setDocumentPlacement(
			db(),
			s.owner,
			s.id,
			{ departmentIds: [dept.departmentId], confirmed: true },
			T0
		);
		// Nobody is in the department: those who lost sight of the document are not told of that.
		expect(await kinds(ben, s.id)).toEqual([]);
		expect(await kinds(vi, s.id)).toEqual([]);

		const shared = await shareDocument(
			db(),
			s.owner,
			s.id,
			{ accountId: vi, roleId: await s.roleId('Viewer') },
			at(1)
		);
		expect(shared.ok).toBe(true);
		expect(await kinds(vi, s.id)).toEqual(['document']);
		expect(await kinds(ben, s.id)).toEqual([]);
		// Withdrawn, they can no longer read it, so they are not told.
		expect((await unshareDocument(db(), s.owner, s.id, vi, at(2))).ok).toBe(true);
		expect(await kinds(vi, s.id)).toEqual(['document']);
	});

	it('writes no notice for a change to a team, or when the entry cannot be written', async () => {
		const s = await shop(['Editor']);
		const before = await db().$count(notice);
		const entries = await db().$count(event);
		await record(
			db(),
			[{ organizationId: s.orgId, type: 'team.renamed', actorLabel: 'Member 1', at: T0 }],
			() => Promise.resolve()
		);
		expect(await db().$count(notice)).toBe(before);
		// A refused entry leaves no notice and no entry; a failed change leaves none either.
		const fine = { documentId: s.id, organizationId: s.orgId, type: 'x', actorLabel: 'A', at: T0 };
		const nowhere = { ...fine, documentId: '00000000-0000-4000-8000-00000000dead' };
		await expect(record(db(), [fine, nowhere], () => Promise.resolve())).rejects.toThrow();
		await expect(
			record(db(), [fine], () => Promise.reject(new Error('no change')))
		).rejects.toThrow('no change');
		expect(await db().$count(notice)).toBe(before);
		expect(await db().$count(event)).toBe(entries + 1);
	});

	it('tells readers, never a person without access, for every kind of entry', async () => {
		const s = await shop(['Editor', 'Viewer']);
		const outsider = await shop(['Viewer']);
		const types = [
			'change.submitted',
			'change.revised',
			'change.out',
			'change.held',
			'change.answered',
			'change.agreed',
			'change.back',
			'change.taken_back',
			'change.silent',
			'change.left_out',
			'section.added',
			'section.edited',
			'section.moved',
			'section.removed',
			'document.created',
			'document.renamed',
			'document.archived',
			'document.restored',
			'document.shared',
			'document.unshared',
			'document.share_changed',
			'document.placed',
			'document.rounds',
			'document.owner_edited',
			'change.checked',
			'clash.found',
			'clash.asked',
			'clash.kept',
			'clash.accepted',
			'clash.combined',
			'clash.dropped',
			'clash.not_a_clash',
			'clash.settled',
			'clash.combine_asked',
			'suggestion.offered',
			'suggestion.taken',
			'suggestion.ignored',
			'brand.new.kind'
		];
		const [ben] = s.people as [string];
		const [me] = await db()
			.select({ label: membership.label })
			.from(membership)
			.where(eq(membership.accountId, ben));
		for (const type of types)
			await record(
				db(),
				[{ documentId: s.id, organizationId: s.orgId, type, actorLabel: me!.label, at: T0 }],
				() => Promise.resolve()
			);
		const rows = await db().select().from(notice).where(eq(notice.documentId, s.id));
		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) {
			expect(KINDS).toContain(row.kind);
			expect(row.needsYou).toBe(needsYou(row.kind as NoticeKind));
		}
		for (const id of [outsider.owner, ...outsider.people])
			expect(rows.some((r) => r.accountId === id)).toBe(false);
		// The actor is told only of the entries that are theirs to act on: never of an owner edit or a rename.
		const own = rows.filter((r) => r.accountId === ben).map((r) => r.eventId);
		const said = await db().select({ id: event.id, type: event.type }).from(event);
		const typesTold = said.filter((e) => own.includes(e.id)).map((e) => e.type);
		expect(typesTold).not.toContain('document.owner_edited');
		expect(typesTold).not.toContain('change.taken_back');
	});

	it('TSK-FAADCB marks a notice not live when its kind moved to the daily summary, never the two that must be live', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [ben, ana] = s.people as [string, string];
		await db()
			.insert(noticeSetting)
			.values([
				{ accountId: ben, kind: 'objected_to_yours', daily: true },
				{ accountId: ana, kind: 'submitted', daily: true }
			]);
		// The database itself refuses to move the two to a summary, or to switch off the first one's email.
		for (const bad of [
			{ accountId: ana, kind: 'needs_answer', daily: true },
			{ accountId: ana, kind: 'clash_with_yours', daily: true },
			{ accountId: ana, kind: 'needs_answer', email: false }
		])
			await expect(db().insert(noticeSetting).values(bad)).rejects.toThrow();

		const heard: string[] = [];
		const stops = [ben, ana].map((id) => listen(id, () => heard.push(id)));
		await submit(s, ben, COUNTED, 'Twice.', T0);
		await new Promise((r) => setTimeout(r, 5));
		// Ana moved "sent in" to the summary: it is not live, and she is asked live all the same.
		expect(await told(ana, s.id)).toMatchObject([
			{ kind: 'submitted', live: false },
			{ kind: 'needs_answer', live: true }
		]);
		expect(heard).toEqual([ana]);
		await say(s, ana, 'object', at(1), 'No.');
		await new Promise((r) => setTimeout(r, 5));
		stops.forEach((stop) => stop());
		expect((await told(ben, s.id))[0]).toMatchObject({ kind: 'objected_to_yours', live: false });
		expect(heard).toEqual([ana]);
	});

	it('TSK-B3DBC5 signals only after the outermost commit, only for live notices, and never on a rollback', async () => {
		const s = await shop(['Editor', 'Viewer'], { gated: false });
		const [ben, vi] = s.people as [string, string];
		const [me] = await db()
			.select({ label: membership.label })
			.from(membership)
			.where(eq(membership.accountId, ben));
		const entry = (type: string): NewEvent => ({
			documentId: s.id,
			organizationId: s.orgId,
			type,
			actorLabel: me!.label,
			at: T0
		});
		const heard: string[] = [];
		const stop = listen(vi, () => heard.push('vi'));
		const later = () => new Promise((resolve) => setTimeout(resolve, 5));
		try {
			// Inside the outer transaction nothing has gone out yet; after its commit, once.
			let during = -1;
			await record(db(), [entry('a')], async (tx) => {
				await record(tx, [entry('b')], () => Promise.resolve());
				await later();
				during = heard.length;
			});
			await later();
			expect(during).toBe(0);
			expect(heard).toEqual(['vi']);

			// The outer change fails after the inner one was written: nobody is told, and nothing is kept.
			const notices = await db().$count(notice);
			await expect(
				record(db(), [entry('c')], async (tx) => {
					await record(tx, [entry('d')], () => Promise.resolve());
					throw new Error('no change');
				})
			).rejects.toThrow('no change');
			await later();
			expect(heard).toEqual(['vi']);
			expect(await db().$count(notice)).toBe(notices);
		} finally {
			stop();
		}
	});
});
