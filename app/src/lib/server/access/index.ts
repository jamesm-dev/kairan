/**
 * Who may do what with a document (ADR-0013 rules 4, 5, 8, 11). The ONLY place that decides: routes (and
 * later agent tools) ask it; nothing else reads document_department, document_share or role_permission to
 * decide access. Membership is looked up at call time, so a role change, a department change or a removal
 * applies at the person's next request (rule 12). One internal combine() serves permissionsOn and the reach
 * list: no second copy of the rules.
 */
import { and, asc, eq, inArray, isNotNull, isNull, notExists, sql } from 'drizzle-orm';
import { unionAll } from 'drizzle-orm/pg-core';
import { render, type SafeHtml } from '#lib/documents/markdown/index.ts';
import { PERMISSIONS, type Permission } from '#lib/permissions.ts';
import {
	department,
	departmentMember,
	document,
	draft,
	documentDepartment,
	documentShare,
	membership,
	organization,
	role,
	rolePermission,
	account
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { DEMO_DOCUMENT_ID } from '#lib/server/documents/demo.ts';
import {
	readDocument,
	listDocumentsIn,
	type DocumentListing,
	type DocumentView
} from '#lib/server/documents/read.ts';

const isId = (value: unknown): value is string =>
	typeof value === 'string' &&
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

type Source = 'team' | 'department' | 'share' | 'owner';
type Grant = {
	documentId: string;
	accountId: string;
	createdAt: Date;
	source: Source;
	/** The department's name for a department grant. */
	via: string | null;
	roleName: string | null;
	permission: string;
};

/**
 * Every grant there is, one row for each permission each source gives, in ONE query. Every join pins the
 * team: a role, department, share or membership of another team than the document's own grants nothing,
 * and only an ACTIVE membership in the document's team counts. `accountId` / `documentId` narrow it.
 * A document with any placement row is not "open to the team", whoever the row names.
 */
function grantRows(db: Db, only: { accountId?: string; documentId?: string }): Promise<Grant[]> {
	const narrow = and(
		isNotNull(document.organizationId),
		only.documentId ? eq(document.id, only.documentId) : undefined,
		only.accountId ? eq(membership.accountId, only.accountId) : undefined
	);
	const active = (orgColumn: typeof document.organizationId) =>
		and(eq(membership.organizationId, orgColumn), isNull(membership.removedAt));
	// Only these fixed words are ever written into the SQL text.
	const text = (value: Source | 'doc:read') => sql.raw(`'${value}'::text`);

	const team = db
		.select({
			documentId: document.id,
			accountId: membership.accountId,
			createdAt: document.createdAt,
			source: sql<Source>`${text('team')}`.as('source'),
			via: sql<string | null>`null::text`.as('via'),
			roleName: sql<string | null>`${role.name}`.as('role_name'),
			permission: sql<string>`${rolePermission.permission}`.as('permission')
		})
		.from(document)
		.innerJoin(membership, active(document.organizationId))
		.innerJoin(
			role,
			and(eq(role.id, membership.roleId), eq(role.organizationId, document.organizationId))
		)
		.innerJoin(rolePermission, eq(rolePermission.roleId, role.id))
		.where(
			and(
				narrow,
				notExists(
					db
						.select({ one: sql`1` })
						.from(documentDepartment)
						.where(eq(documentDepartment.documentId, document.id))
				)
			)
		);

	const inDepartment = db
		.select({
			documentId: document.id,
			accountId: membership.accountId,
			createdAt: document.createdAt,
			source: sql<Source>`${text('department')}`.as('source'),
			via: sql<string | null>`${department.name}`.as('via'),
			roleName: sql<string | null>`${role.name}`.as('role_name'),
			permission: sql<string>`${rolePermission.permission}`.as('permission')
		})
		.from(document)
		.innerJoin(documentDepartment, eq(documentDepartment.documentId, document.id))
		.innerJoin(
			department,
			and(
				eq(department.id, documentDepartment.departmentId),
				eq(department.organizationId, document.organizationId)
			)
		)
		.innerJoin(departmentMember, eq(departmentMember.departmentId, department.id))
		.innerJoin(
			membership,
			and(eq(membership.accountId, departmentMember.accountId), active(document.organizationId))
		)
		.innerJoin(
			role,
			and(eq(role.id, department.roleId), eq(role.organizationId, document.organizationId))
		)
		.innerJoin(rolePermission, eq(rolePermission.roleId, role.id))
		.where(narrow);

	const shared = db
		.select({
			documentId: document.id,
			accountId: membership.accountId,
			createdAt: document.createdAt,
			source: sql<Source>`${text('share')}`.as('source'),
			via: sql<string | null>`null::text`.as('via'),
			roleName: sql<string | null>`${role.name}`.as('role_name'),
			permission: sql<string>`${rolePermission.permission}`.as('permission')
		})
		.from(document)
		.innerJoin(documentShare, eq(documentShare.documentId, document.id))
		.innerJoin(
			membership,
			and(eq(membership.accountId, documentShare.accountId), active(document.organizationId))
		)
		.innerJoin(
			role,
			and(eq(role.id, documentShare.roleId), eq(role.organizationId, document.organizationId))
		)
		.innerJoin(rolePermission, eq(rolePermission.roleId, role.id))
		.where(narrow);

	// The team owner reads everything of the team, and only reads (rule 11).
	const owning = db
		.select({
			documentId: document.id,
			accountId: membership.accountId,
			createdAt: document.createdAt,
			source: sql<Source>`${text('owner')}`.as('source'),
			via: sql<string | null>`null::text`.as('via'),
			roleName: sql<string | null>`null::text`.as('role_name'),
			permission: sql<string>`${text('doc:read')}`.as('permission')
		})
		.from(document)
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.innerJoin(
			membership,
			and(eq(membership.accountId, organization.ownerAccountId), active(document.organizationId))
		)
		.where(narrow);

	return unionAll(team, inDepartment, shared, owning);
}

type Combined = { permissions: Set<Permission>; via: string[]; createdAt: Date };

/** The ONE place the grants add up (rule 8). Keys are `documentId|accountId`. */
function combine(rows: Grant[]): Map<string, Combined & { documentId: string; accountId: string }> {
	const order: Record<Source, number> = { team: 0, department: 1, share: 2, owner: 3 };
	const found = new Map<string, Combined & { documentId: string; accountId: string }>();
	const wording = new Map<string, { rank: number; text: string }[]>();
	for (const row of rows) {
		const key = `${row.documentId}|${row.accountId}`;
		let one = found.get(key);
		if (!one) {
			one = {
				documentId: row.documentId,
				accountId: row.accountId,
				createdAt: row.createdAt,
				permissions: new Set(),
				via: []
			};
			found.set(key, one);
			wording.set(key, []);
		}
		if ((PERMISSIONS as readonly string[]).includes(row.permission))
			one.permissions.add(row.permission as Permission);
		const text =
			row.source === 'team'
				? `Team role: ${row.roleName}`
				: row.source === 'department'
					? `${row.via}: ${row.roleName}`
					: row.source === 'share'
						? `Shared: ${row.roleName}`
						: 'Team owner';
		const list = wording.get(key)!;
		if (!list.some((w) => w.text === text)) list.push({ rank: order[row.source], text });
	}
	for (const [key, one] of found)
		one.via = wording
			.get(key)!
			.sort((a, b) => a.rank - b.rank || a.text.localeCompare(b.text))
			.map((w) => w.text);
	return found;
}

/**
 * The UNION (rule 8) of:
 *  - the person's team role — only when the document is in no department (rule 5);
 *  - each department the document is in AND the person belongs to: that department's role;
 *  - the role of a direct share of this document with this person;
 *  - 'doc:read' when the person owns the document's team (rule 11) — that alone; owning adds nothing else.
 * EMPTY when: id not a uuid; no such document; the document has no team (the public example included);
 * the person has no ACTIVE membership in the DOCUMENT's own team (signed out, removed, other team, no team).
 * Departments, roles and shares count only when they belong to the document's own team (defence in depth).
 */
export async function permissionsOn(
	db: Db,
	accountId: string,
	documentId: string
): Promise<Set<Permission>> {
	if (!isId(accountId) || !isId(documentId)) return new Set();
	const rows = await grantRows(db, { accountId, documentId });
	return (
		combine(rows).get(`${documentId.toLowerCase()}|${accountId.toLowerCase()}`)?.permissions ??
		new Set()
	);
}

export async function can(
	db: Db,
	accountId: string,
	documentId: string,
	permission: Permission
): Promise<boolean> {
	return (await permissionsOn(db, accountId, documentId)).has(permission);
}

/**
 * Every document the person holds doc:read on, oldest first (created_at, id), in ONE query by the same
 * rules. For every id: included ⟺ permissionsOn(...).has('doc:read'). A test holds the two together.
 */
export async function readableDocumentIds(db: Db, accountId: string): Promise<string[]> {
	if (!isId(accountId)) return [];
	const rows = await grantRows(db, { accountId });
	return [...combine(rows).values()]
		.filter((c) => c.permissions.has('doc:read'))
		.sort(
			(a, b) =>
				a.createdAt.getTime() - b.createdAt.getTime() ||
				(a.documentId < b.documentId ? -1 : a.documentId > b.documentId ? 1 : 0)
		)
		.map((c) => c.documentId);
}

export type ReachPerson = {
	accountId: string;
	/** The member's email when the viewer is the team owner; their label ("Member 3") for everyone else. */
	name: string;
	you: boolean;
	isOwner: boolean;
	/** What they can do here, in PERMISSIONS order. Never empty: only people who can read are listed. */
	permissions: Permission[];
	/** Each source in words: 'Team role: Viewer' | 'HR: Editor' | 'Shared: Viewer' | 'Team owner'. */
	via: string[];
};

export type DocumentReach = {
	/** 'team' = in no department, open to the whole team by team role. */
	scope: 'team' | 'departments';
	departments: { id: string; name: string; roleName: string }[];
	/** `name` follows ReachPerson.name's rule. */
	shares: { accountId: string; name: string; roleId: string; roleName: string }[];
	/** Everyone who can read it now: the team owner first, then by label. */
	people: ReachPerson[];
	/** The owner's forms. Null for everyone else, so the page renders no controls. */
	manage: {
		departments: { id: string; name: string; roleName: string; placed: boolean }[];
		roles: { id: string; name: string }[];
		/** Active members other than the owner, in none of its departments and without a share. [] when scope is 'team'. */
		shareable: { accountId: string; name: string }[];
	} | null;
};

/** The official text, also drawn: links resolve only to documents of the same team the viewer can read. */
export type ShownDocument = DocumentView & { html: SafeHtml };

export type DocumentPage = {
	document: ShownDocument;
	/** True when the viewer has a draft of their own on it. */
	hasDraft: boolean;
	/** This person's permissions here, in PERMISSIONS order; always holds 'doc:read'. */
	permissions: Permission[];
	reach: DocumentReach;
};

const inOrder = (permissions: Set<Permission>) => PERMISSIONS.filter((p) => permissions.has(p));
const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
const BUILT_IN_ORDER = ['Viewer', 'Editor', 'Approver'];

/** Who reaches a document and how; the owner also gets the forms. Only called once the viewer can read it. */
async function reachOf(
	db: Db,
	viewerId: string,
	documentId: string,
	organizationId: string
): Promise<DocumentReach> {
	const [team] = await db
		.select({ ownerId: organization.ownerAccountId })
		.from(organization)
		.where(eq(organization.id, organizationId));
	const viewerIsOwner = team?.ownerId === viewerId;
	const members = await db
		.select({
			accountId: membership.accountId,
			label: membership.label,
			email: account.email
		})
		.from(membership)
		.innerJoin(account, eq(account.id, membership.accountId))
		.where(and(eq(membership.organizationId, organizationId), isNull(membership.removedAt)));
	const nameOf = (id: string) => {
		const m = members.find((x) => x.accountId === id);
		return m ? (viewerIsOwner ? m.email : m.label) : '';
	};
	const labelOf = (id: string) => members.find((x) => x.accountId === id)?.label ?? '';

	const placed = await db
		.select({ id: department.id, name: department.name, roleName: role.name })
		.from(documentDepartment)
		.innerJoin(
			department,
			and(
				eq(department.id, documentDepartment.departmentId),
				eq(department.organizationId, organizationId)
			)
		)
		.innerJoin(role, and(eq(role.id, department.roleId), eq(role.organizationId, organizationId)))
		.where(eq(documentDepartment.documentId, documentId))
		.orderBy(asc(department.name));
	const shareRows = await db
		.select({
			accountId: documentShare.accountId,
			roleId: role.id,
			roleName: role.name
		})
		.from(documentShare)
		.innerJoin(
			membership,
			and(
				eq(membership.accountId, documentShare.accountId),
				eq(membership.organizationId, organizationId),
				isNull(membership.removedAt)
			)
		)
		.innerJoin(
			role,
			and(eq(role.id, documentShare.roleId), eq(role.organizationId, organizationId))
		)
		.where(eq(documentShare.documentId, documentId));
	const shares = shareRows
		.map((s) => ({ ...s, name: nameOf(s.accountId) }))
		.sort((a, b) => natural(labelOf(a.accountId), labelOf(b.accountId)));

	const combined = combine(await grantRows(db, { documentId }));
	const people: ReachPerson[] = [...combined.values()]
		.filter((c) => c.permissions.has('doc:read'))
		.map((c) => ({
			accountId: c.accountId,
			name: nameOf(c.accountId),
			you: c.accountId === viewerId,
			isOwner: c.accountId === team?.ownerId,
			permissions: inOrder(c.permissions),
			via: c.via
		}))
		.sort(
			(a, b) =>
				Number(b.isOwner) - Number(a.isOwner) || natural(labelOf(a.accountId), labelOf(b.accountId))
		);

	let manage: DocumentReach['manage'] = null;
	if (viewerIsOwner) {
		const departments = await db
			.select({ id: department.id, name: department.name, roleName: role.name })
			.from(department)
			.innerJoin(role, eq(role.id, department.roleId))
			.where(eq(department.organizationId, organizationId))
			.orderBy(asc(department.name));
		const roles = await db
			.select({ id: role.id, name: role.name, builtIn: role.builtIn, createdAt: role.createdAt })
			.from(role)
			.where(eq(role.organizationId, organizationId));
		roles.sort((a, b) =>
			a.builtIn !== b.builtIn
				? a.builtIn
					? -1
					: 1
				: a.builtIn
					? BUILT_IN_ORDER.indexOf(a.name) - BUILT_IN_ORDER.indexOf(b.name)
					: a.createdAt.getTime() - b.createdAt.getTime() || natural(a.name, b.name)
		);
		let shareable: { accountId: string; name: string }[] = [];
		if (placed.length > 0) {
			const inside = new Set(
				(
					await db
						.select({
							accountId: departmentMember.accountId,
							departmentId: departmentMember.departmentId
						})
						.from(departmentMember)
						.innerJoin(
							documentDepartment,
							eq(documentDepartment.departmentId, departmentMember.departmentId)
						)
						.where(eq(documentDepartment.documentId, documentId))
				).map((r) => r.accountId)
			);
			const shared = new Set(shares.map((s) => s.accountId));
			shareable = members
				// The owner already reads every team document (rule 11): a share would add nothing to show.
				.filter(
					(m) =>
						m.accountId !== team?.ownerId && !inside.has(m.accountId) && !shared.has(m.accountId)
				)
				.sort((a, b) => natural(a.label, b.label))
				.map((m) => ({ accountId: m.accountId, name: m.email }));
		}
		manage = {
			departments: departments.map((d) => ({
				...d,
				placed: placed.some((p) => p.id === d.id)
			})),
			roles: roles.map((r) => ({ id: r.id, name: r.name })),
			shareable
		};
	}

	return {
		scope: placed.length > 0 ? 'departments' : 'team',
		departments: placed,
		shares: shares.map((s) => ({
			accountId: s.accountId,
			name: s.name,
			roleId: s.roleId,
			roleName: s.roleName
		})),
		people,
		manage
	};
}

/**
 * The documents of this team the person can read, by title (ids are trusted only as far as the access
 * check: the list is `readableDocumentIds` narrowed to the team). Used for `[[` suggestions and link
 * resolving; `exceptId` leaves one out.
 */
export async function linkTargets(
	db: Db,
	accountId: string,
	organizationId: string,
	exceptId?: string
): Promise<{ id: string; title: string }[]> {
	const ids = (await readableDocumentIds(db, accountId)).filter((id) => id !== exceptId);
	if (ids.length === 0) return [];
	return db
		.select({ id: document.id, title: document.title })
		.from(document)
		.where(and(inArray(document.id, ids), eq(document.organizationId, organizationId)))
		.orderBy(asc(document.title), asc(document.id));
}

/** NULL for unknown, malformed, unreadable, other-team and team-less ids ALIKE: the page makes every null the same 404. */
export async function openDocument(
	db: Db,
	accountId: string,
	documentId: string
): Promise<DocumentPage | null> {
	const permissions = await permissionsOn(db, accountId, documentId);
	if (!permissions.has('doc:read')) return null;
	const [row] = await db
		.select({ organizationId: document.organizationId })
		.from(document)
		.where(eq(document.id, documentId));
	if (!row?.organizationId) return null;
	const view = await readDocument(db, documentId);
	if (!view) return null;
	const targets = await linkTargets(db, accountId, row.organizationId);
	const byTitle = new Map(targets.map((t) => [t.title.toLowerCase(), t]));
	const html = render(view.markdown, {
		resolveLink: (title) => {
			const found = byTitle.get(title.trim().toLowerCase());
			return found ? { href: `/documents/${found.id}`, title: found.title } : null;
		}
	});
	const hasDraft =
		(await db.$count(
			draft,
			and(eq(draft.documentId, documentId), eq(draft.accountId, accountId))
		)) > 0;
	return {
		document: { ...view, html },
		hasDraft,
		permissions: inOrder(permissions),
		reach: await reachOf(db, accountId, documentId, row.organizationId)
	};
}

/** For /documents and /dashboard: readable documents, oldest first. [] with no team. Never the example, never another team's. */
export async function listDocumentsFor(db: Db, accountId: string): Promise<DocumentListing[]> {
	const ids = await readableDocumentIds(db, accountId);
	return listDocumentsIn(db, ids);
}

/** /example only, no account: DEMO_DOCUMENT_ID, and only while it belongs to no team; otherwise null. */
export async function readExample(db: Db): Promise<ShownDocument | null> {
	const [row] = await db
		.select({ organizationId: document.organizationId })
		.from(document)
		.where(eq(document.id, DEMO_DOCUMENT_ID));
	if (!row || row.organizationId !== null) return null;
	const view = await readDocument(db, DEMO_DOCUMENT_ID);
	return view ? { ...view, html: render(view.markdown) } : null;
}
