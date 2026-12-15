import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { document, documentDepartment, documentShare, event } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { DEMO_DOCUMENT_ID, seedDemo } from '#lib/server/documents/demo.ts';
import {
	addToDepartment,
	createDepartment,
	createInvite,
	createTeam,
	joinWithInvite,
	removeMember,
	teamOverview
} from '#lib/server/team/index.ts';
import { permissionsOn } from './index.ts';
import { setDocumentPlacement, shareDocument, unshareDocument } from './manage.ts';

const T0 = new Date('2026-12-15T09:00:00Z');
const OWNER_ONLY = { ok: false, problem: 'Only the team owner can do that.' };
const NOT_FOUND = { ok: false, problem: 'That could not be found in your team.' };

describe('TSK-C28F1A placing and sharing documents', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let n = 0;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(opened.db, T0);
	});
	afterAll(() => opened.close());

	const person = async () => {
		const email = `manage${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: 'correct horse battery', confirm: 'correct horse battery' },
			T0,
			`m-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	const team = async (name: string) => {
		const owner = await person();
		const made = await createTeam(db(), owner, name, T0);
		if (!made.ok) throw new Error(made.problem);
		const roleId = async (roleName: string) =>
			(await teamOverview(db(), owner, T0))!.roles.find((r) => r.name === roleName)!.id;
		return { owner, roleId, organizationId: made.member.organizationId };
	};
	type Team = Awaited<ReturnType<typeof team>>;
	const join = async (t: Team, roleName: string) => {
		const id = await person();
		const link = await createInvite(db(), t.owner, await t.roleId(roleName), T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), id, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return id;
	};
	const dept = async (t: Team, name: string, roleName = 'Editor') => {
		const made = await createDepartment(
			db(),
			t.owner,
			{ name, roleId: await t.roleId(roleName) },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		return made.departmentId;
	};
	const doc = async (t: Team, title = 'A document') => {
		const [row] = await db()
			.insert(document)
			.values({ title, organizationId: t.organizationId, createdAt: T0 })
			.returning({ id: document.id });
		return row!.id;
	};
	const log = (organizationId: string) =>
		db()
			.select()
			.from(event)
			.where(and(eq(event.organizationId, organizationId), like(event.type, 'document.%')))
			.orderBy(event.id);
	const place = (t: Team, id: string, departmentIds: string[], confirmed = true) =>
		setDocumentPlacement(db(), t.owner, id, { departmentIds, confirmed }, T0);

	/** Team A with a viewer, an editor, a HR and a Sales department, and two documents. */
	const world = async () => {
		const A = await team('A');
		const B = await team('B');
		const v = await join(A, 'Viewer');
		const e = await join(A, 'Editor');
		const hr = await dept(A, 'HR');
		const sales = await dept(A, 'Sales', 'Viewer');
		await addToDepartment(db(), A.owner, hr, e, T0);
		return {
			A,
			B,
			v,
			e,
			hr,
			sales,
			d: await doc(A),
			bDoc: await doc(B),
			bDept: await dept(B, 'Ops')
		};
	};

	it('only the owner of the document’s team may place or share; other ids are "not found"', async () => {
		const w = await world();
		const outsider = await person();
		for (const actor of [w.v, w.e, outsider]) {
			expect(await place(w.A, w.d, [w.hr])).toMatchObject({ ok: true }); // the owner is fine
			expect(
				await setDocumentPlacement(db(), actor, w.d, { departmentIds: [], confirmed: true }, T0)
			).toEqual(OWNER_ONLY);
			expect(
				await shareDocument(
					db(),
					actor,
					w.d,
					{ accountId: w.v, roleId: await w.A.roleId('Viewer') },
					T0
				)
			).toEqual(OWNER_ONLY);
			expect(await unshareDocument(db(), actor, w.d, w.v, T0)).toEqual(OWNER_ONLY);
		}
		// Another team's owner: documents and departments of team A are "not found", and the reverse.
		const viewer = await w.A.roleId('Viewer');
		expect(await place(w.B, w.d, [w.bDept])).toEqual(NOT_FOUND);
		expect(await place(w.A, w.bDoc, [w.hr])).toEqual(NOT_FOUND);
		expect(await place(w.A, w.d, [w.bDept])).toEqual(NOT_FOUND);
		expect(await place(w.A, DEMO_DOCUMENT_ID, [w.hr])).toEqual(NOT_FOUND);
		expect(await place(w.A, 'nope', [])).toEqual(NOT_FOUND);
		expect(
			await shareDocument(db(), w.B.owner, w.d, { accountId: w.v, roleId: viewer }, T0)
		).toEqual(NOT_FOUND);
		expect(await unshareDocument(db(), w.B.owner, w.d, w.v, T0)).toEqual(NOT_FOUND);
		expect(
			await shareDocument(db(), w.A.owner, w.bDoc, { accountId: w.v, roleId: viewer }, T0)
		).toEqual(NOT_FOUND);
		expect(
			await shareDocument(db(), w.A.owner, DEMO_DOCUMENT_ID, { accountId: w.v, roleId: viewer }, T0)
		).toEqual(NOT_FOUND);
		expect(await place(w.A, w.d, [w.hr, 'nope'])).toEqual(NOT_FOUND);
	});

	it('narrowing and opening are refused with `confirm` until confirmed; moving needs none', async () => {
		const w = await world();
		const before = (await log(w.A.organizationId)).length;
		// Whole team -> HR narrows.
		const asked = await place(w.A, w.d, [w.hr], false);
		expect(asked).toMatchObject({ ok: false, confirm: 'narrows' });
		expect(asked.ok === false && asked.problem).toContain('1 person will no longer see it');
		expect(await permissionsOn(db(), w.v, w.d)).toEqual(new Set(['doc:read']));
		expect((await log(w.A.organizationId)).length).toBe(before);
		expect(await place(w.A, w.d, [w.hr])).toEqual({ ok: true, effect: 'narrows' });
		expect(await permissionsOn(db(), w.v, w.d)).toEqual(new Set());
		// The same set again, in any order, with repeats: nothing to do, nothing written.
		const written = (await log(w.A.organizationId)).length;
		expect(await place(w.A, w.d, [w.hr, w.hr], false)).toEqual({ ok: true, effect: 'none' });
		expect((await log(w.A.organizationId)).length).toBe(written);
		// HR -> Sales moves, and needs no confirmation; HR + Sales is a move as well.
		await addToDepartment(db(), w.A.owner, w.sales, w.v, T0);
		expect(await place(w.A, w.d, [w.sales], false)).toEqual({ ok: true, effect: 'moves' });
		expect(await permissionsOn(db(), w.v, w.d)).toEqual(new Set(['doc:read']));
		expect(await place(w.A, w.d, [w.sales, w.hr], false)).toEqual({ ok: true, effect: 'moves' });
		// Departments -> whole team opens.
		expect(await place(w.A, w.d, [], false)).toMatchObject({ ok: false, confirm: 'opens' });
		expect(await place(w.A, w.d, [])).toEqual({ ok: true, effect: 'opens' });
		expect((await log(w.A.organizationId)).map((e) => [e.type, e.before, e.after])).toEqual([
			['document.placed', 'Whole team', 'HR'],
			['document.placed', 'HR', 'Sales'],
			['document.placed', 'Sales', 'HR, Sales'],
			['document.placed', 'HR, Sales', 'Whole team']
		]);
	});

	it('opening a document withdraws its shares in the same change, with one entry each', async () => {
		const w = await world();
		await place(w.A, w.d, [w.sales]);
		const viewer = await w.A.roleId('Viewer');
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.e, roleId: viewer }, T0)
		).toEqual({
			ok: true
		});
		expect(await permissionsOn(db(), w.e, w.d)).toEqual(new Set(['doc:read']));
		const asked = await place(w.A, w.d, [], false);
		expect(asked).toMatchObject({ ok: false, confirm: 'opens' });
		expect(asked.ok === false && asked.problem).toContain('1 direct share');
		expect(await db().$count(documentShare, eq(documentShare.documentId, w.d))).toBe(1);
		expect(await place(w.A, w.d, [])).toEqual({ ok: true, effect: 'opens' });
		expect(await db().$count(documentShare, eq(documentShare.documentId, w.d))).toBe(0);
		const entries = await log(w.A.organizationId);
		expect(entries.map((x) => x.type)).toEqual([
			'document.placed',
			'document.shared',
			'document.placed',
			'document.unshared'
		]);
		expect(entries.at(-1)).toMatchObject({ before: 'Member 3: Viewer', after: null });
	});

	it('shares need a placed document and a member outside its departments, any team role', async () => {
		const w = await world();
		const viewer = await w.A.roleId('Viewer');
		const approver = await w.A.roleId('Approver');
		// In no department: open to the whole team already.
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.v, roleId: viewer }, T0)
		).toEqual({
			ok: false,
			problem: 'It is open to the whole team already.'
		});
		await place(w.A, w.d, [w.hr]);
		// A member of one of its departments, a stranger, a person of another team, a role of another team.
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.e, roleId: viewer }, T0)
		).toMatchObject({
			ok: false,
			problem: expect.stringContaining('HR') as string
		});
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: await person(), roleId: viewer }, T0)
		).toEqual(NOT_FOUND);
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.B.owner, roleId: viewer }, T0)
		).toEqual(NOT_FOUND);
		expect(
			await shareDocument(
				db(),
				w.A.owner,
				w.d,
				{ accountId: w.v, roleId: await w.B.roleId('Viewer') },
				T0
			)
		).toEqual(NOT_FOUND);
		expect(await db().$count(documentShare)).toBe(0);

		// A Viewer share gives read; sharing again with the same role changes nothing and writes nothing.
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.v, roleId: viewer }, T0)
		).toEqual({
			ok: true
		});
		expect(await permissionsOn(db(), w.v, w.d)).toEqual(new Set(['doc:read']));
		const entries = (await log(w.A.organizationId)).length;
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.v, roleId: viewer }, T0)
		).toEqual({
			ok: true
		});
		expect((await log(w.A.organizationId)).length).toBe(entries);
		// Another role changes it.
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.v, roleId: approver }, T0)
		).toEqual({ ok: true });
		expect(await permissionsOn(db(), w.v, w.d)).toEqual(
			new Set(['doc:read', 'doc:edit', 'doc:approve'])
		);
		expect(await db().$count(documentShare, eq(documentShare.documentId, w.d))).toBe(1);
		const last = (await log(w.A.organizationId)).at(-1)!;
		expect(last).toMatchObject({
			type: 'document.share_changed',
			before: 'Member 2: Viewer',
			after: 'Member 2: Approver'
		});
		// Withdrawing: once with an entry, again with nothing to do.
		expect(await unshareDocument(db(), w.A.owner, w.d, w.v, T0)).toEqual({ ok: true });
		expect(await permissionsOn(db(), w.v, w.d)).toEqual(new Set());
		const after = (await log(w.A.organizationId)).length;
		expect((await log(w.A.organizationId)).at(-1)).toMatchObject({
			type: 'document.unshared',
			before: 'Member 2: Approver'
		});
		expect(await unshareDocument(db(), w.A.owner, w.d, w.v, T0)).toEqual({ ok: true });
		expect((await log(w.A.organizationId)).length).toBe(after);
	});

	it('a person removed at the same moment gets no share', async () => {
		const w = await world();
		await place(w.A, w.d, [w.hr]);
		const viewer = await w.A.roleId('Viewer');
		// Removed first: refused, and no row.
		await removeMember(db(), w.A.owner, w.v, T0);
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.v, roleId: viewer }, T0)
		).toEqual(NOT_FOUND);
		expect(await db().$count(documentShare)).toBe(0);
		// Both at once: whichever order they land in, no share outlives the membership.
		const p = await join(w.A, 'Viewer');
		const [shared, removed] = await Promise.all([
			shareDocument(db(), w.A.owner, w.d, { accountId: p, roleId: viewer }, T0),
			removeMember(db(), w.A.owner, p, T0)
		]);
		expect(removed).toEqual({ ok: true });
		expect(shared.ok || shared.problem !== '').toBe(true);
		expect(await db().$count(documentShare, eq(documentShare.accountId, p))).toBe(0);
		expect(await permissionsOn(db(), p, w.d)).toEqual(new Set());
	});

	it('every change writes entries with both ids and a label, never an email; refusals write nothing', async () => {
		const w = await world();
		const viewer = await w.A.roleId('Viewer');
		const refusals = [
			await place(w.B, w.d, []),
			await place(w.A, w.d, [w.hr], false),
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.v, roleId: viewer }, T0),
			await shareDocument(db(), w.v, w.d, { accountId: w.v, roleId: viewer }, T0)
		];
		for (const r of refusals) expect(r).toMatchObject({ ok: false });
		const events = async () => (await db().select().from(event)).length;
		const start = await events();
		expect(await place(w.A, w.d, [w.hr, w.sales])).toMatchObject({ ok: true });
		await shareDocument(db(), w.A.owner, w.d, { accountId: w.v, roleId: viewer }, T0); // v is in none
		expect((await events()) - start).toBeGreaterThan(0);
		// v is in no department: the share works.
		const entries = await log(w.A.organizationId);
		expect(entries.length).toBeGreaterThanOrEqual(2);
		for (const e of entries) {
			expect(e.documentId).toBe(w.d);
			expect(e.organizationId).toBe(w.A.organizationId);
			expect(e.actorLabel).toBe('Member 1');
			expect(JSON.stringify(e)).not.toContain('@');
		}
		// After refusals, still no change in the count.
		const settled = await events();
		await place(w.B, w.d, []);
		await shareDocument(db(), w.A.owner, w.d, { accountId: w.v, roleId: viewer }, T0);
		expect(await events()).toBe(settled);
	});

	it('the owner cannot be given a share: the team read is theirs already, editing comes from a department', async () => {
		const w = await world();
		await place(w.A, w.d, [w.hr]);
		const approver = await w.A.roleId('Approver');
		const before = (await log(w.A.organizationId)).length;
		expect(
			await shareDocument(db(), w.A.owner, w.d, { accountId: w.A.owner, roleId: approver }, T0)
		).toEqual({
			ok: false,
			problem:
				'You can read every document in the team already. To edit this one, add yourself to one of its departments.'
		});
		expect(await db().$count(documentShare, eq(documentShare.documentId, w.d))).toBe(0);
		expect((await log(w.A.organizationId)).length).toBe(before);
	});

	it('two placements at once: the second is told the document changed and writes nothing; "before" is never stale', async () => {
		const w = await world();
		// Both read "whole team" before either writes. The lock lets one in; the other re-reads and stops.
		// (PGlite has one connection, so how the two interleave is not forced: the invariants below hold either way.)
		const results = await Promise.all([place(w.A, w.d, [w.hr]), place(w.A, w.d, [w.sales])]);
		const stopped = results.filter((r) => !r.ok);
		for (const r of stopped)
			expect(r).toEqual({
				ok: false,
				problem: 'This document was changed just now. Look again, then save.'
			});
		const entries = await log(w.A.organizationId);
		expect(entries.length).toBe(results.filter((r) => r.ok).length);
		// Each entry's "before" is what the document held when it was written: a chain with no gap.
		let held = 'Whole team';
		for (const e of entries) {
			expect(e.before).toBe(held);
			held = e.after!;
		}
		const rows = await db()
			.select()
			.from(documentDepartment)
			.where(eq(documentDepartment.documentId, w.d));
		expect(rows.length).toBe(1);
		// Sequentially, a stale view is simply the new "before".
		expect(await place(w.A, w.d, [w.hr, w.sales])).toMatchObject({ ok: true, effect: 'moves' });
		expect((await log(w.A.organizationId)).at(-1)!.before).toBe(held);
	});

	it('a share and an opening at once leave no share on a whole-team document', async () => {
		const w = await world();
		await place(w.A, w.d, [w.sales]);
		const viewer = await w.A.roleId('Viewer');
		await Promise.all([
			shareDocument(db(), w.A.owner, w.d, { accountId: w.e, roleId: viewer }, T0),
			place(w.A, w.d, [])
		]);
		expect(await db().$count(documentShare, eq(documentShare.documentId, w.d))).toBe(0);
	});
});
