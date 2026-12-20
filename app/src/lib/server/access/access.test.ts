import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { DEMO_ACCOUNT, seedDemoAccount } from '#lib/server/accounts/demo.ts';
import type { Permission } from '#lib/permissions.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { account, document, documentDepartment, documentShare } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { DEMO_DOCUMENT_ID, seedDemo } from '#lib/server/documents/demo.ts';
import {
	addToDepartment,
	createDepartment,
	createInvite,
	createRole,
	createTeam,
	joinWithInvite,
	removeMember,
	setMemberRole,
	teamOverview,
	updateRole
} from '#lib/server/team/index.ts';
import { setDocumentPlacement } from './manage.ts';
import {
	can,
	listDocumentsFor,
	openDocument,
	permissionsOn,
	readableDocumentIds,
	readExample
} from './index.ts';

const T0 = new Date('2026-12-15T09:00:00Z');
const at = (n: number) => new Date(T0.getTime() + n * 1000);
const NONE: Permission[] = [];
const R: Permission[] = ['doc:read'];
const RE: Permission[] = ['doc:read', 'doc:edit'];
const REA: Permission[] = ['doc:read', 'doc:edit', 'doc:approve'];

describe('TSK-D158DB who may do what with a document', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let n = 0;
	let docs = 0;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(opened.db, T0);
	});
	afterAll(() => opened.close());

	const person = async () => {
		const email = `access${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: 'correct horse battery', confirm: 'correct horse battery' },
			T0,
			`a-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	const team = async (name: string) => {
		const owner = await person();
		const made = await createTeam(db(), owner, name, T0);
		if (!made.ok) throw new Error(made.problem);
		const look = async () => (await teamOverview(db(), owner, T0))!;
		const roleId = async (roleName: string) =>
			(await look()).roles.find((r) => r.name === roleName)!.id;
		return { owner, look, roleId, organizationId: made.member.organizationId };
	};
	const join = async (t: Awaited<ReturnType<typeof team>>, roleName: string) => {
		const id = await person();
		const link = await createInvite(db(), t.owner, await t.roleId(roleName), T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), id, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return id;
	};
	const dept = async (t: Awaited<ReturnType<typeof team>>, name: string, roleName: string) => {
		const made = await createDepartment(
			db(),
			t.owner,
			{ name, roleId: await t.roleId(roleName) },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		return made.departmentId;
	};
	/** A document written straight into the table, so no rule of the app stands in the way. */
	const doc = async (organizationId: string | null, title: string) => {
		const [row] = await db()
			.insert(document)
			.values({ title, organizationId, createdAt: at(++docs) })
			.returning({ id: document.id });
		return row!.id;
	};

	/** One team with every kind of person and document, built once. */
	let world: Awaited<ReturnType<typeof build>>;
	async function build() {
		const A = await team('A team');
		const B = await team('B team');
		const made = await createRole(
			db(),
			A.owner,
			{ name: 'Auditor', permissions: ['doc:delete'] },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		const v = await join(A, 'Viewer');
		const e = await join(A, 'Editor');
		const a = await join(A, 'Approver');
		const x = await join(A, 'Viewer');
		await setMemberRole(db(), A.owner, x, made.roleId, T0);
		const r = await join(A, 'Editor');
		const b = await join(B, 'Editor');
		const nobody = await person();
		const hr = await dept(A, 'HR', 'Editor');
		const sales = await dept(A, 'Sales', 'Viewer');
		const lead = await dept(A, 'Leadership', 'Approver');
		const bDept = await dept(B, 'B ops', 'Approver');
		await addToDepartment(db(), A.owner, hr, e, T0);
		await addToDepartment(db(), A.owner, hr, a, T0);
		await addToDepartment(db(), A.owner, sales, a, T0);
		await addToDepartment(db(), A.owner, sales, v, T0);
		await addToDepartment(db(), B.owner, bDept, b, T0);

		const place = async (id: string, ids: string[]) => {
			const done = await setDocumentPlacement(
				db(),
				A.owner,
				id,
				{ departmentIds: ids, confirmed: true },
				T0
			);
			if (!done.ok) throw new Error(done.problem);
		};
		const dTeam = await doc(A.organizationId, 'Whole team');
		const dHR = await doc(A.organizationId, 'HR only');
		await place(dHR, [hr]);
		const dBoth = await doc(A.organizationId, 'HR and Sales');
		await place(dBoth, [hr, sales]);
		const dShared = await doc(A.organizationId, 'Sales, shared with e');
		await place(dShared, [sales]);
		await db()
			.insert(documentShare)
			.values({
				documentId: dShared,
				accountId: e,
				roleId: await A.roleId('Viewer'),
				createdAt: T0
			});
		const dLead = await doc(A.organizationId, 'Leadership');
		await place(dLead, [lead]);
		// A share written straight in, on a document open to the team: grants add up, with the team role.
		const dAddUp = await doc(A.organizationId, 'Add up');
		await db()
			.insert(documentShare)
			.values({
				documentId: dAddUp,
				accountId: x,
				roleId: await A.roleId('Editor'),
				createdAt: T0
			});
		const dB = await doc(B.organizationId, 'B document');

		// The removed member had a team role, then left.
		await removeMember(db(), A.owner, r, T0);
		return {
			A,
			B,
			v,
			e,
			a,
			x,
			r,
			b,
			nobody,
			hr,
			sales,
			lead,
			bDept,
			docs: { dTeam, dHR, dBoth, dShared, dLead, dAddUp, dB },
			authorRoleId: made.roleId,
			order: [dTeam, dHR, dBoth, dShared, dLead, dAddUp, dB]
		};
	}
	beforeAll(async () => {
		world = await build();
	});

	it('gives each person exactly the permissions their team role, departments and shares add up to', async () => {
		const w = world;
		const d = w.docs;
		// [person, document, exact set]
		const table: [string, string, string, Permission[]][] = [
			['owner', w.A.owner, 'dTeam', REA],
			['viewer', w.v, 'dTeam', R],
			['editor', w.e, 'dTeam', RE],
			['approver', w.a, 'dTeam', REA],
			['made role {read, delete}', w.x, 'dTeam', ['doc:read', 'doc:delete']],
			['removed member', w.r, 'dTeam', NONE],
			['another team owner', w.B.owner, 'dTeam', NONE],
			['another team member', w.b, 'dTeam', NONE],
			['no team', w.nobody, 'dTeam', NONE],

			['owner on a placed document: read only', w.A.owner, 'dHR', R],
			['viewer outside HR', w.v, 'dHR', NONE],
			['editor in HR', w.e, 'dHR', RE],
			['approver in HR (team role does not apply)', w.a, 'dHR', RE],
			['made role outside HR', w.x, 'dHR', NONE],
			['removed member', w.r, 'dHR', NONE],

			['owner', w.A.owner, 'dBoth', R],
			['viewer in Sales', w.v, 'dBoth', R],
			['editor in HR', w.e, 'dBoth', RE],
			['approver: HR edit + Sales read', w.a, 'dBoth', RE],
			['made role', w.x, 'dBoth', NONE],

			['owner', w.A.owner, 'dShared', R],
			['viewer in Sales', w.v, 'dShared', R],
			['editor with a Viewer share', w.e, 'dShared', R],
			['approver in Sales', w.a, 'dShared', R],
			['made role', w.x, 'dShared', NONE],

			['owner of a document in an empty department', w.A.owner, 'dLead', R],
			['approver (team role) not in Leadership', w.a, 'dLead', NONE],
			['editor', w.e, 'dLead', NONE],

			[
				'made role {read, delete} + Editor share',
				w.x,
				'dAddUp',
				['doc:read', 'doc:edit', 'doc:delete']
			],
			['editor', w.e, 'dAddUp', RE],

			['B owner on its own whole-team document', w.B.owner, 'dB', REA],
			['B member (Editor team role)', w.b, 'dB', RE],
			['A owner on B document', w.A.owner, 'dB', NONE],
			['A approver on B document', w.a, 'dB', NONE]
		];
		for (const [who, person, name, expected] of table) {
			const id = d[name as keyof typeof d];
			const got = await permissionsOn(db(), person, id);
			expect([who, name, [...got].sort()]).toEqual([who, name, [...expected].sort()]);
			expect(await can(db(), person, id, 'doc:read')).toBe(expected.includes('doc:read'));
			expect(await can(db(), person, id, 'doc:delete')).toBe(expected.includes('doc:delete'));
		}
		// The example belongs to no team: nobody has anything on it.
		for (const person of [w.A.owner, w.v, w.B.owner, w.nobody])
			expect(await permissionsOn(db(), person, DEMO_DOCUMENT_ID)).toEqual(new Set());
		// Not an id, or no such document.
		for (const bad of ['nope', '', "' or 1=1 --", '00000000-0000-4000-8000-00000000dead'])
			expect(await permissionsOn(db(), w.A.owner, bad)).toEqual(new Set());
		expect(await permissionsOn(db(), 'nope', d.dTeam)).toEqual(new Set());
	});

	it('lists leave an archived document out; permissionsOn does not: listed ⇔ readable and not archived', async () => {
		const w = world;
		const archived = w.docs.dTeam;
		await db().update(document).set({ archivedAt: T0 }).where(eq(document.id, archived));
		try {
			for (const person of [w.A.owner, w.v, w.e, w.a, w.x, w.r, w.B.owner, w.b, w.nobody]) {
				const listed: string[] = [];
				for (const id of w.order) {
					if (id !== archived && (await permissionsOn(db(), person, id)).has('doc:read'))
						listed.push(id);
				}
				expect(await readableDocumentIds(db(), person)).toEqual(listed);
			}
			// Still readable, so it can still be brought back.
			expect((await permissionsOn(db(), w.e, archived)).has('doc:read')).toBe(true);
			expect(await can(db(), w.e, archived, 'doc:read')).toBe(true);
			expect((await listDocumentsFor(db(), w.e)).map((d) => d.id)).not.toContain(archived);
		} finally {
			await db().update(document).set({ archivedAt: null }).where(eq(document.id, archived));
		}
	});

	it('readableDocumentIds is every document whose permissionsOn holds doc:read, oldest first', async () => {
		const w = world;
		const everyone = [w.A.owner, w.v, w.e, w.a, w.x, w.r, w.B.owner, w.b, w.nobody];
		for (const person of everyone) {
			const readable: string[] = [];
			for (const id of w.order) {
				if ((await permissionsOn(db(), person, id)).has('doc:read')) readable.push(id);
			}
			expect(await readableDocumentIds(db(), person)).toEqual(readable);
		}
		expect(await readableDocumentIds(db(), w.nobody)).toEqual([]);
		expect(await readableDocumentIds(db(), 'nope')).toEqual([]);
		expect(await readableDocumentIds(db(), w.e)).toEqual([
			w.docs.dTeam,
			w.docs.dHR,
			w.docs.dBoth,
			w.docs.dShared,
			w.docs.dAddUp
		]);
	});

	it('a role change or a new team role shows on the next call', async () => {
		const w = await build();
		const id = w.docs.dTeam;
		expect(await permissionsOn(db(), w.x, id)).toEqual(new Set(['doc:read', 'doc:delete']));
		expect(
			await updateRole(db(), w.A.owner, w.authorRoleId, { permissions: ['doc:approve'] }, T0)
		).toEqual({ ok: true });
		expect(await permissionsOn(db(), w.x, id)).toEqual(new Set(R.concat('doc:approve')));
		const viewerId = await w.A.roleId('Viewer');
		await setMemberRole(db(), w.A.owner, w.x, viewerId, T0);
		expect(await permissionsOn(db(), w.x, id)).toEqual(new Set(R));
		await setMemberRole(db(), w.A.owner, w.x, await w.A.roleId('Approver'), T0);
		expect(await permissionsOn(db(), w.x, id)).toEqual(new Set(REA));
		await removeMember(db(), w.A.owner, w.x, T0);
		expect(await permissionsOn(db(), w.x, id)).toEqual(new Set());
	});

	it('placement and share rows written straight in across teams grant nothing', async () => {
		const w = world;
		const stray = await doc(w.A.organizationId, 'Stray placement');
		// A document of team A placed in a department of team B: B's member b gets nothing.
		await db().insert(documentDepartment).values({ documentId: stray, departmentId: w.bDept });
		expect(await permissionsOn(db(), w.b, stray)).toEqual(new Set());
		expect(await readableDocumentIds(db(), w.b)).not.toContain(stray);
		// A document of team B placed in A's HR, and shared with an A member: nothing for A's people.
		await db().insert(documentDepartment).values({ documentId: w.docs.dB, departmentId: w.hr });
		await db()
			.insert(documentShare)
			.values({
				documentId: w.docs.dB,
				accountId: w.e,
				roleId: await w.A.roleId('Approver'),
				createdAt: T0
			});
		expect(await permissionsOn(db(), w.e, w.docs.dB)).toEqual(new Set());
		expect(await permissionsOn(db(), w.A.owner, w.docs.dB)).toEqual(new Set());
		// A share of an A document with B's member and B's role.
		await db()
			.insert(documentShare)
			.values({
				documentId: w.docs.dHR,
				accountId: w.b,
				roleId: (await teamOverview(db(), w.B.owner, T0))!.roles[0]!.id,
				createdAt: T0
			});
		expect(await permissionsOn(db(), w.b, w.docs.dHR)).toEqual(new Set());
		// A share with a member of A, but a role of B: the role of another team gives nothing.
		await db()
			.insert(documentShare)
			.values({
				documentId: w.docs.dLead,
				accountId: w.v,
				roleId: (await teamOverview(db(), w.B.owner, T0))!.roles[2]!.id,
				createdAt: T0
			});
		expect(await permissionsOn(db(), w.v, w.docs.dLead)).toEqual(new Set());
		// A share row for a removed member grants nothing.
		await db()
			.insert(documentShare)
			.values({
				documentId: w.docs.dHR,
				accountId: w.r,
				roleId: await w.A.roleId('Approver'),
				createdAt: T0
			});
		expect(await permissionsOn(db(), w.r, w.docs.dHR)).toEqual(new Set());
		expect(await readableDocumentIds(db(), w.r)).toEqual([]);
	});

	it('openDocument answers the same null for every document a person may not open', async () => {
		const w = await build();
		const nulls = [
			await openDocument(db(), w.v, 'nope'),
			await openDocument(db(), w.v, ''),
			await openDocument(db(), w.v, "' or 1=1 --"),
			await openDocument(db(), w.v, '00000000-0000-4000-8000-00000000dead'),
			await openDocument(db(), w.v, w.docs.dHR), // unreadable
			await openDocument(db(), w.v, w.docs.dB), // another team's
			await openDocument(db(), w.v, DEMO_DOCUMENT_ID), // team-less
			await openDocument(db(), w.nobody, w.docs.dTeam),
			await openDocument(db(), w.r, w.docs.dTeam)
		];
		for (const result of nulls) expect(result).toBeNull();
	});

	it('openDocument shows the document, the permissions and who reaches it', async () => {
		const w = await build();
		const page = (await openDocument(db(), w.e, w.docs.dShared))!;
		expect(page.document.title).toBe('Sales, shared with e');
		expect(page.permissions).toEqual(R);
		expect(page.reach.scope).toBe('departments');
		expect(page.reach.departments.map((x) => [x.name, x.roleName])).toEqual([['Sales', 'Viewer']]);
		// A member sees labels, never an email, and no forms.
		expect(page.reach.manage).toBeNull();
		expect(JSON.stringify(page.reach)).not.toContain('@');
		expect(page.reach.shares.map((s) => [s.accountId, s.roleName])).toEqual([[w.e, 'Viewer']]);
		const names = page.reach.people.map((p) => p.name);
		expect(names[0]).toBe('Member 1');
		expect(page.reach.people[0]).toMatchObject({
			isOwner: true,
			permissions: R,
			via: ['Team owner']
		});
		const me = page.reach.people.find((p) => p.you)!;
		expect(me).toMatchObject({ accountId: w.e, permissions: R, via: ['Shared: Viewer'] });
		// Everyone who can read it, and nobody who cannot.
		expect(page.reach.people.map((p) => p.accountId).sort()).toEqual(
			[w.A.owner, w.v, w.e, w.a].sort()
		);
		expect(page.reach.people.find((p) => p.accountId === w.a)?.via).toEqual(['Sales: Viewer']);

		// The owner sees emails and the forms.
		const mine = (await openDocument(db(), w.A.owner, w.docs.dShared))!;
		expect(mine.permissions).toEqual(R);
		expect(mine.reach.people[0]).toMatchObject({ you: true, isOwner: true });
		expect(mine.reach.people[0]!.name).toContain('@');
		expect(mine.reach.manage?.departments.filter((x) => x.placed).map((x) => x.name)).toEqual([
			'Sales'
		]);
		expect(mine.reach.manage?.roles.map((r) => r.name)).toEqual([
			'Viewer',
			'Editor',
			'Approver',
			'Auditor'
		]);
		// Shareable: members other than the owner (who reads it already), in none of its departments and
		// without a share.
		expect(mine.reach.manage?.shareable.map((s) => s.accountId).sort()).toEqual([w.x].sort());

		const team = (await openDocument(db(), w.v, w.docs.dTeam))!;
		expect(team.reach.scope).toBe('team');
		expect(team.reach.departments).toEqual([]);
		const ownerOnTeam = (await openDocument(db(), w.A.owner, w.docs.dTeam))!;
		expect(ownerOnTeam.reach.manage?.shareable).toEqual([]);
		expect(ownerOnTeam.permissions).toEqual(REA);
		expect(ownerOnTeam.reach.people.find((p) => p.accountId === w.A.owner)?.via).toEqual([
			'Team role: Approver',
			'Team owner'
		]);
	});

	it('readExample gives the example only while it belongs to no team', async () => {
		const own = await openLocal('memory://');
		try {
			await seedDemo(own.db, T0);
			expect((await readExample(own.db))?.id).toBe(DEMO_DOCUMENT_ID);
			expect((await readExample(own.db))?.html).toContain('<h2>Before the first day</h2>');
			const t = await createAccount(
				own.db,
				{
					email: 'ex@example.com',
					password: 'correct horse battery',
					confirm: 'correct horse battery'
				},
				T0,
				'ex'
			);
			if (!t.ok) throw new Error();
			const made = await createTeam(own.db, t.account.id, 'Mine', T0);
			if (!made.ok) throw new Error();
			await own.db
				.update(document)
				.set({ organizationId: made.member.organizationId })
				.where(eq(document.id, DEMO_DOCUMENT_ID));
			expect(await readExample(own.db)).toBeNull();
			expect(await readExample((await openLocal('memory://')).db)).toBeNull();
		} finally {
			await own.close();
		}
	});

	it('lists, on a seeded database, exactly the titles each demo account may read', async () => {
		const own = await openLocal('memory://');
		try {
			await seedDemo(own.db, T0);
			await seedDemoAccount(own.db, T0);
			const titles = async (email: string) => {
				const [row] = await own.db.select().from(account).where(eq(account.email, email));
				return (await listDocumentsFor(own.db, row!.id)).map((d) => d.title);
			};
			// Newest change first. The December line and the lapsed steps were asked about when seeding, so
			// Visitor sign-in and Board meeting notes lead.
			const all = [
				'Visitor sign-in',
				'Board meeting notes',
				'Customer promises',
				'New starter checklist',
				'Day one handover',
				'Equipment loans',
				'Parking',
				'Holiday requests',
				'Price list',
				'Expense claims',
				'Office opening hours',
				'Discount approvals'
			];
			expect(await titles(DEMO_ACCOUNT.email)).toEqual(all);
			expect(await titles('viewer@kairan.test')).toEqual([
				'Price list',
				'Expense claims',
				'Office opening hours',
				'Discount approvals'
			]);
			expect(await titles('editor@kairan.test')).toEqual([
				'Visitor sign-in',
				'Customer promises',
				'New starter checklist',
				'Day one handover',
				'Equipment loans',
				'Parking',
				'Holiday requests',
				'Expense claims',
				'Office opening hours',
				'Discount approvals'
			]);
			// Fay is only in HR: no Onboarding, Sales or Leadership document, and none the approvers alone reach.
			expect(await titles('fay@kairan.test')).toEqual([
				'Visitor sign-in',
				'Customer promises',
				'New starter checklist',
				'Equipment loans',
				'Parking',
				'Holiday requests',
				'Expense claims',
				'Office opening hours'
			]);
			expect(await titles('approver@kairan.test')).toEqual([
				'Visitor sign-in',
				'Customer promises',
				'New starter checklist',
				'Day one handover',
				'Equipment loans',
				'Parking',
				'Holiday requests',
				'Price list',
				'Expense claims',
				'Office opening hours',
				'Discount approvals'
			]);
			expect(await titles('other@kairan.test')).toEqual(['Other team checklist']);
			const [lister] = await own.db
				.select()
				.from(account)
				.where(eq(account.email, 'demo@kairan.test'));
			const listed = await listDocumentsFor(own.db, lister!.id);
			expect(listed.every((d) => d.id !== DEMO_DOCUMENT_ID)).toBe(true);
			expect(listed.find((d) => d.title === 'New starter checklist')).toMatchObject({ steps: 16 });
			expect(await listDocumentsFor(own.db, 'nope')).toEqual([]);
		} finally {
			await own.close();
		}
	});
});
