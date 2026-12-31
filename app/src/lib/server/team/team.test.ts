import { createHash } from 'node:crypto';
import { eq, isNotNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount, readSession } from '#lib/server/accounts/index.ts';
import { DEMO_ACCOUNT, seedDemoAccount } from '#lib/server/accounts/demo.ts';
import { setDocumentPlacement, shareDocument } from '#lib/server/access/manage.ts';
import { PERMISSIONS } from '#lib/permissions.ts';
import { openLocal } from '#lib/server/db/local.ts';
import {
	account,
	department,
	departmentMember,
	document,
	documentDepartment,
	documentShare,
	event,
	invite,
	inviteUse,
	membership,
	session
} from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import {
	addToDepartment,
	createDepartment,
	createInvite,
	createRole,
	createTeam,
	deleteDepartment,
	deleteRole,
	joinWithInvite,
	memberOf,
	previewInvite,
	removeFromDepartment,
	removeMember,
	renameTeam,
	setMemberRole,
	teamOverview,
	updateDepartment,
	updateRole,
	withdrawInvite,
	type TeamOverview
} from './index.ts';

const T0 = new Date('2026-12-15T09:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const later = (ms: number) => new Date(T0.getTime() + ms);
const OWNER_ONLY = 'Only the team owner can do that.';

describe('teams', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const person = async () => {
		const email = `team${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: 'correct horse battery', confirm: 'correct horse battery' },
			T0,
			`c-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	/** A team with its owner; the overview is read fresh with `look()`. */
	const team = async (name = 'Acme') => {
		const owner = await person();
		const made = await createTeam(db(), owner, name, T0);
		if (!made.ok) throw new Error(made.problem);
		const look = async (): Promise<TeamOverview> => (await teamOverview(db(), owner, T0))!;
		const role = async (roleName: string) => (await look()).roles.find((r) => r.name === roleName)!;
		return { owner, look, role, organizationId: made.member.organizationId };
	};
	const joiner = async (owner: string, roleId: string) => {
		const id = await person();
		const link = await createInvite(db(), owner, roleId, T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), id, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return id;
	};
	const events = (organizationId: string) =>
		db().select().from(event).where(eq(event.organizationId, organizationId)).orderBy(event.id);

	it('createTeam makes the team, three built-in roles, the owner as approver and one event', async () => {
		const t = await team('Acme');
		const overview = await t.look();
		expect(overview.name).toBe('Acme');
		expect(overview.ownerId).toBe(t.owner);
		expect(overview.roles.map((r) => [r.name, r.builtIn, r.permissions])).toEqual([
			['Viewer', true, ['doc:read']],
			['Editor', true, ['doc:read', 'doc:edit']],
			['Approver', true, ['doc:read', 'doc:edit', 'doc:approve']]
		]);
		const me = await memberOf(db(), t.owner);
		expect(me).toMatchObject({ isOwner: true, teamName: 'Acme', label: 'Member 1' });
		expect(me?.roleId).toBe((await t.role('Approver')).id);
		const log = await events(t.organizationId);
		expect(log).toHaveLength(1);
		expect(log[0]).toMatchObject({
			type: 'team.created',
			documentId: null,
			actorLabel: 'Member 1'
		});
	});

	it('doc:override is the fifth permission, in the table, in no built-in role, and a made role may hold it', async () => {
		expect(PERMISSIONS).toEqual([
			'doc:read',
			'doc:edit',
			'doc:approve',
			'doc:delete',
			'doc:override'
		]);
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
		const rows = (await db().execute(
			sql`select name from kairan.permission order by name`
		)) as unknown as { rows: { name: string }[] };
		expect(rows.rows.map((r) => r.name)).toEqual([...PERMISSIONS].sort());
		const t = await team('Overrides');
		for (const r of (await t.look()).roles.filter((r) => r.builtIn))
			expect(r.permissions).not.toContain('doc:override');
		const made = await createRole(
			db(),
			t.owner,
			{ name: 'Referee', permissions: ['doc:override'] },
			T0
		);
		expect(made.ok).toBe(true);
		expect((await t.look()).roles.find((r) => r.name === 'Referee')?.permissions).toEqual([
			'doc:read',
			'doc:override'
		]);
	});

	it('createTeam refuses an account already in a team, and defaults an empty name', async () => {
		const t = await team();
		const again = await createTeam(db(), t.owner, 'Other', T0);
		expect(again).toEqual({ ok: false, problem: 'You already belong to a team.' });
		const solo = await person();
		const made = await createTeam(db(), solo, '   ', T0);
		expect(made.ok && made.member.teamName).toBe('My team');
		expect(await memberOf(db(), await person())).toBeNull();
	});

	it('every owner-only function refuses a member and an outsider; foreign ids are not found', async () => {
		const t = await team();
		const other = await team('Other');
		const viewer = await t.role('Viewer');
		const member = await joiner(t.owner, viewer.id);
		const made = await createRole(db(), t.owner, { name: 'Extra', permissions: ['doc:edit'] }, T0);
		if (!made.ok) throw new Error();
		const link = await createInvite(db(), t.owner, viewer.id, T0);
		if (!link.ok) throw new Error();
		const dept = await createDepartment(db(), t.owner, { name: 'Ops', roleId: viewer.id }, T0);
		if (!dept.ok) throw new Error();

		// A member, and someone in no team at all.
		for (const actor of [member, await person()]) {
			const refusals = [
				await renameTeam(db(), actor, 'Mine now', T0),
				await createRole(db(), actor, { name: 'X', permissions: [] }, T0),
				await updateRole(db(), actor, made.roleId, { permissions: [] }, T0),
				await deleteRole(db(), actor, made.roleId, T0),
				await createInvite(db(), actor, viewer.id, T0),
				await withdrawInvite(db(), actor, link.inviteId, T0),
				await setMemberRole(db(), actor, member, viewer.id, T0),
				await removeMember(db(), actor, member, T0),
				await createDepartment(db(), actor, { name: 'Z', roleId: viewer.id }, T0),
				await updateDepartment(db(), actor, dept.departmentId, { name: 'Z' }, T0),
				await deleteDepartment(db(), actor, dept.departmentId, T0),
				await addToDepartment(db(), actor, dept.departmentId, member, T0),
				await removeFromDepartment(db(), actor, dept.departmentId, member, T0)
			];
			for (const result of refusals) expect(result).toEqual({ ok: false, problem: OWNER_ONLY });
			expect(await teamOverview(db(), actor, T0)).toBeNull();
		}

		// The other team's owner may act, but only on their own team: ids from this one are not found.
		const mine = await other.role('Viewer');
		const notFound = { ok: false, problem: expect.stringContaining('not be found') as string };
		expect(await updateRole(db(), other.owner, made.roleId, { permissions: [] }, T0)).toEqual(
			notFound
		);
		expect(await deleteRole(db(), other.owner, made.roleId, T0)).toEqual(notFound);
		expect(await createInvite(db(), other.owner, viewer.id, T0)).toEqual(notFound);
		expect(await withdrawInvite(db(), other.owner, link.inviteId, T0)).toEqual(notFound);
		expect(await setMemberRole(db(), other.owner, member, mine.id, T0)).toEqual(notFound);
		expect(await removeMember(db(), other.owner, member, T0)).toEqual(notFound);
		expect(await updateDepartment(db(), other.owner, dept.departmentId, { name: 'Q' }, T0)).toEqual(
			notFound
		);
		expect(await deleteDepartment(db(), other.owner, dept.departmentId, T0)).toEqual(notFound);
		expect(await addToDepartment(db(), other.owner, dept.departmentId, member, T0)).toEqual(
			notFound
		);
		expect(
			await createDepartment(db(), other.owner, { name: 'Ops', roleId: viewer.id }, T0)
		).toMatchObject({
			ok: false
		});
	});

	it('built-in roles cannot be deleted or renamed, and only gain permissions', async () => {
		const t = await team();
		const viewer = await t.role('Viewer');
		const deleted = await deleteRole(db(), t.owner, viewer.id, T0);
		expect(deleted).toMatchObject({
			ok: false,
			problem: expect.stringContaining('built-in') as string
		});
		// The name is ignored for a built-in role.
		expect(
			await updateRole(db(), t.owner, viewer.id, { name: 'Looker', permissions: ['doc:read'] }, T0)
		).toEqual({
			ok: true
		});
		expect((await t.role('Viewer')).name).toBe('Viewer');
		// Adding is fine; the addition cannot then be taken away.
		expect(
			await updateRole(db(), t.owner, viewer.id, { permissions: ['doc:read', 'doc:delete'] }, T0)
		).toEqual({
			ok: true
		});
		expect((await t.role('Viewer')).permissions).toEqual(['doc:read', 'doc:delete']);
		// Saving a built-in role never deletes or rewrites a permission it already holds.
		const stamp = async () => {
			// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
			const result = (await db().execute(
				sql`select xmin::text as x from kairan.role_permission where role_id = ${viewer.id} and permission = 'doc:read'`
			)) as unknown as { rows: { x: string }[] };
			return result.rows;
		};
		const held = await stamp();
		expect(held).toHaveLength(1);
		await updateRole(db(), t.owner, viewer.id, { permissions: ['doc:read', 'doc:delete'] }, T0);
		expect(await stamp()).toEqual(held);
		const dropped = await updateRole(db(), t.owner, viewer.id, { permissions: ['doc:read'] }, T0);
		expect(dropped).toMatchObject({
			ok: false,
			problem: expect.stringContaining('never taken away') as string
		});
		expect((await t.role('Viewer')).permissions).toEqual(['doc:read', 'doc:delete']);
	});

	it('made roles: create, rename, change, delete; doc:read always comes with another permission', async () => {
		const t = await team();
		const made = await createRole(
			db(),
			t.owner,
			{ name: 'Admin', permissions: ['doc:delete'] },
			T0
		);
		if (!made.ok) throw new Error();
		expect((await t.look()).roles.find((r) => r.id === made.roleId)?.permissions).toEqual([
			'doc:read',
			'doc:delete'
		]);
		const clash = await createRole(db(), t.owner, { name: 'ADMIN', permissions: [] }, T0);
		expect(clash).toMatchObject({
			ok: false,
			problem: expect.stringContaining('already has a role') as string
		});
		const bad = await createRole(db(), t.owner, { name: 'Odd', permissions: ['doc:fly'] }, T0);
		expect(bad.ok).toBe(false);
		expect(
			await updateRole(db(), t.owner, made.roleId, { name: 'Boss', permissions: ['doc:edit'] }, T0)
		).toEqual({
			ok: true
		});
		const now = (await t.look()).roles.find((r) => r.id === made.roleId)!;
		expect([now.name, now.permissions]).toEqual(['Boss', ['doc:read', 'doc:edit']]);
		expect(await deleteRole(db(), t.owner, made.roleId, T0)).toEqual({ ok: true });
		expect((await t.look()).roles.some((r) => r.id === made.roleId)).toBe(false);
	});

	it('a made role cannot be deleted while a member, a department or an unused invite holds it', async () => {
		const t = await team();
		const made = async (name: string) => {
			const r = await createRole(db(), t.owner, { name, permissions: [] }, T0);
			if (!r.ok) throw new Error();
			return r.roleId;
		};
		const viewer = (await t.role('Viewer')).id;
		const forMember = await made('A');
		const who = await joiner(t.owner, viewer);
		await setMemberRole(db(), t.owner, who, forMember, T0);
		expect(await deleteRole(db(), t.owner, forMember, T0)).toMatchObject({ ok: false });
		await setMemberRole(db(), t.owner, who, viewer, T0);
		expect(await deleteRole(db(), t.owner, forMember, T0)).toEqual({ ok: true });

		const forDept = await made('B');
		const dept = await createDepartment(db(), t.owner, { name: 'D', roleId: forDept }, T0);
		if (!dept.ok) throw new Error();
		expect(await deleteRole(db(), t.owner, forDept, T0)).toMatchObject({ ok: false });
		await updateDepartment(db(), t.owner, dept.departmentId, { roleId: viewer }, T0);
		expect(await deleteRole(db(), t.owner, forDept, T0)).toEqual({ ok: true });

		const forLink = await made('C');
		const link = await createInvite(db(), t.owner, forLink, T0);
		if (!link.ok) throw new Error();
		const refused = await deleteRole(db(), t.owner, forLink, T0);
		expect(refused).toMatchObject({
			ok: false,
			problem: expect.stringContaining('invite link') as string
		});
		expect((await t.look()).roles.find((r) => r.id === forLink)?.inUse).toBe(1);
		await withdrawInvite(db(), t.owner, link.inviteId, T0);
		expect(await deleteRole(db(), t.owner, forLink, T0)).toEqual({ ok: true });
	});

	it('invites: random token, only its hash stored, 7 days, withdraw, plain refusals', async () => {
		const t = await team();
		const viewer = (await t.role('Viewer')).id;
		const link = await createInvite(db(), t.owner, viewer, T0);
		if (!link.ok) throw new Error();
		expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(link.expiresAt).toEqual(later(7 * DAY));
		const [row] = await db().select().from(invite).where(eq(invite.id, link.inviteId));
		expect(row?.tokenHash).toBe(createHash('sha256').update(link.token).digest('hex'));
		expect(JSON.stringify(row)).not.toContain(link.token);
		const second = await createInvite(db(), t.owner, viewer, T0);
		expect(second.ok && second.token).not.toBe(link.token);

		expect(await previewInvite(db(), link.token, T0)).toEqual({
			teamName: 'Acme',
			roleName: 'Viewer',
			status: 'open',
			document: null
		});
		expect((await previewInvite(db(), link.token, later(7 * DAY)))?.status).toBe('expired');
		expect(await previewInvite(db(), 'nope', T0)).toBeNull();
		const late = await joinWithInvite(db(), await person(), link.token, later(8 * DAY));
		expect(late).toEqual({
			ok: false,
			problem: 'This invite link has expired. Ask for a new one.'
		});
		const unknown = await joinWithInvite(db(), await person(), 'nope', T0);
		expect(unknown).toMatchObject({
			ok: false,
			problem: expect.stringContaining('not valid') as string
		});

		expect(await withdrawInvite(db(), t.owner, link.inviteId, T0)).toEqual({ ok: true });
		expect((await previewInvite(db(), link.token, T0))?.status).toBe('withdrawn');
		const gone = await joinWithInvite(db(), await person(), link.token, T0);
		expect(gone).toEqual({
			ok: false,
			problem: 'This invite link was withdrawn. Ask for a new one.'
		});
	});

	it('joining gives the invite role, a label, an event; one use per person; refused in a team', async () => {
		const t = await team();
		const editor = (await t.role('Editor')).id;
		const link = await createInvite(db(), t.owner, editor, T0);
		if (!link.ok) throw new Error();
		const a = await person();
		const joined = await joinWithInvite(db(), a, link.token, later(1000));
		expect(joined).toMatchObject({
			ok: true,
			member: { label: 'Member 2', roleId: editor, isOwner: false }
		});
		const log = await events(t.organizationId);
		const last = log.at(-1)!;
		expect(last).toMatchObject({ type: 'member.joined', actorLabel: 'Member 2' });
		// Joining twice, or from inside a team, is refused.
		expect(await joinWithInvite(db(), a, link.token, T0)).toMatchObject({ ok: false });
		const other = await team('Other');
		const refused = await joinWithInvite(db(), other.owner, link.token, T0);
		expect(refused).toEqual({ ok: false, problem: 'You already belong to a team.' });
		// The link still works for someone else: once per person, not once.
		const b = await person();
		const second = await joinWithInvite(db(), b, link.token, T0);
		expect(second).toMatchObject({ ok: true, member: { label: 'Member 3' } });
		expect((await t.look()).invites[0]?.joined).toBe(2);
		// A person who left cannot come back through the same link.
		await removeMember(db(), t.owner, b, T0);
		expect(await joinWithInvite(db(), b, link.token, T0)).toEqual({
			ok: false,
			problem: 'You have already used this invite link.'
		});
		expect(await db().$count(inviteUse)).toBeGreaterThanOrEqual(2);
	});

	it('setMemberRole gives any of the team roles, including the owner their own', async () => {
		const t = await team();
		const viewer = await t.role('Viewer');
		const who = await joiner(t.owner, viewer.id);
		const made = await createRole(
			db(),
			t.owner,
			{ name: 'Admin', permissions: ['doc:delete'] },
			T0
		);
		if (!made.ok) throw new Error();
		expect(await setMemberRole(db(), t.owner, who, made.roleId, T0)).toEqual({ ok: true });
		expect((await memberOf(db(), who))?.roleId).toBe(made.roleId);
		expect(await setMemberRole(db(), t.owner, t.owner, viewer.id, T0)).toEqual({ ok: true });
		expect((await memberOf(db(), t.owner))?.roleId).toBe(viewer.id);
		expect((await memberOf(db(), t.owner))?.isOwner).toBe(true);
		const log = await events(t.organizationId);
		expect(log.filter((e) => e.type === 'member.role_changed')).toHaveLength(2);
	});

	it('removeMember: never the owner; ends the membership, sessions and departments; label stays', async () => {
		const t = await team();
		const viewer = (await t.role('Viewer')).id;
		const who = await joiner(t.owner, viewer);
		const dept = await createDepartment(db(), t.owner, { name: 'Ops', roleId: viewer }, T0);
		const dept2 = await createDepartment(db(), t.owner, { name: 'Ops 2', roleId: viewer }, T0);
		if (!dept.ok || !dept2.ok) throw new Error();
		await addToDepartment(db(), t.owner, dept.departmentId, who, T0);
		await addToDepartment(db(), t.owner, dept2.departmentId, who, T0);
		await db()
			.insert(session)
			.values({
				id: 'hash-1',
				accountId: who,
				createdAt: T0,
				expiresAt: later(DAY)
			});
		expect(await removeMember(db(), t.owner, t.owner, T0)).toEqual({
			ok: false,
			problem: 'The team owner cannot be removed.'
		});
		const before = (await events(t.organizationId)).length;
		expect(await removeMember(db(), t.owner, who, later(5000))).toEqual({ ok: true });
		expect(await memberOf(db(), who)).toBeNull();
		expect(await db().$count(session, eq(session.accountId, who))).toBe(0);
		expect(await db().$count(departmentMember, eq(departmentMember.accountId, who))).toBe(0);
		const [kept] = await db().select().from(membership).where(eq(membership.accountId, who));
		expect(kept?.label).toBe('Member 2');
		expect(kept?.removedAt).toEqual(later(5000));
		const log = await events(t.organizationId);
		expect(log.length).toBe(before + 1);
		expect(log.at(-1)).toMatchObject({
			type: 'member.removed',
			actorLabel: 'Member 1',
			before: 'Member 2'
		});
		expect((await t.look()).members.map((m) => m.accountId)).toEqual([t.owner]);
		// The label is not reused, and the person may join another team.
		const next = await joiner(t.owner, viewer);
		expect((await memberOf(db(), next))?.label).toBe('Member 3');
		const solo = await createTeam(db(), who, 'Mine', T0);
		expect(solo.ok).toBe(true);
	});

	it('removeMember twice at once removes once, and the record says so once', async () => {
		const t = await team();
		const who = await joiner(t.owner, (await t.role('Viewer')).id);
		const before = (await events(t.organizationId)).length;
		const both = await Promise.all([
			removeMember(db(), t.owner, who, later(1000)),
			removeMember(db(), t.owner, who, later(1000))
		]);
		expect(both).toContainEqual({ ok: true });
		expect(both).toContainEqual({ ok: false, problem: 'That could not be found in your team.' });
		const log = (await events(t.organizationId)).slice(before);
		expect(log.map((e) => e.type)).toEqual(['member.removed']);
	});

	it('a direct share holds its role: inUse counts it and deleteRole is refused until it is gone', async () => {
		const t = await team();
		const viewer = (await t.role('Viewer')).id;
		const dept = await createDepartment(db(), t.owner, { name: 'Ops', roleId: viewer }, T0);
		if (!dept.ok) throw new Error();
		const who = await joiner(t.owner, viewer);
		const made = await createRole(db(), t.owner, { name: 'Guest', permissions: [] }, T0);
		if (!made.ok) throw new Error();
		for (const [title, ms] of [
			['Policy', 0],
			['Other', 1]
		] as const) {
			const [doc] = await db()
				.insert(document)
				.values({ title, organizationId: t.organizationId, createdAt: later(ms) })
				.returning();
			await setDocumentPlacement(
				db(),
				t.owner,
				doc!.id,
				{ departmentIds: [dept.departmentId], confirmed: true },
				T0
			);
			expect(
				await shareDocument(db(), t.owner, doc!.id, { accountId: who, roleId: made.roleId }, T0)
			).toEqual({ ok: true });
		}
		expect((await t.look()).roles.find((r) => r.id === made.roleId)?.inUse).toBe(2);
		expect(await deleteRole(db(), t.owner, made.roleId, T0)).toMatchObject({
			ok: false,
			problem: expect.stringContaining('2 shares') as string
		});
		expect((await t.look()).roles.some((r) => r.id === made.roleId)).toBe(true);
		await db().delete(documentShare).where(eq(documentShare.roleId, made.roleId));
		expect(await deleteRole(db(), t.owner, made.roleId, T0)).toEqual({ ok: true });
	});

	it('deleting a role while a share is made with it never fails with a server error', async () => {
		// The foreign-key path itself (a share landing between the count and the delete) cannot be forced on
		// one connection, so this runs both at once: whichever wins, the owner gets an answer, not a throw,
		// and no share is left pointing at a deleted role.
		const t = await team();
		const viewer = (await t.role('Viewer')).id;
		const dept = await createDepartment(db(), t.owner, { name: 'Ops', roleId: viewer }, T0);
		if (!dept.ok) throw new Error();
		const who = await joiner(t.owner, viewer);
		const made = await createRole(db(), t.owner, { name: 'Guest', permissions: [] }, T0);
		if (!made.ok) throw new Error();
		const [doc] = await db()
			.insert(document)
			.values({ title: 'Raced', organizationId: t.organizationId, createdAt: later(0) })
			.returning();
		await setDocumentPlacement(
			db(),
			t.owner,
			doc!.id,
			{ departmentIds: [dept.departmentId], confirmed: true },
			T0
		);
		const [deleted] = await Promise.all([
			deleteRole(db(), t.owner, made.roleId, T0),
			shareDocument(db(), t.owner, doc!.id, { accountId: who, roleId: made.roleId }, T0)
		]);
		expect(typeof deleted.ok).toBe('boolean');
		const left = await db().$count(documentShare, eq(documentShare.roleId, made.roleId));
		const stillThere = (await t.look()).roles.some((r) => r.id === made.roleId);
		expect(left === 0 || stillThere).toBe(true);
	});

	it('removeMember withdraws the shares the person holds, in the same change, with an entry each', async () => {
		const t = await team();
		const other = await team('Other');
		const viewer = (await t.role('Viewer')).id;
		const dept = await createDepartment(db(), t.owner, { name: 'Ops', roleId: viewer }, T0);
		if (!dept.ok) throw new Error();
		const who = await joiner(t.owner, viewer);
		const keep = await joiner(t.owner, viewer);
		const ids: string[] = [];
		for (const title of ['One', 'Two']) {
			const [doc] = await db()
				.insert(document)
				.values({ title, organizationId: t.organizationId, createdAt: T0 })
				.returning();
			ids.push(doc!.id);
			await setDocumentPlacement(
				db(),
				t.owner,
				doc!.id,
				{ departmentIds: [dept.departmentId], confirmed: true },
				T0
			);
			await shareDocument(db(), t.owner, doc!.id, { accountId: who, roleId: viewer }, T0);
		}
		await shareDocument(db(), t.owner, ids[0]!, { accountId: keep, roleId: viewer }, T0);
		const before = (await events(t.organizationId)).length;
		expect(await removeMember(db(), t.owner, who, later(9000))).toEqual({ ok: true });
		expect(await db().$count(documentShare, eq(documentShare.accountId, who))).toBe(0);
		expect(await db().$count(documentShare, eq(documentShare.accountId, keep))).toBe(1);
		const log = (await events(t.organizationId)).slice(before);
		expect(log.map((e) => e.type).sort()).toEqual([
			'document.unshared',
			'document.unshared',
			'member.removed'
		]);
		for (const e of log) {
			expect(e.organizationId).toBe(t.organizationId);
			expect(JSON.stringify(e)).not.toContain('@');
		}
		const unshared = log.filter((e) => e.type === 'document.unshared');
		expect(unshared.map((e) => e.documentId).sort()).toEqual([...ids].sort());
		expect(
			unshared.every((e) => e.before === 'Member 2: Viewer' && e.actorLabel === 'Member 1')
		).toBe(true);
		expect(log.find((e) => e.type === 'member.removed')?.documentId).toBeNull();
		expect((await events(other.organizationId)).length).toBe(1);
	});

	it('TeamDepartment.documents lists the placed documents, oldest first', async () => {
		const t = await team();
		const viewer = (await t.role('Viewer')).id;
		const a = await createDepartment(db(), t.owner, { name: 'A', roleId: viewer }, T0);
		const b = await createDepartment(db(), t.owner, { name: 'B', roleId: viewer }, T0);
		if (!a.ok || !b.ok) throw new Error();
		const made = async (title: string, ms: number) => {
			const [doc] = await db()
				.insert(document)
				.values({ title, organizationId: t.organizationId, createdAt: later(ms) })
				.returning();
			return doc!.id;
		};
		const second = await made('Second', 2000);
		const first = await made('First', 1000);
		const into = (id: string, departmentIds: string[]) =>
			setDocumentPlacement(db(), t.owner, id, { departmentIds, confirmed: true }, T0);
		await into(second, [a.departmentId]);
		await into(first, [a.departmentId, b.departmentId]);
		const overview = await t.look();
		const of = (id: string) => overview.departments.find((d) => d.id === id)!;
		expect(of(a.departmentId).documents).toEqual([
			{ id: first, title: 'First' },
			{ id: second, title: 'Second' }
		]);
		expect(of(a.departmentId).documentCount).toBe(2);
		expect(of(b.departmentId).documents).toEqual([{ id: first, title: 'First' }]);
	});

	it('departments: unique ignoring case, "Shared" reserved, role required, several per person', async () => {
		const t = await team();
		const other = await team('Other');
		const viewer = (await t.role('Viewer')).id;
		const hr = await createDepartment(db(), t.owner, { name: 'HR', roleId: viewer }, T0);
		if (!hr.ok) throw new Error();
		expect(
			await createDepartment(db(), t.owner, { name: ' hr ', roleId: viewer }, T0)
		).toMatchObject({
			ok: false,
			problem: expect.stringContaining('already has a department') as string
		});
		// Another team may use the same name.
		expect(
			(
				await createDepartment(
					db(),
					other.owner,
					{ name: 'HR', roleId: (await other.role('Viewer')).id },
					T0
				)
			).ok
		).toBe(true);
		const shared = await createDepartment(db(), t.owner, { name: 'shared', roleId: viewer }, T0);
		expect(shared).toMatchObject({
			ok: false,
			problem: expect.stringContaining('Shared') as string
		});
		expect((await createDepartment(db(), t.owner, { name: '', roleId: viewer }, T0)).ok).toBe(
			false
		);
		expect((await createDepartment(db(), t.owner, { name: 'Ops', roleId: 'nope' }, T0)).ok).toBe(
			false
		);
		expect(
			(
				await createDepartment(
					db(),
					t.owner,
					{ name: 'Ops', roleId: (await other.role('Viewer')).id },
					T0
				)
			).ok
		).toBe(false);

		const sales = await createDepartment(db(), t.owner, { name: 'Sales', roleId: viewer }, T0);
		if (!sales.ok) throw new Error();
		expect(
			await updateDepartment(db(), t.owner, sales.departmentId, { name: 'HR' }, T0)
		).toMatchObject({ ok: false });
		const editor = (await t.role('Editor')).id;
		expect(
			await updateDepartment(
				db(),
				t.owner,
				sales.departmentId,
				{ name: 'Revenue', roleId: editor },
				T0
			)
		).toEqual({ ok: true });

		const who = await joiner(t.owner, viewer);
		expect(await addToDepartment(db(), t.owner, hr.departmentId, who, T0)).toEqual({ ok: true });
		expect(await addToDepartment(db(), t.owner, sales.departmentId, who, T0)).toEqual({ ok: true });
		const eventsBefore = (await events(t.organizationId)).length;
		expect(await addToDepartment(db(), t.owner, hr.departmentId, who, T0)).toEqual({ ok: true });
		expect((await events(t.organizationId)).length).toBe(eventsBefore);
		const overview = await t.look();
		expect(overview.members.find((m) => m.accountId === who)?.departmentIds.sort()).toEqual(
			[hr.departmentId, sales.departmentId].sort()
		);
		expect(overview.departments.find((d) => d.id === sales.departmentId)).toMatchObject({
			name: 'Revenue',
			roleId: editor,
			memberIds: [who]
		});
		expect(await removeFromDepartment(db(), t.owner, hr.departmentId, who, T0)).toEqual({
			ok: true
		});
		expect((await t.look()).departments.find((d) => d.id === hr.departmentId)?.memberIds).toEqual(
			[]
		);
		// Only people on the team can be added.
		const stranger = await person();
		expect(await addToDepartment(db(), t.owner, hr.departmentId, stranger, T0)).toMatchObject({
			ok: false
		});
	});

	it('a department holding documents cannot be deleted', async () => {
		const t = await team();
		const viewer = (await t.role('Viewer')).id;
		const dept = await createDepartment(db(), t.owner, { name: 'Legal', roleId: viewer }, T0);
		if (!dept.ok) throw new Error();
		const [doc] = await db()
			.insert(document)
			.values({ title: 'Policy', createdAt: T0, organizationId: (await t.look()).id })
			.returning();
		await db()
			.insert(documentDepartment)
			.values({ documentId: doc!.id, departmentId: dept.departmentId });
		expect((await t.look()).departments[0]?.documentCount).toBe(1);
		const refused = await deleteDepartment(db(), t.owner, dept.departmentId, T0);
		expect(refused).toMatchObject({
			ok: false,
			problem: expect.stringContaining('1 document') as string
		});
		await db().delete(documentDepartment).where(eq(documentDepartment.documentId, doc!.id));
		expect(await deleteDepartment(db(), t.owner, dept.departmentId, T0)).toEqual({ ok: true });
		expect(await db().$count(department, eq(department.id, dept.departmentId))).toBe(0);
	});

	it('every change writes an event with the organization and a label, never an email', async () => {
		const t = await team();
		const viewer = (await t.role('Viewer')).id;
		await renameTeam(db(), t.owner, 'Acme Inc', T0);
		const made = await createRole(db(), t.owner, { name: 'Admin', permissions: ['doc:edit'] }, T0);
		if (!made.ok) throw new Error();
		await updateRole(db(), t.owner, made.roleId, { permissions: ['doc:approve'] }, T0);
		await deleteRole(db(), t.owner, made.roleId, T0);
		const link = await createInvite(db(), t.owner, viewer, T0);
		if (!link.ok) throw new Error();
		const who = await person();
		await joinWithInvite(db(), who, link.token, T0);
		await withdrawInvite(db(), t.owner, link.inviteId, T0);
		const dept = await createDepartment(db(), t.owner, { name: 'Ops', roleId: viewer }, T0);
		if (!dept.ok) throw new Error();
		await updateDepartment(db(), t.owner, dept.departmentId, { name: 'Ops!' }, T0);
		await addToDepartment(db(), t.owner, dept.departmentId, who, T0);
		await removeFromDepartment(db(), t.owner, dept.departmentId, who, T0);
		await setMemberRole(db(), t.owner, who, viewer, T0);
		await deleteDepartment(db(), t.owner, dept.departmentId, T0);
		await removeMember(db(), t.owner, who, T0);
		const log = await events(t.organizationId);
		expect(log.map((e) => e.type)).toEqual([
			'team.created',
			'team.renamed',
			'role.created',
			'role.updated',
			'role.deleted',
			'invite.created',
			'member.joined',
			'invite.withdrawn',
			'department.created',
			'department.updated',
			'department.member_added',
			'department.member_removed',
			'member.role_changed',
			'department.deleted',
			'member.removed'
		]);
		for (const e of log) {
			expect(e.organizationId).toBe(t.organizationId);
			expect(e.documentId).toBeNull();
			expect(e.actorLabel).toMatch(/^Member \d+$/);
			expect(JSON.stringify(e)).not.toContain('@');
		}
	});

	it('refusals leave no event behind', async () => {
		const t = await team();
		const other = await team('Other');
		const before = (await events(t.organizationId)).length;
		await deleteRole(db(), t.owner, (await t.role('Viewer')).id, T0);
		await renameTeam(db(), other.owner, 'x', T0);
		expect((await events(t.organizationId)).length).toBe(before);
		await expect(
			db().update(event).set({ reason: 'x' }).where(eq(event.organizationId, t.organizationId))
		).rejects.toThrow();
	});

	it('seeds the demo team once, and gives an old demo account its team', async () => {
		const opened2 = await openLocal('memory://');
		try {
			const d = opened2.db;
			expect(await seedDemoAccount(d, T0)).toBe(true);
			expect(await seedDemoAccount(d, later(1000))).toBe(false);
			const [owner] = await d.select().from(account).where(eq(account.email, DEMO_ACCOUNT.email));
			const overview = (await teamOverview(d, owner!.id, T0))!;
			expect(overview.members.map((m) => m.email).sort()).toEqual([
				'approver@kairan.test',
				'demo@kairan.test',
				'editor@kairan.test',
				'fay@kairan.test',
				'lead@kairan.test',
				'trainer@kairan.test',
				'viewer@kairan.test',
				'writer@kairan.test'
			]);
			const roleName = (id: string) => overview.roles.find((r) => r.id === id)?.name;
			const byEmail = (email: string) => overview.members.find((m) => m.email === email)!;
			const dept = (name: string) => overview.departments.find((x) => x.name === name)!;
			expect(roleName(byEmail('demo@kairan.test').roleId)).toBe('Approver');
			expect(byEmail('demo@kairan.test').isOwner).toBe(true);
			expect(roleName(byEmail('viewer@kairan.test').roleId)).toBe('Viewer');
			expect(roleName(byEmail('editor@kairan.test').roleId)).toBe('Editor');
			expect(overview.departments.map((x) => [x.name, roleName(x.roleId)]).sort()).toEqual([
				['HR', 'Editor'],
				['Handbook approvers', 'Approver'],
				['Leadership', 'Approver'],
				['Onboarding', 'Approver'],
				['People leads', 'Approver'],
				['Sales', 'Viewer']
			]);
			expect(overview.departments.map((x) => [x.name, x.documents.map((y) => y.title)])).toEqual(
				expect.arrayContaining([
					[
						'HR',
						[
							'Visitor sign-in',
							'Customer promises',
							'New starter checklist',
							'Equipment loans',
							'Parking',
							'Holiday requests',
							'Expense claims'
						]
					],
					['Handbook approvers', ['Visitor sign-in', 'Equipment loans']],
					['Sales', ['Price list', 'Expense claims', 'Discount approvals']],
					['Leadership', ['Board meeting notes']],
					['Onboarding', ['Day one handover']]
				])
			);
			const [other] = await d.select().from(account).where(eq(account.email, 'other@kairan.test'));
			const otherTeam = (await teamOverview(d, other!.id, T0))!;
			expect(otherTeam.name).toBe('Other team');
			expect(otherTeam.id).not.toBe(overview.id);
			expect(await d.$count(document)).toBe(13);
			expect(await d.$count(documentShare)).toBe(1);
			const entriesNow = await d.$count(event);
			expect(await seedDemoAccount(d, later(2000))).toBe(false);
			expect(await d.$count(event)).toBe(entriesNow);
			expect(await d.$count(document)).toBe(13);
			expect(dept('Leadership').memberIds).toEqual([]);
			expect(dept('HR').memberIds).toContain(byEmail('editor@kairan.test').accountId);
			expect(dept('HR').memberIds).not.toContain(byEmail('viewer@kairan.test').accountId);
			expect(dept('Sales').memberIds).toContain(byEmail('viewer@kairan.test').accountId);
			expect(dept('Sales').memberIds).not.toContain(byEmail('editor@kairan.test').accountId);
			// The activity document's three people are in HR, as Editors, like the editor.
			for (const email of ['writer@kairan.test', 'trainer@kairan.test', 'lead@kairan.test']) {
				expect(roleName(byEmail(email).roleId)).toBe('Editor');
				expect(dept('HR').memberIds).toContain(byEmail(email).accountId);
			}
			// Fay, the Phase 4 demo's editor, is in HR as an Editor too.
			expect(roleName(byEmail('fay@kairan.test').roleId)).toBe('Editor');
			expect(dept('HR').memberIds).toContain(byEmail('fay@kairan.test').accountId);
			expect(await d.$count(membership)).toBe(9);
			expect(await d.$count(event, isNotNull(event.organizationId))).toBeGreaterThan(4);
			// No sessions are left behind by seeding.
			expect(await readSession(d, 'x', T0)).toBeNull();
			expect(await d.$count(session)).toBe(0);
		} finally {
			await opened2.close();
		}
	});
});
