/**
 * Who may do what with a document (ADR-0013 rules 4, 5, 8, 11). The ONLY place that decides: routes (and
 * later agent tools) ask it; nothing else reads document_department, document_share or role_permission to
 * decide access. Membership is looked up at call time, so a role change, a department change or a removal
 * applies at the person's next request (rule 12). One combine() (lib/access/reach.ts) adds grants up for permissionsOn, the reach
 * list and the new-document preview: no second copy of the rules.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, notExists, sql } from 'drizzle-orm';
import { unionAll } from 'drizzle-orm/pg-core';
import {
	extractLinks,
	linkFinder,
	render,
	type LinkTarget,
	type SafeHtml
} from '#lib/documents/markdown/index.ts';
import {
	combine,
	inOrder,
	natural,
	type Grant,
	type ReachPerson,
	type Source
} from '#lib/access/reach.ts';
import type { Permission } from '#lib/permissions.ts';
import {
	department,
	departmentMember,
	permission as permissionRow,
	document,
	draft,
	documentDepartment,
	documentShare,
	event,
	membership,
	organization,
	role,
	rolePermission,
	account
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { DEMO_DOCUMENT_ID } from '#lib/server/documents/demo-id.ts';
import {
	readDocument,
	listArchivedIn,
	listDocumentsIn,
	type ArchivedListing,
	type DocumentListing,
	type DocumentView
} from '#lib/server/documents/read.ts';

/** Old titles looked up for one text: far more than a document that people wrote links by. */
const MOST_OLD_NAMES = 500;

const isId = (value: unknown): value is string =>
	typeof value === 'string' &&
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/**
 * Every grant there is, one row for each permission each source gives, in ONE query. Every join pins the
 * team: a role, department, share or membership of another team than the document's own grants nothing,
 * and only an ACTIVE membership in the document's team counts. `accountId` / `documentId` narrow it.
 * A document with any placement row is not "open to the team", whoever the row names.
 */
function grantRows(
	db: Db,
	only: { accountId?: string; documentId?: string; inUse?: boolean }
): Promise<Grant[]> {
	// Lists leave archived documents out; permissionsOn and can never do, so one can still be brought back.
	const narrow = and(
		isNotNull(document.organizationId),
		only.inUse ? isNull(document.archivedAt) : undefined,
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

	// A solo document (ADR-0044 rule 6): no team, and it names its owner, who holds every permission on it and
	// is the only one who holds anything. An owner whose account was deleted holds nothing, so their documents
	// are read by nobody (rule 9). The public example names no owner and so is in none of these.
	const solo = db
		.select({
			documentId: document.id,
			accountId: sql<string>`${document.ownerAccountId}`.as('account_id'),
			createdAt: document.createdAt,
			source: sql<Source>`${text('solo')}`.as('source'),
			via: sql<string | null>`null::text`.as('via'),
			roleName: sql<string | null>`null::text`.as('role_name'),
			permission: sql<string>`${permissionRow.name}`.as('permission')
		})
		.from(document)
		.innerJoin(account, eq(account.id, document.ownerAccountId))
		.innerJoin(permissionRow, sql`true`)
		.where(
			and(
				isNull(document.organizationId),
				isNotNull(document.ownerAccountId),
				isNull(account.deletedAt),
				only.inUse ? isNull(document.archivedAt) : undefined,
				only.documentId ? eq(document.id, only.documentId) : undefined,
				only.accountId ? eq(document.ownerAccountId, only.accountId) : undefined
			)
		);

	return unionAll(team, inDepartment, shared, owning, solo);
}

/**
 * The UNION (rule 8) of:
 *  - the person's team role — only when the document is in no department (rule 5);
 *  - each department the document is in AND the person belongs to: that department's role;
 *  - the role of a direct share of this document with this person;
 *  - 'doc:read' when the person owns the document's team (rule 11) — that alone; owning adds nothing else;
 *  - every permission, for the owner of a solo document (ADR-0044 rule 6), and nobody else.
 * EMPTY when: id not a uuid; no such document; the document has no team and no owner (the public example), or is a solo document of someone else's, or of
 * an account that was deleted;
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

/** Everyone who holds `permission` on the document now: the same rules, asked the other way round. */
export async function holdersOf(
	db: Db,
	documentId: string,
	permission: Permission
): Promise<Set<string>> {
	if (!isId(documentId)) return new Set();
	const rows = await grantRows(db, { documentId });
	return new Set(
		[...combine(rows).values()].filter((c) => c.permissions.has(permission)).map((c) => c.accountId)
	);
}

/** Every document the person holds `permission` on and can read. */
export async function documentIdsWith(
	db: Db,
	accountId: string,
	permission: Permission
): Promise<Set<string>> {
	if (!isId(accountId)) return new Set();
	const rows = await grantRows(db, { accountId });
	return new Set(
		[...combine(rows).values()]
			.filter((c) => c.permissions.has('doc:read') && c.permissions.has(permission))
			.map((c) => c.documentId)
	);
}

/**
 * Every document in use the person holds doc:read on, oldest first (created_at, id), in ONE query by the
 * same rules. For every id: included ⟺ permissionsOn(...).has('doc:read') and the document is not
 * archived. A test holds the two together.
 */
export async function readableDocumentIds(db: Db, accountId: string): Promise<string[]> {
	if (!isId(accountId)) return [];
	const rows = await grantRows(db, { accountId, inUse: true });
	return [...combine(rows).values()]
		.filter((c) => c.permissions.has('doc:read'))
		.sort(
			(a, b) =>
				a.createdAt.getTime() - b.createdAt.getTime() ||
				(a.documentId < b.documentId ? -1 : a.documentId > b.documentId ? 1 : 0)
		)
		.map((c) => c.documentId);
}

/**
 * The documents in use the person can read ONLY because of a direct share: no team role, department or
 * team ownership gives them doc:read. A subset of `readableDocumentIds`, worked out from the same grants.
 */
export async function readableOnlyByShare(db: Db, accountId: string): Promise<Set<string>> {
	if (!isId(accountId)) return new Set();
	const rows = await grantRows(db, { accountId, inUse: true });
	const sources = new Map<string, Set<Source>>();
	for (const row of rows) {
		if (row.permission !== 'doc:read') continue;
		const found = sources.get(row.documentId) ?? new Set<Source>();
		found.add(row.source);
		sources.set(row.documentId, found);
	}
	return new Set(
		[...sources].filter(([, s]) => s.size === 1 && s.has('share')).map(([documentId]) => documentId)
	);
}

export type { ReachPerson };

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
	/** A solo document (ADR-0044): no team, only its owner reads it. Its reach is only the owner. */
	solo: boolean;
};

const BUILT_IN_ORDER = ['Viewer', 'Editor', 'Approver'];

/** Who reaches a document and how; the owner also gets the forms. Only called once the viewer can read it. */
async function reachOf(
	db: Db,
	viewerId: string,
	documentId: string,
	organizationId: string,
	combined: ReturnType<typeof combine>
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
 * resolving.
 *
 * `text`: a text whose links are about to be resolved. A document it names by a title that has changed
 * since comes with that title in `was` (ADR-0014 rule 7). The record is asked only for the names no
 * document has now, so a text whose links are all current costs nothing more.
 */
export async function linkTargets(
	db: Db,
	accountId: string,
	organizationId: string | null,
	text = ''
): Promise<LinkTarget[]> {
	const ids = await readableDocumentIds(db, accountId);
	if (ids.length === 0) return [];
	// No team: the person's own solo documents, which only they read (ADR-0044), and nothing of a team.
	const targets: LinkTarget[] = await db
		.select({ id: document.id, title: document.title })
		.from(document)
		.where(
			and(
				inArray(document.id, ids),
				organizationId === null
					? isNull(document.organizationId)
					: eq(document.organizationId, organizationId)
			)
		)
		.orderBy(asc(document.title), asc(document.id));
	// A solo document's old titles are not looked up: its links go by the title it has now.
	if (!text.includes('[[') || organizationId === null) return targets;

	const find = linkFinder(targets);
	const unknown = new Map<string, string>();
	for (const { title } of extractLinks(text))
		if (!find(title)) unknown.set(title.toLowerCase(), title);
	if (unknown.size === 0) return targets;
	const name = sql`lower(${event.before})`;
	// Whoever has the name now, or else gave it up last, has its links, readable here or not: a link
	// never moves to another document because the reader may not see the right one.
	const renamed = await db
		.selectDistinctOn([name], { id: event.documentId, title: event.before })
		.from(event)
		.where(
			and(
				eq(event.organizationId, organizationId),
				eq(event.type, 'document.renamed'),
				inArray(
					name,
					[...unknown.values()].slice(0, MOST_OLD_NAMES).map((title) => sql`lower(${title})`)
				),
				notExists(
					db
						.select({ id: document.id })
						.from(document)
						.where(
							and(
								eq(document.organizationId, organizationId),
								sql`lower(${document.title}) = ${name}`
							)
						)
				)
			)
		)
		.orderBy(name, desc(event.id));
	for (const { id, title } of renamed) {
		const target = targets.find((t) => t.id === id);
		if (target && title) (target.was ??= []).push(title);
	}
	return targets;
}

/** True for a document of no team: a solo document (ADR-0044), its owner’s alone. False for anything else, unknown ids too. */
export async function isSoloDocument(db: Db, documentId: string): Promise<boolean> {
	if (!isId(documentId)) return false;
	const [row] = await db
		.select({ organizationId: document.organizationId })
		.from(document)
		.where(eq(document.id, documentId));
	return !!row && row.organizationId === null;
}

/**
 * NULL for unknown, malformed, unreadable, other-team and team-less ids ALIKE: the page makes every null the same 404.
 * `line`: draw each block with a link to its record, `?line=<id>` on the same page (TSK-B808FA); `selected` is the one shown.
 */
export async function openDocument(
	db: Db,
	accountId: string,
	documentId: string,
	line?: { selected: string | null }
): Promise<DocumentPage | null> {
	if (!isId(accountId) || !isId(documentId)) return null;
	// Who holds what here is read once: it answers this person's access, as `permissionsOn` does, and
	// is the list of who reaches the document below.
	const combined = combine(await grantRows(db, { documentId }));
	const permissions =
		combined.get(`${documentId.toLowerCase()}|${accountId.toLowerCase()}`)?.permissions ??
		new Set<Permission>();
	if (!permissions.has('doc:read')) return null;
	const [row] = await db
		.select({ organizationId: document.organizationId })
		.from(document)
		.where(eq(document.id, documentId));
	if (!row) return null;
	// Holding doc:read on a document of no team means it is the person's own solo document (grantRows).
	const solo = row.organizationId === null;
	const read = await readDocument(db, documentId);
	if (!read) return null;
	// The rows the text was joined from name the blocks; they are not sent on to the page.
	const { sections, ...view } = read;
	// Only a text with a [[link]] in it needs the documents it could point at.
	const find = view.markdown.includes('[[')
		? linkFinder(await linkTargets(db, accountId, row.organizationId, view.markdown))
		: () => null;
	const html = render(view.markdown, {
		resolveLink: (title) => {
			const found = find(title);
			return found ? { href: `/documents/${found.id}`, title: found.title } : null;
		},
		// A solo document has no record page to link its blocks to.
		...(line && !solo
			? {
					lines: {
						sections,
						href: (id: string) => `?line=${id}#line-record`,
						selected: line.selected
					}
				}
			: {})
	});
	const hasDraft =
		(await db.$count(
			draft,
			and(eq(draft.documentId, documentId), eq(draft.accountId, accountId))
		)) > 0;
	return {
		document: { ...view, html },
		hasDraft,
		// An archived document is read-only: nothing that changes its text is offered. doc:delete stays, to restore it.
		permissions: inOrder(
			view.archivedAt
				? new Set([...permissions].filter((p) => p !== 'doc:edit' && p !== 'doc:approve'))
				: permissions
		),
		solo,
		reach: row.organizationId
			? await reachOf(db, accountId, documentId, row.organizationId, combined)
			: {
					scope: 'team',
					departments: [],
					shares: [],
					people: [
						{
							accountId,
							name: '',
							you: true,
							isOwner: true,
							permissions: inOrder(permissions),
							via: ['Your own document']
						}
					],
					manage: null
				}
	};
}

/** The ids among these that belong to no team: a person's own solo documents, once they come from the access check. */
async function soloAmong(db: Db, ids: string[]): Promise<Set<string>> {
	if (ids.length === 0) return new Set();
	const rows = await db
		.select({ id: document.id })
		.from(document)
		.where(and(inArray(document.id, ids), isNull(document.organizationId)));
	return new Set(rows.map((r) => r.id));
}

/**
 * For /documents and /dashboard: the team's readable documents, oldest first. [] with no team. Never the
 * example, never another team's, and never the person's own solo documents, which are listed apart
 * (`listOwnDocumentsFor`, ADR-0044 rule 7).
 */
export async function listDocumentsFor(db: Db, accountId: string): Promise<DocumentListing[]> {
	const ids = await readableDocumentIds(db, accountId);
	const own = await soloAmong(db, ids);
	return listDocumentsIn(
		db,
		ids.filter((id) => !own.has(id))
	);
}

/** "Your own documents" (TSK-1EF96C): the solo documents in use that this person owns, oldest first. */
export async function listOwnDocumentsFor(db: Db, accountId: string): Promise<DocumentListing[]> {
	const ids = await readableDocumentIds(db, accountId);
	const own = await soloAmong(db, ids);
	return listDocumentsIn(
		db,
		ids.filter((id) => own.has(id))
	);
}

/** Whether the person holds doc:delete on any document they can read: whether they have an Archived list. */
export async function mayArchiveAny(db: Db, accountId: string): Promise<boolean> {
	return (await documentIdsWith(db, accountId, 'doc:delete')).size > 0;
}

/**
 * The archived documents the person may bring back: those they hold doc:read and doc:delete on, oldest
 * first. Null exactly when `mayArchiveAny` is false: they have no such list.
 */
export async function listArchivedFor(
	db: Db,
	accountId: string
): Promise<ArchivedListing[] | null> {
	const ids = await documentIdsWith(db, accountId, 'doc:delete');
	return ids.size === 0 ? null : listArchivedIn(db, [...ids]);
}

/** /example only, no account: DEMO_DOCUMENT_ID, and only while it belongs to no team; otherwise null. */
export async function readExample(db: Db): Promise<ShownDocument | null> {
	const [row] = await db
		.select({ organizationId: document.organizationId })
		.from(document)
		.where(eq(document.id, DEMO_DOCUMENT_ID));
	if (!row || row.organizationId !== null) return null;
	const read = await readDocument(db, DEMO_DOCUMENT_ID);
	if (!read) return null;
	// Without the rows the blocks are named from: the example page does not need them.
	const { id, title, version, markdown, steps, record, archivedAt } = read;
	return {
		id,
		title,
		version,
		markdown,
		steps,
		record,
		archivedAt,
		html: render(markdown)
	};
}
