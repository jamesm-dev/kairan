import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { previewReach } from '#lib/access/reach.ts';
import { openDocument, permissionsOn } from '#lib/server/access/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import {
	documentDepartment,
	documentShare,
	event,
	invite,
	membership
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import {
	NOT_FOUND,
	addToDepartment,
	createDepartment,
	createInvite,
	createRole,
	createTeam,
	joinWithInvite,
	previewInvite,
	teamOverview,
	updateRole
} from '#lib/server/team/index.ts';
import { createDocument, createPlaces, type CreateInput } from './index.ts';

const T0 = new Date('2026-12-16T09:00:00Z');
const OPEN_TO_TEAM = 'It is open to the whole team already: everyone in the team can read it.';

describe('ADR-0016 TSK-E6F211 TSK-86B440 TSK-93C9D3 TSK-AEF7EF choosing who sees a new document', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let n = 0;
	let tick = 0;
	const at = () => new Date(T0.getTime() + ++tick * 1000);

	const account = async (email = `create${++n}@example.com`) => {
		const made = await createAccount(
			db(),
			{ email, password: 'correct horse battery', confirm: 'correct horse battery' },
			T0,
			`c-${++n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	const team = async (name: string) => {
		const owner = await account();
		const made = await createTeam(db(), owner, name, T0);
		if (!made.ok) throw new Error(made.problem);
		const roleId = async (roleName: string) =>
			(await teamOverview(db(), owner, T0))!.roles.find((r) => r.name === roleName)!.id;
		return { owner, roleId };
	};
	type Team = Awaited<ReturnType<typeof team>>;
	const join = async (t: Team, roleName: string) => {
		const id = await account();
		const link = await createInvite(db(), t.owner, await t.roleId(roleName), T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), id, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return id;
	};
	const dept = async (t: Team, name: string, roleId: string) => {
		const made = await createDepartment(db(), t.owner, { name, roleId }, T0);
		if (!made.ok) throw new Error(made.problem);
		return made.departmentId;
	};
	const labelOf = async (accountId: string) =>
		(
			await db()
				.select({ label: membership.label })
				.from(membership)
				.where(eq(membership.accountId, accountId))
		)[0]!.label;
	const entries = (id: string) =>
		db()
			.select({ type: event.type, after: event.after, actorLabel: event.actorLabel })
			.from(event)
			.where(eq(event.documentId, id))
			.orderBy(asc(event.id));
	const refused = (answer: { ok: boolean }, words?: unknown) => {
		expect(answer.ok).toBe(false);
		if (words !== undefined) expect(answer).toMatchObject({ problem: words });
	};
	const input = (title: string, rest: Partial<CreateInput> = {}): CreateInput => ({
		title,
		text: '1. One step\n',
		departmentIds: [],
		...rest
	});

	let w: Awaited<ReturnType<typeof build>>;
	async function build() {
		const A = await team('Create A');
		const B = await team('Create B');
		const e = await join(A, 'Editor');
		const v = await join(A, 'Viewer');
		const x = await join(A, 'Editor');
		const hr = await dept(A, 'HR', await A.roleId('Editor'));
		const sales = await dept(A, 'Sales', await A.roleId('Editor'));
		await addToDepartment(db(), A.owner, hr, e, T0);
		await addToDepartment(db(), A.owner, sales, e, T0);
		await addToDepartment(db(), A.owner, hr, v, T0);
		const b = await join(B, 'Editor');
		return { A, B, e, v, x, b, hr, sales };
	}
	beforeAll(async () => {
		opened = await openLocal('memory://');
		w = await build();
	});
	afterAll(() => opened.close());

	it('createPlaces names people by label for members and by email for the owner, and shows only choosable departments', async () => {
		const forEditor = await createPlaces(db(), w.e);
		expect(forEditor.isOwner).toBe(false);
		expect(forEditor.roles.map((r) => r.name)).toEqual(['Viewer', 'Editor']);
		// Everyone, themselves too, so the drawer can list who will see it; they share with the others.
		expect(forEditor.people.filter((p) => p.you).map((p) => p.accountId)).toEqual([w.e]);
		expect(forEditor.people.map((p) => p.accountId).sort()).toEqual(
			[w.A.owner, w.e, w.v, w.x].sort()
		);
		const v = forEditor.people.find((p) => p.accountId === w.v)!;
		expect(v.name).toBe(await labelOf(w.v));
		expect(v.departmentIds).toEqual([w.hr]);
		// Nobody from the other team.
		expect(forEditor.people.some((p) => p.accountId === w.b)).toBe(false);

		const forOwner = await createPlaces(db(), w.A.owner);
		expect(forOwner.isOwner).toBe(true);
		expect(forOwner.people.find((p) => p.accountId === w.v)!.name).toMatch(/@example\.com$/);
		expect(forOwner.departments.map((d) => d.id)).toEqual([w.hr, w.sales]);
	});

	it('a document in several departments is placed in each, with an entry each', async () => {
		const made = await createDocument(
			db(),
			w.e,
			input('In two departments', { departmentIds: [w.hr, w.sales, w.hr] }),
			at()
		);
		if (!made.ok) throw new Error(made.problem);
		const rows = await db()
			.select({ departmentId: documentDepartment.departmentId })
			.from(documentDepartment)
			.where(eq(documentDepartment.documentId, made.id));
		expect(rows.map((r) => r.departmentId).sort()).toEqual([w.hr, w.sales].sort());
		const placed = (await entries(made.id)).filter((e) => e.type === 'document.placed');
		expect(placed.map((e) => e.after).sort()).toEqual(['HR', 'Sales']);
		// Someone in neither cannot read it.
		expect((await permissionsOn(db(), w.x, made.id)).has('doc:read')).toBe(false);
	});

	it('the creator shares it with people outside its departments, recorded by label', async () => {
		const made = await createDocument(
			db(),
			w.e,
			input('Shared at birth', {
				departmentIds: [w.hr],
				shares: [{ accountId: w.x, roleId: await w.A.roleId('Editor') }]
			}),
			at()
		);
		if (!made.ok) throw new Error(made.problem);
		expect([...(await permissionsOn(db(), w.x, made.id))].sort()).toEqual(
			['doc:edit', 'doc:read'].sort()
		);
		const shared = (await entries(made.id)).filter((e) => e.type === 'document.shared');
		expect(shared).toEqual([
			{
				type: 'document.shared',
				after: `${await labelOf(w.x)}: Editor`,
				actorLabel: await labelOf(w.e)
			}
		]);
	});

	it('refuses shares it cannot make, writing nothing', async () => {
		const editor = await w.A.roleId('Editor');
		const approver = await w.A.roleId('Approver');
		const before = await db().$count(documentShare);
		refused(
			await createDocument(
				db(),
				w.e,
				input('No shares on the whole team', { shares: [{ accountId: w.x, roleId: editor }] }),
				at()
			),
			OPEN_TO_TEAM
		);
		refused(
			await createDocument(
				db(),
				w.e,
				input('Already inside', {
					departmentIds: [w.hr],
					shares: [{ accountId: w.v, roleId: editor }]
				}),
				at()
			),
			expect.stringContaining('is in HR, which already holds this document')
		);
		for (const share of [
			{ accountId: w.b, roleId: editor }, // another team's member
			{ accountId: w.e, roleId: editor }, // themselves
			{ accountId: w.x, roleId: approver }, // not a role a creator gives
			{ accountId: w.x, roleId: 'nope' }
		])
			refused(
				await createDocument(
					db(),
					w.e,
					input(`Refused ${++tick}`, { departmentIds: [w.hr], shares: [share] }),
					at()
				),
				NOT_FOUND
			);
		refused(
			await createDocument(
				db(),
				w.e,
				input('Twice', {
					departmentIds: [w.hr],
					shares: [
						{ accountId: w.x, roleId: editor },
						{ accountId: w.x, roleId: await w.A.roleId('Viewer') }
					]
				}),
				at()
			),
			expect.stringContaining('listed twice')
		);
		expect(await db().$count(documentShare)).toBe(before);
	});

	it('a creator never hands out a permission they do not hold; the team owner may', async () => {
		const C = await team('Create C');
		const writer = await createRole(
			db(),
			C.owner,
			{ name: 'Writer', permissions: ['doc:read', 'doc:edit'] },
			T0
		);
		if (!writer.ok) throw new Error(writer.problem);
		const desk = await dept(C, 'Desk', writer.roleId);
		const c = await join(C, 'Viewer');
		const other = await join(C, 'Viewer');
		await addToDepartment(db(), C.owner, desk, c, T0);
		// The team gives its built-in Editor more than writing.
		const editor = await C.roleId('Editor');
		const grown = await updateRole(
			db(),
			C.owner,
			editor,
			{ permissions: ['doc:read', 'doc:edit', 'doc:approve'] },
			T0
		);
		if (!grown.ok) throw new Error(grown.problem);
		const sharing = (title: string) =>
			input(title, { departmentIds: [desk], shares: [{ accountId: other, roleId: editor }] });
		refused(
			await createDocument(db(), c, sharing('Beyond me'), at()),
			'You cannot give Editor: it allows more than you can do here.'
		);
		expect((await createDocument(db(), C.owner, sharing('The owner may'), at())).ok).toBe(true);
	});

	it('only the team owner invites outsiders; emails are checked', async () => {
		const viewer = await w.A.roleId('Viewer');
		refused(
			await createDocument(
				db(),
				w.e,
				input('Not mine to invite', { invites: [{ email: 'new@example.com', roleId: viewer }] }),
				at()
			),
			'Only the team owner can invite people from outside the team.'
		);
		const owner = (invites: CreateInput['invites']) =>
			createDocument(db(), w.A.owner, input(`Invites ${++tick}`, { invites }), at());
		refused(await owner([{ email: 'not an email', roleId: viewer }]));
		refused(
			await owner([
				{ email: 'twice@example.com', roleId: viewer },
				{ email: 'TWICE@example.com', roleId: viewer }
			]),
			expect.stringContaining('listed twice')
		);
		const [inTeam] = await createPlaces(db(), w.A.owner).then((p) =>
			p.people.filter((x) => x.accountId === w.x)
		);
		refused(
			await owner([{ email: inTeam!.name, roleId: viewer }]),
			expect.stringContaining('is already in your team')
		);
	});

	it('a personal invite joins as Viewer and shares the document, once, for its email only', async () => {
		const editor = await w.A.roleId('Editor');
		const made = await createDocument(
			db(),
			w.A.owner,
			input('With an outsider', {
				departmentIds: [w.hr],
				invites: [{ email: 'Outsider@Example.com', roleId: editor }]
			}),
			at()
		);
		if (!made.ok) throw new Error(made.problem);
		expect(made.invites).toHaveLength(1);
		const [link] = made.invites;
		expect(link!.email).toBe('outsider@example.com');
		const [row] = await db().select().from(invite).where(eq(invite.documentId, made.id));
		expect(row).toMatchObject({
			email: 'outsider@example.com',
			roleId: await w.A.roleId('Viewer'),
			documentRoleId: editor
		});
		expect(row!.tokenHash).not.toContain(link!.token);
		expect((await entries(made.id)).map((e) => e.type)).toContain('invite.created');

		const preview = await previewInvite(db(), link!.token, at());
		expect(preview).toMatchObject({
			status: 'open',
			roleName: 'Viewer',
			document: { title: 'With an outsider', roleName: 'Editor' }
		});

		const stranger = await account();
		refused(
			await joinWithInvite(db(), stranger, link!.token, at()),
			expect.stringContaining('made for another email')
		);
		const outsider = await account('outsider@example.com');
		const joined = await joinWithInvite(db(), outsider, link!.token, at());
		if (!joined.ok) throw new Error(joined.problem);
		expect([...(await permissionsOn(db(), outsider, made.id))].sort()).toEqual(
			['doc:edit', 'doc:read'].sort()
		);
		const shared = (await entries(made.id)).filter((e) => e.type === 'document.shared');
		expect(shared).toEqual([
			{
				type: 'document.shared',
				after: `${joined.member.label}: Editor`,
				actorLabel: joined.member.label
			}
		]);
		// A spent link no longer says what it shared.
		expect(await previewInvite(db(), link!.token, at())).toMatchObject({
			status: 'used',
			document: null
		});
		refused(await joinWithInvite(db(), outsider, link!.token, at()));
	});

	it('on a document open to the whole team, the invite gives the chosen role as the team role', async () => {
		const editor = await w.A.roleId('Editor');
		const made = await createDocument(
			db(),
			w.A.owner,
			input('Open with an outsider', {
				invites: [{ email: 'teamwide@example.com', roleId: editor }]
			}),
			at()
		);
		if (!made.ok) throw new Error(made.problem);
		const [row] = await db().select().from(invite).where(eq(invite.documentId, made.id));
		expect(row).toMatchObject({ roleId: editor, documentRoleId: null });
		const person = await account('teamwide@example.com');
		const joined = await joinWithInvite(db(), person, made.invites[0]!.token, at());
		if (!joined.ok) throw new Error(joined.problem);
		expect(joined.member.roleId).toBe(editor);
		expect(
			await db().$count(
				documentShare,
				and(eq(documentShare.documentId, made.id), eq(documentShare.accountId, person))
			)
		).toBe(0);
		expect((await permissionsOn(db(), person, made.id)).has('doc:edit')).toBe(true);
	});

	describe('the new-document drawer foretells the list the document then shows', () => {
		/** What the create page's drawer lists for these choices, from createPlaces alone. */
		const foretold = async (
			actor: string,
			departmentIds: string[],
			shares: { accountId: string; roleId: string }[] = []
		) => {
			const places = await createPlaces(db(), actor);
			return previewReach({
				departments: places.departments
					.filter((d) => departmentIds.includes(d.id))
					.map((d) => ({
						id: d.id,
						name: d.name,
						role: { name: d.roleName, permissions: d.permissions }
					})),
				members: places.people,
				shares: shares.map((s) => {
					const role = places.roles.find((r) => r.id === s.roleId)!;
					return {
						accountId: s.accountId,
						role: { name: role.name, permissions: role.permissions }
					};
				})
			});
		};
		const same = async (
			actor: string,
			title: string,
			departmentIds: string[],
			shares: { accountId: string; roleId: string }[] = []
		) => {
			const before = await foretold(actor, departmentIds, shares);
			const made = await createDocument(db(), actor, input(title, { departmentIds, shares }), at());
			if (!made.ok) throw new Error(made.problem);
			const shown = (await openDocument(db(), actor, made.id))!.reach.people;
			expect(before).toEqual(shown);
			return shown;
		};

		it('open to the whole team: everyone by their team role, the owner first', async () => {
			const shown = await same(w.e, 'Foretold team', []);
			expect(shown[0]).toMatchObject({ accountId: w.A.owner, isOwner: true });
			expect(shown.find((p) => p.you)).toMatchObject({ via: ['Team role: Editor'] });
			// Everyone in the team, including people other tests let in.
			expect(shown.length).toBeGreaterThanOrEqual(4);
		});

		it('in one department, with a share: its members, the person shared with, the owner', async () => {
			const viewer = await w.A.roleId('Viewer');
			const shown = await same(w.e, 'Foretold HR', [w.hr], [{ accountId: w.x, roleId: viewer }]);
			expect(shown.map((p) => p.via)).toContainEqual(['Shared: Viewer']);
		});

		it('in two departments: a member of both is listed once, through each', async () => {
			const shown = await same(w.e, 'Foretold two', [w.hr, w.sales]);
			expect(shown.find((p) => p.you)!.via).toEqual(['HR: Editor', 'Sales: Editor']);
		});

		it('made by the team owner, who sees emails, with a share as editor', async () => {
			const editor = await w.A.roleId('Editor');
			const shown = await same(
				w.A.owner,
				'Foretold by the owner',
				[w.sales],
				[{ accountId: w.v, roleId: editor }]
			);
			expect(shown.every((p) => p.name.endsWith('@example.com'))).toBe(true);
		});
	});
});
