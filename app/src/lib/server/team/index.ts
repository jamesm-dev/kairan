/**
 * Teams: members, roles, invite links and departments (ADR-0013, epic "Accounts And Document Access").
 *
 * CONTRACT — the server slice fills in these bodies, the pages slice codes against these signatures.
 * Neither changes a signature or a type without the other. Every function that changes something:
 * - looks the caller up by `actorId` itself (never trusts a flag passed in), and refuses anyone who is
 *   not the owner of the team the change touches, with `{ ok: false, problem }` in plain words;
 * - checks every id it is given belongs to the caller's team (an id from another team is "not found");
 * - writes the change and its event together through `recordForTeam` (ADR-0005), naming people by
 *   their label, never their email.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { validateDepartmentName } from '#lib/documents/files/names.ts';
import { record, recordForTeam, type NewEvent, type NewTeamEvent } from '#lib/server/db/record.ts';
import {
	accessReset,
	account,
	agentToken,
	department,
	departmentMember,
	document,
	documentDepartment,
	documentShare,
	invite,
	inviteUse,
	membership,
	newDraft,
	organization,
	role,
	rolePermission,
	session
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { collided } from '#lib/server/errors.ts';
import { ACCESS_RESET_WITHDRAWN } from './events.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { sendBackOnLeaving } from '#lib/server/rounds/leaving.ts';

import { PERMISSION_LABELS, PERMISSIONS, type Permission } from '#lib/permissions.ts';

// Shared with the browser (the roles editor), so they live outside server/; re-exported for callers.
export { PERMISSION_LABELS, PERMISSIONS, type Permission };

/** The signed-in person's place in a team, loaded on every request into `locals.member`. */
export type Member = {
	organizationId: string;
	teamName: string;
	isOwner: boolean;
	/** Names the person in the record: never an email. */
	label: string;
	roleId: string;
};

export type Problem = { ok: false; problem: string };
export type Done<T = object> = ({ ok: true } & T) | Problem;

export type TeamRole = {
	id: string;
	name: string;
	/** viewer, editor and approver: never deleted or renamed, permissions only ever added. */
	builtIn: boolean;
	permissions: Permission[];
	/** Members, departments, direct shares and unused invite links holding it. A made role is deletable at 0. */
	inUse: number;
};

export type TeamMember = {
	accountId: string;
	/** Shown to the team owner only, on the Team page. */
	email: string;
	label: string;
	roleId: string;
	isOwner: boolean;
	joinedAt: Date;
	departmentIds: string[];
};

export type TeamInvite = {
	id: string;
	roleId: string;
	createdAt: Date;
	expiresAt: Date;
	withdrawn: boolean;
	/** How many people have joined with it. A link works once per person, until it expires. */
	joined: number;
	/** A personal link (ADR-0016): the email it is for. It works once in all. */
	email: string | null;
	/** The document it shares on joining, if any. */
	documentTitle: string | null;
};

export type TeamDepartment = {
	id: string;
	name: string;
	roleId: string;
	memberIds: string[];
	/** Documents placed in it. A department holding any cannot be deleted (ADR-0013 rule 13). */
	documentCount: number;
	/** How many of them are archived: counted above, and in no list below. */
	archivedCount: number;
	/** Placed documents in use, oldest first, so the owner can move them before deleting. */
	documents: { id: string; title: string }[];
	/** The approval gate: changes to its documents wait for agreement (ADR-0018). */
	gated: boolean;
};

export type TeamOverview = {
	id: string;
	name: string;
	ownerId: string;
	members: TeamMember[];
	roles: TeamRole[];
	invites: TeamInvite[];
	departments: TeamDepartment[];
	/** The approval gate for the documents in no department, open to the whole team. */
	gated: boolean;
};

/** What the invite page shows to whoever holds the link. */
export type InvitePreview = {
	teamName: string;
	roleName: string;
	status: 'open' | 'expired' | 'withdrawn' | 'used';
	/** A personal link brings a document, shared with this role. */
	document: { title: string; roleName: string } | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const USED_ONCE = 'This invite link has already been used. Ask for a new one.';
/** Thrown inside a join when its document left every department meanwhile. */
const MOVED = 'invite-document-moved';
/** Thrown inside a join when the link was withdrawn or ran out while it was on its way. */
const GONE = 'invite-gone';
/** Thrown inside a join when the account was deleted while it was on its way. */
const ACCOUNT_GONE = 'account-gone';
/** Thrown inside a removal when the person had already left: nothing to record. */
class AlreadyLeft extends Error {}
const INVITE_DAYS = 7;
const MAX_NAME = 100;
const BUILT_INS: { name: string; permissions: Permission[] }[] = [
	{ name: 'Viewer', permissions: ['doc:read'] },
	{ name: 'Editor', permissions: ['doc:read', 'doc:edit'] },
	{ name: 'Approver', permissions: ['doc:read', 'doc:edit', 'doc:approve'] }
];

export const NOT_OWNER = 'Only the team owner can do that.';
export const NOT_FOUND = 'That could not be found in your team.';
const NAME_TAKEN = 'The team already has a department with that name.';
const ROLE_TAKEN = 'The team already has a role with that name.';
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const problem = (words: string): Problem => ({ ok: false, problem: words });
const isProblem = (value: unknown): value is Problem =>
	typeof value === 'object' && value !== null && 'ok' in value;
export const isId = (value: unknown): value is string =>
	typeof value === 'string' &&
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export const uniqueViolation = (error: unknown) => {
	const cause = (error as { cause?: { code?: string } })?.cause ?? (error as { code?: string });
	return cause?.code === '23505';
};

export const foreignKeyViolation = (error: unknown) => {
	const cause = (error as { cause?: { code?: string } })?.cause ?? (error as { code?: string });
	return cause?.code === '23503';
};

const constraintOf = (error: unknown): string | undefined => {
	const cause = ((error as { cause?: unknown })?.cause ?? error) as {
		constraint?: string;
		constraint_name?: string;
	};
	return cause.constraint ?? cause.constraint_name;
};

/** The owner of the team the actor belongs to, or null for anyone else. */
export async function ownerOf(db: Db, actorId: string): Promise<Member | null> {
	const member = await memberOf(db, actorId);
	return member?.isOwner ? member : null;
}

type Entry = Omit<NewTeamEvent, 'actorLabel' | 'at' | 'viaAgent'>;
const entry = (actor: Member, now: Date, e: Entry): NewTeamEvent => ({
	...e,
	actorLabel: actor.label,
	viaAgent: false,
	at: now
});

/**
 * Writes the change and its entry together. A clash with a unique rule becomes `clash`, in words; when
 * `held` is given, so does a foreign key that a row made in the meantime now holds.
 */
async function change(
	db: Db,
	organizationId: string,
	events: NewTeamEvent[],
	clash: string,
	write: (tx: Db) => Promise<void>,
	held?: string
): Promise<Problem | null> {
	try {
		await recordForTeam(db, organizationId, events, write);
		return null;
	} catch (error) {
		if (uniqueViolation(error)) return problem(clash);
		if (held && foreignKeyViolation(error)) return problem(held);
		throw error;
	}
}

const sortPermissions = (list: string[]): Permission[] =>
	PERMISSIONS.filter((permission) => list.includes(permission));

async function permissionsOf(db: Db, roleId: string): Promise<Permission[]> {
	const rows = await db
		.select({ permission: rolePermission.permission })
		.from(rolePermission)
		.where(eq(rolePermission.roleId, roleId));
	return sortPermissions(rows.map((r) => r.permission));
}

/** Only the fixed list is accepted; `doc:read` is added whenever anything else is given (rule 10). */
function checkPermissions(input: unknown): { permissions: Permission[] } | Problem {
	const list = Array.isArray(input) ? input.map(text) : [];
	if (list.some((name) => !(PERMISSIONS as readonly string[]).includes(name)))
		return problem('One of those permissions does not exist.');
	const wanted = new Set(list);
	if (wanted.size > 0) wanted.add('doc:read');
	return { permissions: sortPermissions([...wanted]) };
}

function checkRoleName(raw: unknown): { name: string } | Problem {
	const name = text(raw).trim().replace(/\s+/g, ' ');
	if (name === '') return problem('Give the role a name.');
	if (name.length > MAX_NAME) return problem('Use a shorter name (100 letters at most).');
	return { name };
}

export async function roleIn(db: Db, organizationId: string, roleId: unknown) {
	if (!isId(roleId)) return null;
	const [row] = await db
		.select()
		.from(role)
		.where(and(eq(role.id, roleId), eq(role.organizationId, organizationId)));
	return row ?? null;
}

export async function activeMember(db: Db, organizationId: string, accountId: unknown) {
	if (!isId(accountId)) return null;
	const [row] = await db
		.select()
		.from(membership)
		.where(
			and(
				eq(membership.organizationId, organizationId),
				eq(membership.accountId, accountId),
				isNull(membership.removedAt)
			)
		);
	return row ?? null;
}

export async function departmentIn(db: Db, organizationId: string, departmentId: unknown) {
	if (!isId(departmentId)) return null;
	const [row] = await db
		.select()
		.from(department)
		.where(and(eq(department.id, departmentId), eq(department.organizationId, organizationId)));
	return row ?? null;
}

/** "Member 4": counts every membership the team ever had, so a removed person's label is never reused. */
async function nextLabel(db: Db, organizationId: string): Promise<string> {
	const count = await db.$count(membership, eq(membership.organizationId, organizationId));
	return `Member ${count + 1}`;
}

const listPermissions = (list: Permission[]) => (list.length ? list.join(', ') : 'none');

/** The person's active membership, or null when they belong to no team. */
export async function memberOf(db: Db, accountId: string): Promise<Member | null> {
	if (!isId(accountId)) return null;
	const [row] = await db
		.select({
			organizationId: organization.id,
			teamName: organization.name,
			ownerId: organization.ownerAccountId,
			label: membership.label,
			roleId: membership.roleId
		})
		.from(membership)
		.innerJoin(organization, eq(organization.id, membership.organizationId))
		.where(and(eq(membership.accountId, accountId), isNull(membership.removedAt)));
	if (!row) return null;
	return {
		organizationId: row.organizationId,
		teamName: row.teamName,
		isOwner: row.ownerId === accountId,
		label: row.label,
		roleId: row.roleId
	};
}

/**
 * A new team owned by the account, with the three built-in roles, and the owner as approver. Refused
 * when the account already belongs to a team. An empty name becomes a default made from nothing
 * personal (for example "My team"). `from` is for a team an approved request starts (ADR-0044): its reason goes
 * on the team's first entry, and `alsoWrite` runs in the same transaction, so the request is marked used with
 * the team or not at all. An error thrown from it undoes the team and reaches the caller.
 */
export async function createTeam(
	db: Db,
	accountId: string,
	name: string,
	now: Date,
	from?: { reason: string; alsoWrite: (tx: Db, organizationId: string) => Promise<void> }
): Promise<Done<{ member: Member }>> {
	if (!isId(accountId)) return problem('Sign in first.');
	if (await memberOf(db, accountId)) return problem('You already belong to a team.');
	const teamName = text(name).trim().replace(/\s+/g, ' ') || 'My team';
	if (teamName.length > MAX_NAME) return problem('Use a shorter name (100 letters at most).');
	const organizationId = randomUUID();
	const label = 'Member 1';
	let approverId = '';
	const refused = await change(
		db,
		organizationId,
		[
			{
				type: 'team.created',
				actorLabel: label,
				viaAgent: false,
				at: now,
				before: null,
				after: teamName,
				reason: from?.reason ?? null
			}
		],
		'You already belong to a team.',
		async (tx) => {
			await tx
				.insert(organization)
				.values({ id: organizationId, name: teamName, ownerAccountId: accountId, createdAt: now });
			for (const built of BUILT_INS) {
				const [made] = await tx
					.insert(role)
					.values({ organizationId, name: built.name, builtIn: true, createdAt: now })
					.returning({ id: role.id });
				await tx
					.insert(rolePermission)
					.values(built.permissions.map((permission) => ({ roleId: made!.id, permission })));
				if (built.name === 'Approver') approverId = made!.id;
			}
			await tx
				.insert(membership)
				.values({ organizationId, accountId, roleId: approverId, label, joinedAt: now });
			await from?.alsoWrite(tx, organizationId);
		}
	);
	if (refused) return refused;
	return {
		ok: true,
		member: { organizationId, teamName, isOwner: true, label, roleId: approverId }
	};
}

/**
 * Everything the Team page shows. Null for anyone but the team owner. `now` only decides which invite
 * links still count as holding a role.
 */
export async function teamOverview(
	db: Db,
	actorId: string,
	now: Date
): Promise<TeamOverview | null> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return null;
	const orgId = owner.organizationId;
	const memberRows = await db
		.select({
			accountId: membership.accountId,
			email: account.email,
			label: membership.label,
			roleId: membership.roleId,
			joinedAt: membership.joinedAt
		})
		.from(membership)
		.innerJoin(account, eq(account.id, membership.accountId))
		.where(and(eq(membership.organizationId, orgId), isNull(membership.removedAt)))
		.orderBy(asc(membership.joinedAt), asc(membership.label));
	const roleRows = await db
		.select()
		.from(role)
		.where(eq(role.organizationId, orgId))
		.orderBy(asc(role.createdAt), asc(role.name));
	const builtOrder = (name: string) => BUILT_INS.findIndex((b) => b.name === name);
	roleRows.sort((a, b) => (a.builtIn === b.builtIn ? 0 : a.builtIn ? -1 : 1));
	roleRows.sort((a, b) => (a.builtIn && b.builtIn ? builtOrder(a.name) - builtOrder(b.name) : 0));
	const permRows = await db
		.select({ roleId: rolePermission.roleId, permission: rolePermission.permission })
		.from(rolePermission)
		.innerJoin(role, eq(role.id, rolePermission.roleId))
		.where(eq(role.organizationId, orgId));
	const inviteRows = await db
		.select()
		.from(invite)
		.where(eq(invite.organizationId, orgId))
		.orderBy(asc(invite.createdAt));
	const invitedTo = [...new Set(inviteRows.flatMap((i) => (i.documentId ? [i.documentId] : [])))];
	const titles = new Map(
		invitedTo.length
			? (
					await db
						.select({ id: document.id, title: document.title })
						.from(document)
						.where(and(eq(document.organizationId, orgId), inArray(document.id, invitedTo)))
				).map((d) => [d.id, d.title])
			: []
	);
	const useRows = await db
		.select({ inviteId: inviteUse.inviteId })
		.from(inviteUse)
		.innerJoin(invite, eq(invite.id, inviteUse.inviteId))
		.where(eq(invite.organizationId, orgId));
	const departmentRows = await db
		.select()
		.from(department)
		.where(eq(department.organizationId, orgId))
		.orderBy(asc(department.createdAt), asc(department.name));
	const deptMemberRows = await db
		.select({ departmentId: departmentMember.departmentId, accountId: departmentMember.accountId })
		.from(departmentMember)
		.innerJoin(department, eq(department.id, departmentMember.departmentId))
		.where(eq(department.organizationId, orgId));
	const placed = await db
		.select({
			departmentId: documentDepartment.departmentId,
			id: document.id,
			title: document.title,
			archivedAt: document.archivedAt
		})
		.from(documentDepartment)
		.innerJoin(department, eq(department.id, documentDepartment.departmentId))
		.innerJoin(
			document,
			and(eq(document.id, documentDepartment.documentId), eq(document.organizationId, orgId))
		)
		.where(eq(department.organizationId, orgId))
		.orderBy(asc(document.createdAt), asc(document.id));
	const shareRows = await db
		.select({ roleId: documentShare.roleId })
		.from(documentShare)
		.innerJoin(role, eq(role.id, documentShare.roleId))
		.where(eq(role.organizationId, orgId));

	const holding = (roleId: string) =>
		memberRows.filter((m) => m.roleId === roleId).length +
		departmentRows.filter((d) => d.roleId === roleId).length +
		shareRows.filter((s) => s.roleId === roleId).length +
		inviteRows.filter(
			(i) => i.roleId === roleId && !i.withdrawnAt && i.expiresAt.getTime() > now.getTime()
		).length;

	const [open] = await db
		.select({ gated: organization.gated })
		.from(organization)
		.where(eq(organization.id, orgId));
	return {
		id: orgId,
		name: owner.teamName,
		ownerId: actorId,
		gated: open?.gated ?? false,
		members: memberRows.map((m) => ({
			...m,
			isOwner: m.accountId === actorId,
			departmentIds: deptMemberRows
				.filter((d) => d.accountId === m.accountId)
				.map((d) => d.departmentId)
		})),
		roles: roleRows.map((r) => ({
			id: r.id,
			name: r.name,
			builtIn: r.builtIn,
			permissions: sortPermissions(
				permRows.filter((p) => p.roleId === r.id).map((p) => p.permission)
			),
			inUse: holding(r.id)
		})),
		invites: inviteRows.map((i) => ({
			id: i.id,
			roleId: i.roleId,
			createdAt: i.createdAt,
			expiresAt: i.expiresAt,
			withdrawn: i.withdrawnAt !== null,
			joined: useRows.filter((u) => u.inviteId === i.id).length,
			email: i.email,
			documentTitle: titles.get(i.documentId ?? '') ?? null
		})),
		departments: departmentRows.map((d) => ({
			id: d.id,
			name: d.name,
			roleId: d.roleId,
			memberIds: deptMemberRows.filter((m) => m.departmentId === d.id).map((m) => m.accountId),
			documentCount: placed.filter((p) => p.departmentId === d.id).length,
			archivedCount: placed.filter((p) => p.departmentId === d.id && p.archivedAt).length,
			// An archived document is in no list, but the department still holds it.
			documents: placed
				.filter((p) => p.departmentId === d.id && !p.archivedAt)
				.map((p) => ({ id: p.id, title: p.title })),
			gated: d.gated
		}))
	};
}

export async function renameTeam(db: Db, actorId: string, name: string, now: Date): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const next = text(name).trim().replace(/\s+/g, ' ');
	if (next === '') return problem('Give the team a name.');
	if (next.length > MAX_NAME) return problem('Use a shorter name (100 letters at most).');
	const refused = await change(
		db,
		owner.organizationId,
		[
			entry(owner, now, { type: 'team.renamed', before: owner.teamName, after: next, reason: null })
		],
		'That name is taken.',
		async (tx) => {
			await tx
				.update(organization)
				.set({ name: next })
				.where(eq(organization.id, owner.organizationId));
		}
	);
	return refused ?? { ok: true };
}

/** A made role. `doc:read` is added whenever any other permission is given (ADR-0013 rule 10). */
export async function createRole(
	db: Db,
	actorId: string,
	input: { name: string; permissions: string[] },
	now: Date
): Promise<Done<{ roleId: string }>> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const named = checkRoleName(input?.name);
	if (isProblem(named)) return named;
	const perms = checkPermissions(input?.permissions);
	if (isProblem(perms)) return perms;
	const roleId = randomUUID();
	const refused = await change(
		db,
		owner.organizationId,
		[
			entry(owner, now, {
				type: 'role.created',
				before: null,
				after: `${named.name}: ${listPermissions(perms.permissions)}`,
				reason: null
			})
		],
		ROLE_TAKEN,
		async (tx) => {
			await tx.insert(role).values({
				id: roleId,
				organizationId: owner.organizationId,
				name: named.name,
				builtIn: false,
				createdAt: now
			});
			if (perms.permissions.length)
				await tx
					.insert(rolePermission)
					.values(perms.permissions.map((permission) => ({ roleId, permission })));
		}
	);
	return refused ?? { ok: true, roleId };
}

/**
 * Renames a made role or sets its permissions. For a built-in role the name is ignored and
 * permissions can only be added: asking to drop one it holds is refused, with the reason.
 */
export async function updateRole(
	db: Db,
	actorId: string,
	roleId: string,
	input: { name?: string; permissions: string[] },
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const target = await roleIn(db, owner.organizationId, roleId);
	if (!target) return problem(NOT_FOUND);
	const perms = checkPermissions(input?.permissions);
	if (isProblem(perms)) return perms;
	const before = await permissionsOf(db, target.id);
	let name = target.name;
	if (target.builtIn) {
		const dropped = before.filter((p) => !perms.permissions.includes(p));
		if (dropped.length > 0)
			return problem(
				`${target.name} is a built-in role: permissions can be added to it but never taken away ` +
					`(${dropped.map((p) => PERMISSION_LABELS[p]).join(', ')}).`
			);
	} else if (input?.name !== undefined) {
		const named = checkRoleName(input.name);
		if (isProblem(named)) return named;
		name = named.name;
	}
	const refused = await change(
		db,
		owner.organizationId,
		[
			entry(owner, now, {
				type: 'role.updated',
				before: `${target.name}: ${listPermissions(before)}`,
				after: `${name}: ${listPermissions(perms.permissions)}`,
				reason: null
			})
		],
		ROLE_TAKEN,
		async (tx) => {
			if (name !== target.name) await tx.update(role).set({ name }).where(eq(role.id, target.id));
			// A built-in role only ever gains rows: nothing is deleted, so two saves at once cannot drop one.
			if (!target.builtIn)
				await tx.delete(rolePermission).where(eq(rolePermission.roleId, target.id));
			if (perms.permissions.length)
				await tx
					.insert(rolePermission)
					.values(perms.permissions.map((permission) => ({ roleId: target.id, permission })))
					.onConflictDoNothing();
		}
	);
	return refused ?? { ok: true };
}

/** Refused for a built-in role, and for a made role still in use (with what still holds it). */
export async function deleteRole(
	db: Db,
	actorId: string,
	roleId: string,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const target = await roleIn(db, owner.organizationId, roleId);
	if (!target) return problem(NOT_FOUND);
	if (target.builtIn) return problem(`${target.name} is a built-in role and cannot be deleted.`);
	const members = await db.$count(
		membership,
		and(eq(membership.roleId, target.id), isNull(membership.removedAt))
	);
	const departments = await db.$count(department, eq(department.roleId, target.id));
	const shares = await db.$count(documentShare, eq(documentShare.roleId, target.id));
	const links = await db.$count(
		invite,
		and(eq(invite.roleId, target.id), isNull(invite.withdrawnAt), gt(invite.expiresAt, now))
	);
	const holders = [
		members > 0 && `${members} member${members === 1 ? '' : 's'}`,
		departments > 0 && `${departments} department${departments === 1 ? '' : 's'}`,
		shares > 0 && `${shares} share${shares === 1 ? '' : 's'}`,
		links > 0 && `${links} invite link${links === 1 ? '' : 's'}`
	].filter(Boolean);
	if (holders.length > 0)
		return problem(
			`${target.name} is still given to ${holders.join(', ')}. Give them another role first.`
		);
	const refused = await change(
		db,
		owner.organizationId,
		[entry(owner, now, { type: 'role.deleted', before: target.name, after: null, reason: null })],
		'That role is still in use.',
		async (tx) => {
			// Expired or withdrawn links, and the old memberships of removed people, point at it only by key.
			const dead = await tx
				.select({ id: invite.id })
				.from(invite)
				.where(eq(invite.roleId, target.id));
			if (dead.length)
				await tx.delete(inviteUse).where(
					inArray(
						inviteUse.inviteId,
						dead.map((d) => d.id)
					)
				);
			await tx.delete(invite).where(eq(invite.roleId, target.id));
			// A removed person's old membership keeps a role by key: it moves to Viewer, the team's lowest.
			const [viewer] = await tx
				.select({ id: role.id })
				.from(role)
				.where(
					and(
						eq(role.organizationId, owner.organizationId),
						eq(role.builtIn, true),
						eq(role.name, 'Viewer')
					)
				);
			await tx
				.update(membership)
				.set({ roleId: viewer!.id })
				.where(and(eq(membership.roleId, target.id), sql`${membership.removedAt} is not null`));
			await tx.delete(rolePermission).where(eq(rolePermission.roleId, target.id));
			await tx.delete(role).where(eq(role.id, target.id));
		},
		// A share made with this role since the count above holds it by foreign key.
		'That role is still in use.'
	);
	return refused ?? { ok: true };
}

/**
 * A new invite link for a role, open for 7 days. The token comes back once, here: only its hash is
 * stored, so the page must show it now or never.
 */
export async function createInvite(
	db: Db,
	actorId: string,
	roleId: string,
	now: Date
): Promise<Done<{ inviteId: string; token: string; expiresAt: Date }>> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const target = await roleIn(db, owner.organizationId, roleId);
	if (!target) return problem(NOT_FOUND);
	const token = randomBytes(32).toString('base64url');
	const inviteId = randomUUID();
	const expiresAt = new Date(now.getTime() + INVITE_DAYS * DAY_MS);
	const refused = await change(
		db,
		owner.organizationId,
		[entry(owner, now, { type: 'invite.created', before: null, after: target.name, reason: null })],
		'Try again.',
		async (tx) => {
			await tx.insert(invite).values({
				id: inviteId,
				organizationId: owner.organizationId,
				roleId: target.id,
				tokenHash: sha256(token),
				createdAt: now,
				expiresAt
			});
		}
	);
	return refused ?? { ok: true, inviteId, token, expiresAt };
}

export async function withdrawInvite(
	db: Db,
	actorId: string,
	inviteId: string,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const [row] = isId(inviteId)
		? await db
				.select()
				.from(invite)
				.where(and(eq(invite.id, inviteId), eq(invite.organizationId, owner.organizationId)))
		: [];
	if (!row) return problem(NOT_FOUND);
	if (row.withdrawnAt) return { ok: true };
	const refused = await change(
		db,
		owner.organizationId,
		[entry(owner, now, { type: 'invite.withdrawn', before: null, after: null, reason: null })],
		'Try again.',
		async (tx) => {
			await tx.update(invite).set({ withdrawnAt: now }).where(eq(invite.id, row.id));
		}
	);
	return refused ?? { ok: true };
}

async function inviteByToken(db: Db, token: string) {
	const raw = text(token);
	if (raw === '' || raw.length > 200) return null;
	const [row] = await db
		.select({
			id: invite.id,
			organizationId: invite.organizationId,
			roleId: invite.roleId,
			expiresAt: invite.expiresAt,
			withdrawnAt: invite.withdrawnAt,
			email: invite.email,
			documentId: invite.documentId,
			documentRoleId: invite.documentRoleId,
			teamName: organization.name,
			roleName: role.name
		})
		.from(invite)
		.innerJoin(organization, eq(organization.id, invite.organizationId))
		.innerJoin(role, eq(role.id, invite.roleId))
		.where(eq(invite.tokenHash, sha256(raw)));
	if (!row) return null;
	// The document a personal link shares: only while it is in the link's team and still in a
	// department (a document open to the whole team needs no share).
	const [shared] =
		row.documentId && row.documentRoleId
			? await db
					.select({ id: document.id, title: document.title, roleName: role.name })
					.from(document)
					.innerJoin(role, eq(role.id, row.documentRoleId))
					.where(
						and(
							eq(document.id, row.documentId),
							eq(document.organizationId, row.organizationId),
							eq(role.organizationId, row.organizationId)
						)
					)
			: [];
	const used = row.email ? await db.$count(inviteUse, eq(inviteUse.inviteId, row.id)) : 0;
	return { ...row, shared: shared ?? null, used: used > 0 };
}

/** Null when no invite has this token. Needs no sign-in: the token is the secret. */
export async function previewInvite(
	db: Db,
	token: string,
	now: Date
): Promise<InvitePreview | null> {
	const row = await inviteByToken(db, token);
	if (!row) return null;
	const status = row.withdrawnAt
		? 'withdrawn'
		: row.expiresAt.getTime() <= now.getTime()
			? 'expired'
			: row.used
				? 'used'
				: 'open';
	return {
		teamName: row.teamName,
		roleName: row.roleName,
		status,
		// A document's title only while the link still works: a spent, expired or withdrawn link
		// says nothing about what it shared.
		document:
			status === 'open' && row.shared
				? { title: row.shared.title, roleName: row.shared.roleName }
				: null
	};
}

/**
 * Joins the invite's team with its role. Refused, in plain words, when the link is unknown, expired
 * or withdrawn, or the account already belongs to a team. A personal link (ADR-0016) works only for
 * an account with its email, once in all, and shares its document with its document role, in the
 * same recorded change, while the document is still in a department.
 */
export async function joinWithInvite(
	db: Db,
	accountId: string,
	token: string,
	now: Date
): Promise<Done<{ member: Member }>> {
	if (!isId(accountId)) return problem('Sign in first.');
	const row = await inviteByToken(db, token);
	if (!row) return problem('This invite link is not valid. Ask for a new one.');
	if (row.withdrawnAt) return problem('This invite link was withdrawn. Ask for a new one.');
	if (row.expiresAt.getTime() <= now.getTime())
		return problem('This invite link has expired. Ask for a new one.');
	if (row.email) {
		const [me] = await db
			.select({ email: account.email })
			.from(account)
			.where(eq(account.id, accountId));
		if (!me || me.email.toLowerCase() !== row.email)
			return problem(
				'This invite link was made for another email. Sign in with that one, or ask for a new link.'
			);
		if (row.used) return problem(USED_ONCE);
	}
	if (await memberOf(db, accountId)) return problem('You already belong to a team.');
	const used = await db.$count(
		inviteUse,
		and(eq(inviteUse.inviteId, row.id), eq(inviteUse.accountId, accountId))
	);
	if (used > 0) return problem('You have already used this invite link.');
	const placed = row.shared
		? (await db.$count(documentDepartment, eq(documentDepartment.documentId, row.shared.id))) > 0
		: false;
	const shared = placed ? row.shared : null;
	// Two people joining at once may pick the same label: the loser tries again with the next one.
	let label = '';
	for (let attempt = 0; ; attempt++) {
		label = await nextLabel(db, row.organizationId);
		const at = { actorLabel: label, viaAgent: false, at: now, reason: null };
		try {
			await record(
				db,
				[
					{
						...at,
						organizationId: row.organizationId,
						type: 'member.joined',
						before: null,
						after: row.roleName
					},
					...(shared
						? [
								{
									...at,
									organizationId: row.organizationId,
									documentId: shared.id,
									type: 'document.shared',
									before: null,
									after: `${label}: ${shared.roleName}`
								}
							]
						: [])
				],
				async (tx) => {
					// The account first, as deleting it takes it: an account deleted at this moment joins nothing.
					const [me] = await tx
						.select({ id: account.id })
						.from(account)
						.where(and(eq(account.id, accountId), isNull(account.deletedAt)))
						.for('update');
					if (!me) throw new Error(ACCOUNT_GONE);
					// The invite's row, locked and read again: a withdrawal at this very moment either
					// lands first, and this join is refused, or waits until the join is done.
					const [live] = await tx
						.select({ withdrawnAt: invite.withdrawnAt, expiresAt: invite.expiresAt })
						.from(invite)
						.where(eq(invite.id, row.id))
						.for('update');
					if (!live || live.withdrawnAt || live.expiresAt.getTime() <= now.getTime())
						throw new Error(GONE);
					await tx
						.insert(inviteUse)
						.values({ inviteId: row.id, accountId, usedAt: now, once: row.email !== null });
					await tx.insert(membership).values({
						organizationId: row.organizationId,
						accountId,
						roleId: row.roleId,
						label,
						joinedAt: now
					});
					if (shared) {
						// The document's row lock first, as every placement change takes it: a document moved
						// to the whole team at this moment has no share to take, and joining tries again.
						await tx
							.select({ id: document.id })
							.from(document)
							.where(eq(document.id, shared.id))
							.for('update');
						const still = await tx.$count(
							documentDepartment,
							eq(documentDepartment.documentId, shared.id)
						);
						if (still === 0) throw new Error(MOVED);
						await tx.insert(documentShare).values({
							documentId: shared.id,
							accountId,
							roleId: row.documentRoleId!,
							createdAt: now
						});
					}
				}
			);
			break;
		} catch (error) {
			if (error instanceof Error && error.message === MOVED)
				return problem('Joining did not work. Please try again.');
			if (error instanceof Error && error.message === GONE)
				return problem('This invite link no longer works. Ask for a new one.');
			if (error instanceof Error && error.message === ACCOUNT_GONE)
				return problem('Sign in first.');
			if (!uniqueViolation(error)) throw error;
			const which = constraintOf(error);
			if (which === 'membership_team_label' && attempt < 4) continue;
			if (which === 'membership_one_active') return problem('You already belong to a team.');
			if (which === 'invite_use_once') return problem(USED_ONCE);
			if (which?.startsWith('invite_use'))
				return problem('You have already used this invite link.');
			return problem('Joining did not work. Please try again.');
		}
	}
	return {
		ok: true,
		member: {
			organizationId: row.organizationId,
			teamName: row.teamName,
			isOwner: false,
			label,
			roleId: row.roleId
		}
	};
}

/** Gives a member any of the team's roles. The owner may change their own. */
export async function setMemberRole(
	db: Db,
	actorId: string,
	accountId: string,
	roleId: string,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const person = await activeMember(db, owner.organizationId, accountId);
	const target = await roleIn(db, owner.organizationId, roleId);
	if (!person || !target) return problem(NOT_FOUND);
	const [old] = await db.select({ name: role.name }).from(role).where(eq(role.id, person.roleId));
	const refused = await change(
		db,
		owner.organizationId,
		[
			entry(owner, now, {
				type: 'member.role_changed',
				before: `${person.label}: ${old?.name ?? ''}`,
				after: `${person.label}: ${target.name}`,
				reason: null
			})
		],
		'Try again.',
		async (tx) => {
			await tx
				.update(membership)
				.set({ roleId: target.id })
				.where(
					and(
						eq(membership.organizationId, owner.organizationId),
						eq(membership.accountId, person.accountId),
						isNull(membership.removedAt)
					)
				);
		}
	);
	return refused ?? { ok: true };
}

/**
 * What ending a membership changes, inside a recorded change that `actor` makes in their own team: the
 * membership ends, the person is signed out everywhere and taken out of every department, and their
 * drafts of new documents and their direct shares there go. `events` grows by one entry for every share
 * really withdrawn. Shared by the owner removing a member and a person deleting their account (ADR-0021).
 */
export async function endMembership(
	tx: Db,
	actor: Member,
	person: { accountId: string; label: string },
	now: Date,
	events: NewEvent[]
): Promise<void> {
	const { organizationId } = actor;
	await tx
		.update(membership)
		.set({ removedAt: now })
		.where(
			and(
				eq(membership.organizationId, organizationId),
				eq(membership.accountId, person.accountId),
				isNull(membership.removedAt)
			)
		);
	await tx.delete(session).where(eq(session.accountId, person.accountId));
	// Their assistants' keys too (ADR-0049 rule 6): a key works only while its person is in a team, so one made
	// here would otherwise work again in the next team they join, with nobody there having seen it made.
	await tx
		.update(agentToken)
		.set({ withdrawnAt: now })
		.where(and(eq(agentToken.accountId, person.accountId), isNull(agentToken.withdrawnAt)));
	// Their open reset link goes in the same write: it must never outlive the membership (ADR-0041).
	const links = await tx
		.update(accessReset)
		.set({ withdrawnAt: now })
		.where(
			and(
				eq(accessReset.organizationId, organizationId),
				eq(accessReset.accountId, person.accountId),
				isNull(accessReset.usedAt),
				isNull(accessReset.withdrawnAt)
			)
		)
		.returning({ id: accessReset.id });
	for (let i = 0; i < links.length; i++)
		events.push({
			...entry(actor, now, {
				type: ACCESS_RESET_WITHDRAWN,
				before: person.label,
				after: null,
				reason: 'No longer a member.'
			}),
			organizationId
		});
	const mine = tx
		.select({ id: department.id })
		.from(department)
		.where(eq(department.organizationId, organizationId));
	await tx
		.delete(departmentMember)
		.where(
			and(
				eq(departmentMember.accountId, person.accountId),
				inArray(departmentMember.departmentId, mine)
			)
		);
	// Their drafts of new documents in this team (ADR-0017): nothing of theirs waits for them.
	await tx
		.delete(newDraft)
		.where(
			and(eq(newDraft.accountId, person.accountId), eq(newDraft.organizationId, organizationId))
		);
	// Their direct shares go in the same change: a share must never outlive the membership.
	const withdrawn = await tx
		.delete(documentShare)
		.where(
			and(
				eq(documentShare.accountId, person.accountId),
				inArray(
					documentShare.documentId,
					tx
						.select({ id: document.id })
						.from(document)
						.where(eq(document.organizationId, organizationId))
				)
			)
		)
		.returning({ documentId: documentShare.documentId, roleId: documentShare.roleId });
	for (const share of withdrawn) {
		const [held] = await tx.select({ name: role.name }).from(role).where(eq(role.id, share.roleId));
		events.push({
			...entry(actor, now, {
				type: 'document.unshared',
				before: `${person.label}: ${held?.name ?? ''}`,
				after: null,
				reason: null
			}),
			documentId: share.documentId,
			organizationId
		});
	}
}

/**
 * Ends a membership (never the owner's), signs the person out everywhere, and takes them out of every
 * department, in one recorded change. Their waiting changes go back to them (ADR-0026). Their label
 * stays in the record.
 */
export async function removeMember(
	db: Db,
	actorId: string,
	accountId: string,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const person = await activeMember(db, owner.organizationId, accountId);
	if (!person) return problem(NOT_FOUND);
	if (person.accountId === actorId) return problem('The team owner cannot be removed.');
	// One record() call with entries about documents too, so the entries carry both ids. The list grows
	// inside the change: it holds one entry for every share that is really withdrawn.
	const events: NewEvent[] = [
		{
			...entry(owner, now, {
				type: 'member.removed',
				before: person.label,
				after: null,
				reason: null
			}),
			organizationId: owner.organizationId
		}
	];
	// A round they leave behind may be over: its wording pass is queued, and the checker started after.
	let passOffered = false;
	try {
		await record(db, events, async (tx) => {
			// Their waiting changes go back to them first (ADR-0026), which locks those documents before the
			// membership, in the order sharing takes them.
			passOffered = await sendBackOnLeaving(tx, owner.organizationId, person, now, events);
			// Their membership, locked and read again: if they left or were removed a moment ago, there is
			// nothing to remove, and the record must not say there was.
			const [held] = await tx
				.select({ id: membership.id })
				.from(membership)
				.where(
					and(
						eq(membership.organizationId, owner.organizationId),
						eq(membership.accountId, person.accountId),
						isNull(membership.removedAt)
					)
				)
				.for('update');
			if (!held) throw new AlreadyLeft();
			await endMembership(tx, owner, person, now, events);
		});
	} catch (error) {
		if (error instanceof AlreadyLeft) return problem(NOT_FOUND);
		// A share or a document's placement changing at this moment can lock in the other order: the database
		// then undoes one of the two, and nothing of this removal was written.
		if (uniqueViolation(error) || collided(error)) return problem('Try again.');
		throw error;
	}
	if (passOffered) void kick();
	return { ok: true };
}

function checkDepartmentName(raw: unknown): { name: string } | Problem {
	const checked = validateDepartmentName(text(raw));
	return checked.ok ? { name: checked.name } : problem(checked.reasons.join(' '));
}

async function nameTaken(db: Db, organizationId: string, name: string, exceptId?: string) {
	const rows = await db
		.select({ id: department.id })
		.from(department)
		.where(
			and(
				eq(department.organizationId, organizationId),
				sql`lower(${department.name}) = ${name.toLowerCase()}`,
				exceptId ? ne(department.id, exceptId) : undefined
			)
		);
	return rows.length > 0;
}

/** Department names are unique in a team ignoring case; "Shared" is reserved for downloads. */
export async function createDepartment(
	db: Db,
	actorId: string,
	input: { name: string; roleId: string },
	now: Date
): Promise<Done<{ departmentId: string }>> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const named = checkDepartmentName(input?.name);
	if (isProblem(named)) return named;
	const target = await roleIn(db, owner.organizationId, input?.roleId);
	if (!target) return problem('Pick a role for the department.');
	if (await nameTaken(db, owner.organizationId, named.name)) return problem(NAME_TAKEN);
	const departmentId = randomUUID();
	const refused = await change(
		db,
		owner.organizationId,
		[
			entry(owner, now, {
				type: 'department.created',
				before: null,
				after: `${named.name}: ${target.name}`,
				reason: null
			})
		],
		NAME_TAKEN,
		async (tx) => {
			await tx.insert(department).values({
				id: departmentId,
				organizationId: owner.organizationId,
				name: named.name,
				roleId: target.id,
				createdAt: now
			});
		}
	);
	return refused ?? { ok: true, departmentId };
}

/** Renames it and/or sets its role. */
export async function updateDepartment(
	db: Db,
	actorId: string,
	departmentId: string,
	input: { name?: string; roleId?: string },
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const target = await departmentIn(db, owner.organizationId, departmentId);
	if (!target) return problem(NOT_FOUND);
	let name = target.name;
	if (input?.name !== undefined) {
		const named = checkDepartmentName(input.name);
		if (isProblem(named)) return named;
		name = named.name;
		if (await nameTaken(db, owner.organizationId, name, target.id)) return problem(NAME_TAKEN);
	}
	const [oldRole] = await db.select().from(role).where(eq(role.id, target.roleId));
	let newRole = oldRole;
	if (input?.roleId !== undefined) {
		newRole = (await roleIn(db, owner.organizationId, input.roleId)) ?? undefined;
		if (!newRole) return problem('Pick a role for the department.');
	}
	const roleToSet = newRole!.id;
	const refused = await change(
		db,
		owner.organizationId,
		[
			entry(owner, now, {
				type: 'department.updated',
				before: `${target.name}: ${oldRole?.name ?? ''}`,
				after: `${name}: ${newRole?.name ?? ''}`,
				reason: null
			})
		],
		NAME_TAKEN,
		async (tx) => {
			await tx
				.update(department)
				.set({ name, roleId: roleToSet })
				.where(eq(department.id, target.id));
		}
	);
	return refused ?? { ok: true };
}

/** Refused while documents are placed in it. */
export async function deleteDepartment(
	db: Db,
	actorId: string,
	departmentId: string,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const target = await departmentIn(db, owner.organizationId, departmentId);
	if (!target) return problem(NOT_FOUND);
	const placed = await db.$count(
		documentDepartment,
		eq(documentDepartment.departmentId, target.id)
	);
	if (placed > 0) {
		// An archived document is still held: the person who sees none left is told where it is.
		const archived = await db.$count(
			documentDepartment,
			and(
				eq(documentDepartment.departmentId, target.id),
				inArray(
					documentDepartment.documentId,
					db.select({ id: document.id }).from(document).where(isNotNull(document.archivedAt))
				)
			)
		);
		return problem(
			`${target.name} still holds ${placed} document${placed === 1 ? '' : 's'}` +
				(archived > 0 ? ` (${archived} archived)` : '') +
				'. Move them first: deleting it would open them to the whole team.' +
				(archived > 0
					? ' An archived document has to be brought back, by someone allowed to archive documents, before it can be moved.'
					: '')
		);
	}
	const refused = await change(
		db,
		owner.organizationId,
		[
			entry(owner, now, {
				type: 'department.deleted',
				before: target.name,
				after: null,
				reason: null
			})
		],
		'Try again.',
		async (tx) => {
			await tx.delete(departmentMember).where(eq(departmentMember.departmentId, target.id));
			await tx.delete(department).where(eq(department.id, target.id));
		}
	);
	return refused ?? { ok: true };
}

/** A person may be in several departments. Adding someone already in it changes nothing. */
export async function addToDepartment(
	db: Db,
	actorId: string,
	departmentId: string,
	accountId: string,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const target = await departmentIn(db, owner.organizationId, departmentId);
	const person = await activeMember(db, owner.organizationId, accountId);
	if (!target || !person) return problem(NOT_FOUND);
	const already = await db.$count(
		departmentMember,
		and(
			eq(departmentMember.departmentId, target.id),
			eq(departmentMember.accountId, person.accountId)
		)
	);
	if (already > 0) return { ok: true };
	const refused = await change(
		db,
		owner.organizationId,
		[
			entry(owner, now, {
				type: 'department.member_added',
				before: null,
				after: `${person.label} in ${target.name}`,
				reason: null
			})
		],
		'Try again.',
		async (tx) => {
			// Only while the membership is active, in the same statement: a person removed at the same
			// moment cannot keep a department row.
			await tx.insert(departmentMember).select(
				tx
					.select({
						departmentId: sql<string>`${target.id}::uuid`.as('department_id'),
						accountId: membership.accountId
					})
					.from(membership)
					.where(
						and(
							eq(membership.organizationId, owner.organizationId),
							eq(membership.accountId, person.accountId),
							isNull(membership.removedAt)
						)
					)
			);
		}
	);
	return refused ?? { ok: true };
}

export async function removeFromDepartment(
	db: Db,
	actorId: string,
	departmentId: string,
	accountId: string,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const target = await departmentIn(db, owner.organizationId, departmentId);
	if (!target || !isId(accountId)) return problem(NOT_FOUND);
	const held = await db.$count(
		departmentMember,
		and(eq(departmentMember.departmentId, target.id), eq(departmentMember.accountId, accountId))
	);
	if (held === 0) return { ok: true };
	const [who] = await db
		.select({ label: membership.label })
		.from(membership)
		.where(
			and(eq(membership.organizationId, owner.organizationId), eq(membership.accountId, accountId))
		);
	const refused = await change(
		db,
		owner.organizationId,
		[
			entry(owner, now, {
				type: 'department.member_removed',
				before: `${who?.label ?? 'A member'} in ${target.name}`,
				after: null,
				reason: null
			})
		],
		'Try again.',
		async (tx) => {
			await tx
				.delete(departmentMember)
				.where(
					and(
						eq(departmentMember.departmentId, target.id),
						eq(departmentMember.accountId, accountId)
					)
				);
		}
	);
	return refused ?? { ok: true };
}

/**
 * Switches the approval gate (ADR-0018 rule 3) for one department's documents, or, with no department,
 * for the documents open to the whole team. The team owner only. It decides about changes submitted from
 * now on: what already waits runs to its deadline (rule 10). Already as asked: ok, no entry.
 */
export async function setGate(
	db: Db,
	actorId: string,
	input: { departmentId: string | null; on: boolean },
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return problem(NOT_OWNER);
	const orgId = owner.organizationId;
	const on = input?.on === true;
	const target =
		input?.departmentId === null ? null : await departmentIn(db, orgId, input?.departmentId);
	if (input?.departmentId !== null && !target) return problem(NOT_FOUND);
	const [open] = await db
		.select({ gated: organization.gated })
		.from(organization)
		.where(eq(organization.id, orgId));
	if ((target ?? open)?.gated === on) return { ok: true };
	const where = target?.name ?? 'Documents open to the whole team';
	const words = (value: boolean) =>
		`${where}: ${value ? 'changes wait for agreement' : 'changes are official at once'}`;
	const refused = await change(
		db,
		orgId,
		[
			entry(owner, now, {
				type: 'gate.switched',
				before: words(!on),
				after: words(on),
				reason: null
			})
		],
		'Try again.',
		async (tx) => {
			if (target)
				await tx.update(department).set({ gated: on }).where(eq(department.id, target.id));
			else await tx.update(organization).set({ gated: on }).where(eq(organization.id, orgId));
		}
	);
	return refused ?? { ok: true };
}
