/**
 * Writing documents (ADR-0014; epic "SOP Editor With Drafts"). A document's official text is its
 * sections in order: each section one top-level Markdown block, its `text` the block's exact source,
 * so the official Markdown is the sections' texts joined with ''. A person with doc:edit keeps one
 * private draft per document (the whole Markdown); submitting it with a reason turns it into block
 * changes against the version it started from, which become official at once, or, where the approval gate
 * is on, wait to be agreed to (`#lib/server/rounds`, ADR-0018).
 *
 * Rules every function here keeps:
 * - Looks the actor up itself; every id is checked against the actor's access through
 *   `#lib/server/access` (permissionsOn), never trusted. No doc:edit on a document → the same answer as
 *   a document that does not exist (null from readers, NOT_FOUND from writers), so nothing tells an
 *   outsider a document exists.
 * - A draft is private: only its own author can read, save, review, submit or discard it, and nothing
 *   (event, listing, count, error text) tells anyone else that it exists or what is in it. Saving or
 *   discarding a draft writes NO event: a draft is the author's workspace, like a session, not the
 *   document's state. Submitting is the document's change and goes through record() (ADR-0005).
 * - Every write that changes a document locks its row (`select … for update`) inside the transaction,
 *   then re-checks what it read before (as access/manage.ts does).
 * - Text over MAX_DOCUMENT_BYTES (UTF-8) or MAX_BLOCKS blocks is refused in words, before any diff.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
	closestEach,
	diffBlocks,
	splitBlocks,
	validateTitle,
	type Change,
	type LinkTarget
} from '#lib/documents/markdown/index.ts';
import { natural } from '#lib/access/reach.ts';
import { PERMISSIONS, type Permission } from '#lib/permissions.ts';
import { checkEmail } from '#lib/server/accounts/index.ts';
import { holdersOf, linkTargets, permissionsOn } from '#lib/server/access/index.ts';
import { asChangesFromEvents } from '#lib/server/checks/changes.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import {
	account,
	department,
	departmentMember,
	document,
	documentDepartment,
	documentShare,
	event,
	draft,
	invite,
	membership,
	newDraft,
	organization,
	role,
	rolePermission,
	section
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ownerWait } from '#lib/server/documents/owner.ts';
import {
	advanceDocument,
	draftRevises,
	gateOf,
	submitForAgreement
} from '#lib/server/rounds/index.ts';
import { stepsOf } from '#lib/server/rounds/merge.ts';
import { enqueueDirectCheck } from '#lib/server/rounds/pass.ts';
import { collided } from '#lib/server/errors.ts';
import {
	NOT_FOUND,
	foreignKeyViolation,
	isId,
	memberOf,
	problem,
	uniqueViolation,
	type Done,
	type Member,
	type Problem
} from '#lib/server/team/index.ts';
import { arrange, lockDocument, rewrite, sectionsOf, STALE, Stop } from './rewrite.ts';
import { checkText } from './text.ts';
import {
	baseSteps,
	GONE,
	changedSince,
	lastOfficial,
	removalsOf,
	removedSectionsOf,
	type Removal,
	together,
	touchedSteps,
	type Choice,
	type Clash,
	type Since
} from './since.ts';
import { alreadyCalled, SOLO_LABEL, soloTitleTaken, titleTaken } from './titles.ts';

export { SOLO_LABEL };

/** A role a creator may hand out at creation: the built-in Viewer or Editor, with what it allows. */
export type ShareRole = { id: string; name: string; permissions: Permission[] };

/** Where this person may make a new document, and whom they may give it to (ADR-0016). */
export type CreatePlaces = {
	/** True when their TEAM role holds doc:edit: the document may be open to the whole team. */
	team: boolean;
	/**
	 * Where they may place it, by name, with what each department's role allows: the departments they
	 * are in whose role holds doc:edit; the team owner, every department.
	 */
	departments: { id: string; name: string; roleName: string; permissions: Permission[] }[];
	/**
	 * The team's active members, themselves too (`you`), in label order, as the document's "Who can
	 * see this" list orders them: named by email for the team owner and by label for everyone else.
	 * They share with the others. `departmentIds` holds only departments listed above. `teamRole`,
	 * what an open-to-the-team document gives them, only when `team` is true and the role reads:
	 * what any reader of such a document already sees in its list.
	 */
	people: {
		accountId: string;
		name: string;
		you: boolean;
		isOwner: boolean;
		teamRole: { name: string; permissions: Permission[] } | null;
		departmentIds: string[];
	}[];
	/** Viewer, then Editor. */
	roles: ShareRole[];
	/** Only the team owner invites people from outside the team. */
	isOwner: boolean;
	/**
	 * True for an account in no team (ADR-0044): its document has only itself on it, so there is no department,
	 * person, role or invite to choose. False for everyone in a team, whatever their role allows.
	 */
	solo: boolean;
};

export type CreateInput = {
	title: string;
	text: string;
	/** Empty: open to the whole team. */
	departmentIds: string[];
	shares?: { accountId: string; roleId: string }[];
	invites?: { email: string; roleId: string }[];
	/** The author's draft of this new document (ADR-0017): removed in the same change. */
	draftId?: string | null;
};

/** A personal invite link made with a document: its token is shown once, then only its hash is kept. */
export type MadeInvite = { email: string; token: string; expiresAt: Date };

/** A document this person can read in their team, for `[[` suggestions and for resolving links. */
export type { LinkTarget };

export type EditorView = {
	document: { id: string; title: string; version: number };
	/** The official Markdown now (sections joined). */
	official: string;
	/** This person's own draft, or null when they have none. */
	draft: { text: string; baseVersion: number; savedAt: Date } | null;
	/** True when the draft started from an older version than the official one now. */
	stale: boolean;
	/** Readable documents of the team, this one included, by title (for preview links and `[[`). */
	links: LinkTarget[];
};

/** One change shown before submitting. `layoutOnly`: only blank lines or trailing spaces differ. */
export type ReviewChange = Change & { layoutOnly?: boolean };

export type Review = {
	baseVersion: number;
	/** When the draft was last saved (ISO). The review form sends it back, so a later save is noticed. */
	savedAt: string;
	/** Every change the draft makes, in the order diffBlocks gives them. Empty when the draft matches. */
	changes: ReviewChange[];
	/** One for each change: the step only gets another number, because steps came or went above it. */
	renumbered: boolean[];
	/** True when the official text moved on since the draft started: submitting is refused until saved again. */
	stale: boolean;
	/**
	 * One for each change: who made the newer official change this one replaces, and when, or null. Only for a
	 * step the draft changes, whose words changed in the document since the draft started (ADR-0038 rule 13).
	 */
	replaces: (Replaced | null)[];
};

/**
 * A step of the review that puts the draft's words over someone else's newer ones. `who` and `at` are null when the
 * record does not say (the mark is never left out for that). `undoes`: the step puts back one that someone took out.
 */
export type Replaced = { who: string | null; at: Date | null; undoes: boolean };

/** What a stale draft that knows its base shows: what became official since, and what needs a choice. */
export type DraftSince = {
	since: Since;
	/** Steps the draft and someone else both changed, with the two versions side by side. */
	clashes: Clash[];
	/** True when the draft's changes cannot be put on the newer text at all (a step they depend on is gone). */
	cannot: boolean;
};

export const NOT_STALE =
	'Your draft already starts from the newest version. What was typed on the older page was not kept.';
/** A page older than the saved draft sent its words: they are not stored over what is saved (nothing is reverted unseen). */
export const OLDER_PAGE =
	'This page is older than your saved draft, so what you typed here was not kept. Your saved draft is shown.';
const CHOOSE =
	'Some steps were changed both by you and by someone else. Choose whose words to keep for each of them, then try again.';
const CANNOT =
	'Your changes cannot be put on the newer version by themselves: a step they depend on has changed too much. Read the current version, copy any words you want to keep, and start from it.';

const DRAFT_MOVED = 'Your draft changed since you looked at the changes. Look at them again.';
const NO_REASON = 'Say why you are making this change.';
const NO_CHANGE = 'Nothing has changed.';
const NO_DRAFT = 'You have no draft of this document to submit.';
const OPEN_TO_TEAM = 'It is open to the whole team already: everyone in the team can read it.';
/** The roles a creator may give (ADR-0016 rule 5), in the order they are offered. */
const SHAREABLE_ROLES = ['Viewer', 'Editor'];
const MAX_DEPARTMENTS = 50;
const MAX_SHARES = 100;
const MAX_INVITES = 20;
const INVITE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** Distinct ids, or null when the list is not a list of ids or is too long. */
function idList(value: unknown): string[] | null {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value) || value.length > MAX_DEPARTMENTS || !value.every(isId)) return null;
	return [...new Set(value)];
}

/**
 * The document when it is in use and the actor holds doc:edit on it: one of their team's (`member` is their place in
 * it), or their own solo document (`member` is null: it has no team, and nobody to ask or to check it, ADR-0044
 * rule 6). Anything else is null, the same answer as for a document that does not exist.
 */
async function editable(db: Db, actorId: string, documentId: unknown) {
	if (!isId(documentId)) return null;
	const [doc] = await db
		.select({
			id: document.id,
			title: document.title,
			version: document.version,
			archivedAt: document.archivedAt,
			organizationId: document.organizationId,
			ownerAccountId: document.ownerAccountId
		})
		.from(document)
		.where(eq(document.id, documentId));
	// An archived document is read-only: no draft, no submission, until it is brought back.
	if (!doc || doc.archivedAt) return null;
	const solo = doc.organizationId === null && doc.ownerAccountId === actorId;
	const member = solo ? null : await memberOf(db, actorId);
	if (!solo && (!member || member.organizationId !== doc.organizationId)) return null;
	if (!(await permissionsOn(db, actorId, doc.id)).has('doc:edit')) return null;
	return { member, doc: { id: doc.id, title: doc.title, version: doc.version } };
}

/** Whether the document is archived now. Asked under its row lock, so an archive cannot slip in after. */
const archivedNow = async (db: Db, documentId: string) =>
	(
		await db.select({ at: document.archivedAt }).from(document).where(eq(document.id, documentId))
	)[0]?.at != null;

const draftOf = async (db: Db, documentId: string, accountId: string) =>
	(
		await db
			.select()
			.from(draft)
			.where(and(eq(draft.documentId, documentId), eq(draft.accountId, accountId)))
	)[0] ?? null;

/**
 * Where the actor may make a document, and whom they may give it to (ADR-0016). All empty when they are
 * in no team or hold doc:edit nowhere: then they see nobody.
 */
/**
 * The actor's membership when they may create documents somewhere in their team (the whole team, or
 * a department they may place documents in), else null. Asked on every save of a new draft.
 */
export async function mayCreate(db: Db, actorId: string) {
	const member = await memberOf(db, actorId);
	if (!member) return null;
	const places = await createPlaces(db, actorId);
	return places.team || places.departments.length > 0 ? member : null;
}

export async function createPlaces(db: Db, actorId: string): Promise<CreatePlaces> {
	const none: CreatePlaces = {
		team: false,
		departments: [],
		people: [],
		roles: [],
		isOwner: false,
		solo: false
	};
	if (!isId(actorId)) return none;
	const member = await memberOf(db, actorId);
	// No team (ADR-0044): they make documents with only themselves on them, so there is nobody to place or share with.
	if (!member) return { ...none, solo: true };
	const orgId = member.organizationId;
	const permissionRows = await db
		.select({ roleId: rolePermission.roleId, permission: rolePermission.permission })
		.from(rolePermission)
		.innerJoin(role, and(eq(role.id, rolePermission.roleId), eq(role.organizationId, orgId)));
	const permissionsOf = (roleId: string) =>
		PERMISSIONS.filter((p) =>
			permissionRows.some((r) => r.roleId === roleId && r.permission === p)
		);

	const team = permissionsOf(member.roleId).includes('doc:edit');
	const mine = await db
		.select({ departmentId: departmentMember.departmentId })
		.from(departmentMember)
		.where(eq(departmentMember.accountId, actorId));
	const all = await db
		.select({
			id: department.id,
			name: department.name,
			roleId: department.roleId,
			roleName: role.name
		})
		.from(department)
		.innerJoin(role, and(eq(role.id, department.roleId), eq(role.organizationId, orgId)))
		.where(eq(department.organizationId, orgId))
		.orderBy(asc(department.name), asc(department.id));
	// The team owner places documents anywhere (ADR-0013 rule 11); everyone else in their own
	// departments whose role edits.
	const departments = all
		.filter(
			(d) =>
				member.isOwner ||
				(mine.some((m) => m.departmentId === d.id) && permissionsOf(d.roleId).includes('doc:edit'))
		)
		.map((d) => ({
			id: d.id,
			name: d.name,
			roleName: d.roleName,
			permissions: permissionsOf(d.roleId)
		}));
	if (!team && departments.length === 0) return none;

	const roles = (
		await db
			.select({ id: role.id, name: role.name })
			.from(role)
			.where(and(eq(role.organizationId, orgId), eq(role.builtIn, true)))
	)
		.filter((r) => (SHAREABLE_ROLES as readonly string[]).includes(r.name))
		.sort((a, b) => SHAREABLE_ROLES.indexOf(a.name) - SHAREABLE_ROLES.indexOf(b.name))
		.map((r) => ({ ...r, permissions: permissionsOf(r.id) }));

	const [owning] = await db
		.select({ ownerId: organization.ownerAccountId })
		.from(organization)
		.where(eq(organization.id, orgId));
	// Team roles by name, only when the document may be open to the whole team.
	const teamRoles = team
		? await db
				.select({ id: role.id, name: role.name })
				.from(role)
				.where(eq(role.organizationId, orgId))
		: [];
	const members = (
		await db
			.select({
				accountId: membership.accountId,
				label: membership.label,
				email: account.email,
				roleId: membership.roleId
			})
			.from(membership)
			.innerJoin(account, eq(account.id, membership.accountId))
			.where(and(eq(membership.organizationId, orgId), isNull(membership.removedAt)))
	).sort((a, b) => natural(a.label, b.label));
	const placeIds = departments.map((d) => d.id);
	const memberships = placeIds.length
		? await db
				.select({
					accountId: departmentMember.accountId,
					departmentId: departmentMember.departmentId
				})
				.from(departmentMember)
				.where(inArray(departmentMember.departmentId, placeIds))
		: [];
	const people = members.map((m) => {
		const isOwner = m.accountId === owning?.ownerId;
		const teamRole = teamRoles.find((r) => r.id === m.roleId);
		const allows = teamRole ? permissionsOf(teamRole.id) : [];
		return {
			accountId: m.accountId,
			// As on every page: the team owner sees emails, everyone else labels.
			name: member.isOwner ? m.email : m.label,
			you: m.accountId === actorId,
			isOwner,
			teamRole:
				teamRole && allows.includes('doc:read')
					? { name: teamRole.name, permissions: allows }
					: null,
			// Only the departments this person could choose: nothing about the rest of the team.
			departmentIds: memberships
				.filter((d) => d.accountId === m.accountId)
				.map((d) => d.departmentId)
		};
	});
	return { team, departments, people, roles, isOwner: member.isOwner, solo: false };
}

/**
 * A new document in the actor's team (ADR-0016), with who sees it:
 * - `departmentIds` empty → the whole team (needs CreatePlaces.team); else each one of
 *   CreatePlaces.departments, and it is placed in all of them.
 * - `shares`: people of CreatePlaces.people (themselves excepted) outside those departments, each with a role of
 *   CreatePlaces.roles. Only when it is in departments. A creator who is not the team owner gives no
 *   role holding a permission that none of the chosen departments gives them.
 * - `invites` (team owner only): emails from outside the team, each with one of those roles. Each
 *   becomes a personal invite link, for that email, working once, open 7 days: on a document in
 *   departments the person joins as Viewer and gets it shared with the role; on one open to the whole
 *   team they join with the role. The tokens come back once, here.
 * Title through validateTitle, unique in the team ignoring case. Text may be empty; sections =
 * splitBlocks of the normalised text; version 1. One record() call: 'document.created' (after: the
 * title), 'section.added' per block, 'document.placed' per department (after: its name),
 * 'document.shared' per share (after "<label>: <role>") and 'invite.created' per invite (after: the
 * role it gives on the document). Entries name people by label, never by email.
 */
export async function createDocument(
	db: Db,
	actorId: string,
	input: CreateInput,
	now: Date
): Promise<Done<{ id: string; invites: MadeInvite[] }>> {
	const member = await memberOf(db, actorId);
	if (!member) return createSolo(db, actorId, input, now);
	const places = await createPlaces(db, actorId);

	const chosen = idList(input?.departmentIds);
	if (chosen === null) return problem(NOT_FOUND);
	if (chosen.length === 0) {
		if (!places.team)
			return problem(
				'Pick at least one department: your role cannot open a document to the whole team.'
			);
	}
	const placed: CreatePlaces['departments'] = [];
	for (const id of chosen) {
		const found = places.departments.find((d) => d.id === id);
		if (!found) return problem(NOT_FOUND);
		placed.push(found);
	}
	const mine = new Set(placed.flatMap((d) => d.permissions));

	const titled = validateTitle(typeof input?.title === 'string' ? input.title : '');
	if (!titled.ok) return problem(titled.reasons.join(' '));
	const checked = checkText(input?.text ?? '');
	if ('problem' in checked) return checked;

	const shareInput = Array.isArray(input?.shares) ? input.shares : [];
	if (shareInput.length > MAX_SHARES) return problem(`Share with at most ${MAX_SHARES} people.`);
	if (shareInput.length > 0 && placed.length === 0) return problem(OPEN_TO_TEAM);
	const shares: { person: CreatePlaces['people'][number]; role: ShareRole }[] = [];
	for (const raw of shareInput) {
		const person = places.people.find((p) => p.accountId === raw?.accountId && !p.you);
		const given = places.roles.find((r) => r.id === raw?.roleId);
		if (!person || !given) return problem(NOT_FOUND);
		if (shares.some((s) => s.person.accountId === person.accountId))
			return problem(`${person.name} is listed twice.`);
		const inside = placed.find((d) => person.departmentIds.includes(d.id));
		if (inside)
			return problem(`${person.name} is in ${inside.name}, which already holds this document.`);
		if (!member.isOwner && given.permissions.some((p) => !mine.has(p)))
			return problem(`You cannot give ${given.name}: it allows more than you can do here.`);
		shares.push({ person, role: given });
	}

	const inviteInput = Array.isArray(input?.invites) ? input.invites : [];
	if (inviteInput.length > 0 && !member.isOwner)
		return problem('Only the team owner can invite people from outside the team.');
	if (inviteInput.length > MAX_INVITES) return problem(`Invite at most ${MAX_INVITES} people.`);
	const viewer = places.roles.find((r) => r.name === 'Viewer');
	const invites: { email: string; role: ShareRole; teamRoleId: string; token: string }[] = [];
	if (inviteInput.length > 0) {
		const emails = new Set(
			(
				await db
					.select({ email: account.email })
					.from(membership)
					.innerJoin(account, eq(account.id, membership.accountId))
					.where(
						and(eq(membership.organizationId, member.organizationId), isNull(membership.removedAt))
					)
			).map((m) => m.email.toLowerCase())
		);
		for (const raw of inviteInput) {
			const email = checkEmail(raw?.email);
			if ('problem' in email) return problem(email.problem);
			const given = places.roles.find((r) => r.id === raw?.roleId);
			if (!given || !viewer) return problem(NOT_FOUND);
			if (invites.some((i) => i.email === email.email))
				return problem(`${email.email} is listed twice.`);
			if (emails.has(email.email))
				return problem(`${email.email} is already in your team: share with them instead.`);
			invites.push({
				email: email.email,
				role: given,
				// In departments: they join as Viewer and get this document shared. Open to the whole
				// team: a share cannot apply, so the role is the one they join with.
				teamRoleId: placed.length > 0 ? viewer.id : given.id,
				token: randomBytes(32).toString('base64url')
			});
		}
	}

	const taken = await titleTaken(db, member.organizationId, titled.title);
	if (taken) return problem(taken);

	const id = randomUUID();
	const blocks = splitBlocks(checked.text).map((b) => ({ ...b, id: randomUUID() }));
	const labels = new Map(
		shares.length
			? (
					await db
						.select({ accountId: membership.accountId, label: membership.label })
						.from(membership)
						.where(
							and(
								eq(membership.organizationId, member.organizationId),
								isNull(membership.removedAt),
								inArray(
									membership.accountId,
									shares.map((s) => s.person.accountId)
								)
							)
						)
				).map((m) => [m.accountId, m.label])
			: []
	);
	const expiresAt = new Date(now.getTime() + INVITE_DAYS * DAY_MS);
	const entry = (type: string, rest: Partial<NewEvent>): NewEvent => ({
		documentId: id,
		organizationId: member.organizationId,
		type,
		actorLabel: member.label,
		viaAgent: false,
		at: now,
		...rest
	});
	try {
		await record(
			db,
			[
				entry('document.created', { after: titled.title }),
				...blocks.map((b, i) =>
					entry('section.added', {
						sectionId: b.id,
						after: b.text,
						place: i === 0 ? 'first' : blocks[i - 1]!.id
					})
				),
				...placed.map((d) => entry('document.placed', { before: '', after: d.name })),
				...shares.map((s) =>
					entry('document.shared', {
						after: `${labels.get(s.person.accountId) ?? ''}: ${s.role.name}`
					})
				),
				...invites.map((i) => entry('invite.created', { after: i.role.name }))
			],
			async (tx) => {
				await tx.insert(document).values({
					id,
					title: titled.title,
					organizationId: member.organizationId,
					createdAt: now,
					version: 1
				});
				if (placed.length > 0)
					await tx
						.insert(documentDepartment)
						.values(placed.map((d) => ({ documentId: id, departmentId: d.id })));
				if (blocks.length > 0)
					await tx.insert(section).values(
						blocks.map((b, position) => ({
							id: b.id,
							documentId: id,
							position,
							kind: b.kind,
							text: b.text,
							reviewedAt: now
						}))
					);
				for (const s of shares) {
					// Only while they are still in the team: their row lock makes a removal wait for this.
					const made = await tx
						.insert(documentShare)
						.select(
							tx
								.select({
									documentId: sql<string>`${id}::uuid`.as('document_id'),
									accountId: membership.accountId,
									roleId: sql<string>`${s.role.id}::uuid`.as('role_id'),
									createdAt: sql<Date>`${now.toISOString()}::timestamptz`.as('created_at')
								})
								.from(membership)
								.where(
									and(
										eq(membership.organizationId, member.organizationId),
										eq(membership.accountId, s.person.accountId),
										isNull(membership.removedAt)
									)
								)
								.for('update')
						)
						.returning({ accountId: documentShare.accountId });
					if (made.length === 0)
						throw new Stop(problem(`${s.person.name} is no longer in your team.`));
				}
				// The draft it was written in, if any: only the author's own, in this team.
				if (isId(input?.draftId))
					await tx
						.delete(newDraft)
						.where(
							and(
								eq(newDraft.id, input.draftId),
								eq(newDraft.accountId, actorId),
								eq(newDraft.organizationId, member.organizationId)
							)
						);
				if (invites.length > 0)
					await tx.insert(invite).values(
						invites.map((i) => ({
							organizationId: member.organizationId,
							roleId: i.teamRoleId,
							tokenHash: sha256(i.token),
							createdAt: now,
							expiresAt,
							email: i.email,
							documentId: id,
							documentRoleId: placed.length > 0 ? i.role.id : null
						}))
					);
			}
		);
	} catch (error) {
		if (error instanceof Stop) return error.answer;
		// Two people making the same title at once: the unique rule answers for the one that lost.
		if (uniqueViolation(error)) return problem(alreadyCalled(titled.title));
		if (foreignKeyViolation(error) || collided(error)) return problem('Try again.');
		throw error;
	}
	return {
		ok: true,
		id,
		invites: invites.map((i) => ({ email: i.email, token: i.token, expiresAt }))
	};
}

const SOLO_ONLY =
	'A document with only you on it has no departments, people, roles or invites to choose.';
/** Whether a field of the new-document form holds anything: an empty list, or none, is nothing. */
const given = (value: unknown) =>
	value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0);

/**
 * A new solo document (ADR-0044 rule 6, TSK-E287C9): the actor is in no team, so it has no team and names them as its
 * owner, and only they read or change it. Departments, people, roles and invites are refused here, not only left
 * off the page. One record() call: 'document.created' (after: the title) and 'section.added' per block, as for a
 * team's document, signed SOLO_LABEL. Title through validateTitle, unique among their own solo documents.
 */
async function createSolo(
	db: Db,
	actorId: string,
	input: CreateInput,
	now: Date
): Promise<Done<{ id: string; invites: MadeInvite[] }>> {
	if (!isId(actorId)) return problem(NOT_FOUND);
	if (given(input?.departmentIds) || given(input?.shares) || given(input?.invites))
		return problem(SOLO_ONLY);
	const titled = validateTitle(typeof input?.title === 'string' ? input.title : '');
	if (!titled.ok) return problem(titled.reasons.join(' '));
	const checked = checkText(input?.text ?? '');
	if ('problem' in checked) return checked;
	const taken = await soloTitleTaken(db, actorId, titled.title);
	if (taken) return problem(taken);

	const id = randomUUID();
	const blocks = splitBlocks(checked.text).map((b) => ({ ...b, id: randomUUID() }));
	const entry = (type: string, rest: Partial<NewEvent>): NewEvent => ({
		documentId: id,
		organizationId: null,
		type,
		actorLabel: SOLO_LABEL,
		viaAgent: false,
		at: now,
		...rest
	});
	try {
		await record(
			db,
			[
				entry('document.created', { after: titled.title }),
				...blocks.map((b, i) =>
					entry('section.added', {
						sectionId: b.id,
						after: b.text,
						place: i === 0 ? 'first' : blocks[i - 1]!.id
					})
				)
			],
			async (tx) => {
				// The account's row, locked and read again: one deleted at this moment makes nothing.
				const [live] = await tx
					.select({ id: account.id })
					.from(account)
					.where(and(eq(account.id, actorId), isNull(account.deletedAt)))
					.for('update');
				if (!live) throw new Stop(problem(NOT_FOUND));
				// Still in no team: one that joined a team meanwhile makes its documents there.
				if (await memberOf(tx, actorId)) throw new Stop(problem('Try again.'));
				await tx.insert(document).values({
					id,
					title: titled.title,
					organizationId: null,
					ownerAccountId: actorId,
					createdAt: now,
					version: 1
				});
				if (blocks.length > 0)
					await tx.insert(section).values(
						blocks.map((b, position) => ({
							id: b.id,
							documentId: id,
							position,
							kind: b.kind,
							text: b.text,
							reviewedAt: now
						}))
					);
			}
		);
	} catch (error) {
		if (error instanceof Stop) return error.answer;
		if (uniqueViolation(error)) return problem(alreadyCalled(titled.title));
		if (foreignKeyViolation(error) || collided(error)) return problem('Try again.');
		throw error;
	}
	return { ok: true, id, invites: [] };
}

/** The documents the actor can read for the preview's `[[links]]` before a document exists: their team's, or their own solo ones. */
export async function readableLinks(db: Db, actorId: string): Promise<LinkTarget[]> {
	const member = await memberOf(db, actorId);
	return linkTargets(db, actorId, member?.organizationId ?? null);
}

/** The editor page's data. Null unless the actor holds doc:edit on the document (same null for all else). */
export async function openEditor(
	db: Db,
	actorId: string,
	documentId: string
): Promise<EditorView | null> {
	const found = await editable(db, actorId, documentId);
	if (!found) return null;
	const { member, doc } = found;
	const official = (await sectionsOf(db, doc.id)).map((s) => s.text).join('');
	const mine = await draftOf(db, doc.id, actorId);
	return {
		document: { id: doc.id, title: doc.title, version: doc.version },
		official,
		draft: mine ? { text: mine.text, baseVersion: mine.baseVersion, savedAt: mine.savedAt } : null,
		stale: mine !== null && mine.baseVersion !== doc.version,
		links: await linkTargets(
			db,
			actorId,
			member?.organizationId ?? null,
			`${official}\n\n${mine?.text ?? ''}`
		)
	};
}

/** The document's newest event now (0 when it has none): where a draft's base starts, read under the lock. */
async function newestEvent(tx: Db, documentId: string): Promise<number> {
	const [row] = await tx
		.select({ id: sql<number>`max(${event.id})`.mapWith(Number) })
		.from(event)
		.where(eq(event.documentId, documentId));
	return row?.id ?? 0;
}

type DraftRow = NonNullable<Awaited<ReturnType<typeof draftOf>>>;

/**
 * `kept` as stored: the ids of the steps the draft keeps over newer words, and of the sections someone took out
 * that it puts back. A step the draft no longer changes drops out; a removed section's id stays (the review only
 * marks it while a step it resembles is added).
 */
function pruneKept(kept: string | null, sections: { id: string }[], touched: string[] | null) {
	const live = new Set(sections.map((s) => s.id));
	const now = new Set(touched ?? []);
	const out = [...new Set((kept ?? '').split(' ').filter((id) => id !== ''))].filter(
		(id) => !live.has(id) || now.has(id)
	);
	return out.length > 0 ? out.join(' ') : null;
}

/**
 * Writes the actor's draft, holding the document's lock (`version` is read under it): its base (kept from the
 * first save, or the official text now for a new draft, a rebase, or one saved before drafts kept a base and still
 * on the current version), the event the base starts after, the steps it changes against it, and what it kept.
 */
async function storeDraft(
	tx: Db,
	documentId: string,
	version: number,
	actorId: string,
	mine: DraftRow | null,
	input: { text: string; baseVersion: number; rebase?: boolean },
	now: Date
): Promise<void> {
	const baseVersion = mine && !input.rebase ? mine.baseVersion : mine ? version : input.baseVersion;
	const sections = await sectionsOf(tx, documentId);
	const official = sections.map((s) => s.text).join('');
	// One that started on an older version has no way to know its base, and keeps today's warning (ADR-0038 rule 14).
	const baseText =
		mine && !input.rebase
			? (mine.baseText ?? (mine.baseVersion === version ? official : null))
			: baseVersion === version
				? official
				: null;
	const keepsBase = mine !== null && !input.rebase && mine.baseText !== null;
	const baseEventId =
		baseText === null ? null : keepsBase ? mine.baseEventId : await newestEvent(tx, documentId);
	// The steps it changes against that base, for the notices: one diff.
	const ids =
		baseText === null
			? null
			: touchedSteps(await baseSteps(tx, documentId, sections, baseText, baseEventId), input.text);
	const touched = ids === null ? null : ids.join(' ');
	const kept = input.rebase ? null : pruneKept(mine?.kept ?? null, sections, ids);
	await tx
		.insert(draft)
		.values({
			documentId,
			accountId: actorId,
			baseVersion,
			text: input.text,
			savedAt: now,
			baseText,
			baseEventId,
			touched,
			kept
		})
		.onConflictDoUpdate({
			target: [draft.documentId, draft.accountId],
			set: { baseVersion, text: input.text, savedAt: now, baseText, baseEventId, touched, kept }
		});
}

/**
 * Saves the actor's draft (insert or replace). `baseVersion` is the version the editor was opened on;
 * a NEW draft takes it as its base, an existing draft keeps its own base unless `rebase` is true (the
 * person looked at the newer version and saved again), then its base becomes the current version.
 * Refused: no doc:edit (NOT_FOUND), too big. No event.
 */
export async function saveDraft(
	db: Db,
	actorId: string,
	documentId: string,
	input: {
		text: string;
		baseVersion: number;
		rebase?: boolean;
		/** When the draft was last saved, as the page the words come from saw it ('' for none): an older page is refused. */
		seen?: string | null;
	},
	now: Date
): Promise<Done> {
	const found = await editable(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	const checked = checkText(input?.text);
	if ('problem' in checked) return checked;
	const { doc } = found;
	if (
		!Number.isInteger(input.baseVersion) ||
		input.baseVersion < 1 ||
		input.baseVersion > doc.version
	)
		return problem('Open the document again, then save.');
	const saved = await db.transaction(async (tx) => {
		// Under the lock, so two saves (or a save and a submit) take turns.
		const [now1] = await lockDocument(tx, doc.id);
		// Archived since it was looked at: nothing is written.
		if (await archivedNow(tx, doc.id)) return false;
		const mine = await draftOf(tx, doc.id, actorId);
		if (mine && typeof input.seen === 'string' && !sameSave(input.seen, mine.savedAt))
			return 'older';
		await storeDraft(
			tx,
			doc.id,
			now1?.version ?? doc.version,
			actorId,
			mine,
			{ ...input, text: checked.text },
			now
		);
		return true;
	});
	if (saved === 'older') return problem(OLDER_PAGE);
	if (!saved) return problem(NOT_FOUND);
	return { ok: true };
}

/**
 * "Use my draft on the new version" from the editor's form, in one locked step: what is typed in the box is kept
 * (the base stays), then the draft is put on the newer text as `useDraftOnNew` does. A draft that has a base and is
 * not behind is refused first, writing nothing, so sending the same page twice cannot put its older words back over
 * the newer ones. A draft with no base (saved before this) is moved as it always was: its base becomes the current
 * version, its text is kept as typed.
 */
export async function rebaseDraft(
	db: Db,
	actorId: string,
	documentId: string,
	input: { text: string; baseVersion: number; choices: unknown; seen?: string | null },
	now: Date
): Promise<Done> {
	const found = await editable(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	const checked = checkText(input?.text);
	if ('problem' in checked) return checked;
	if (
		!Number.isInteger(input.baseVersion) ||
		input.baseVersion < 1 ||
		input.baseVersion > found.doc.version
	)
		return problem('Open the document again, then save.');
	const choices = choicesOf(input.choices);
	return db.transaction(async (tx): Promise<Done> => {
		const [now1] = await lockDocument(tx, found.doc.id);
		if (await archivedNow(tx, found.doc.id)) return problem(NOT_FOUND);
		const version = now1?.version ?? found.doc.version;
		const mine = await draftOf(tx, found.doc.id, actorId);
		// A page older than the saved draft (sent twice, resent, or opened before another save) writes nothing.
		if (mine && typeof input.seen === 'string' && !sameSave(input.seen, mine.savedAt))
			return problem(OLDER_PAGE);
		if (mine && mine.baseText !== null) {
			if (mine.baseVersion === version) return problem(NOT_STALE);
			await storeDraft(
				tx,
				found.doc.id,
				version,
				actorId,
				mine,
				{ text: checked.text, baseVersion: input.baseVersion },
				now
			);
			const typed = await draftOf(tx, found.doc.id, actorId);
			return mergeOnto(tx, found.doc.id, version, typed!, choices, now);
		}
		await storeDraft(
			tx,
			found.doc.id,
			version,
			actorId,
			mine,
			{ text: checked.text, baseVersion: input.baseVersion, rebase: true },
			now
		);
		return { ok: true };
	});
}

/** Deletes the actor's draft. Nothing to delete: ok. No event. */
export async function discardDraft(db: Db, actorId: string, documentId: string): Promise<Done> {
	const found = await editable(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	await db
		.delete(draft)
		.where(and(eq(draft.documentId, found.doc.id), eq(draft.accountId, actorId)));
	return { ok: true };
}

/** At most this many choices are read from one request: a document has at most MAX_BLOCKS steps. */
const MAX_CHOICES = 2000;

/** The choices a person made, from their request: ids to 'mine' or 'theirs'; anything else is no choice. */
function choicesOf(raw: unknown): Map<string, Choice> {
	const out = new Map<string, Choice>();
	if (typeof raw !== 'object' || raw === null) return out;
	for (const [id, choice] of Object.entries(raw as Record<string, unknown>).slice(0, MAX_CHOICES))
		if ((isId(id) || /^gone:[0-9]{1,6}$/.test(id)) && (choice === 'mine' || choice === 'theirs'))
			out.set(id, choice);
	return out;
}

/**
 * For the actor's own stale draft that knows its base: what became official since it started, and the steps that
 * need a choice before it can be put on the newer text (ADR-0038 rule 13). Null when there is no such draft: no
 * doc:edit, no draft, a draft that is not stale, or one saved before drafts kept their base (rule 14), which keeps
 * today's warning. Asked fresh on every request.
 */
export async function draftSince(
	db: Db,
	actorId: string,
	documentId: string
): Promise<DraftSince | null> {
	const found = await editable(db, actorId, documentId);
	if (!found) return null;
	const mine = await draftOf(db, found.doc.id, actorId);
	if (!mine || mine.baseText === null || mine.baseVersion === found.doc.version) return null;
	const sections = await sectionsOf(db, found.doc.id);
	const base = await baseSteps(db, found.doc.id, sections, mine.baseText, mine.baseEventId);
	const put = together(base, mine.text, sections, new Map());
	return {
		since: await changedSince(db, found.doc.id, base, sections, mine.baseEventId),
		clashes: put.clashes,
		// With a choice still to make, nothing says yet whether it can be put together.
		cannot: put.cannot
	};
}

/**
 * Puts a draft that has a base on the official text as it is now, holding the document's lock: the steps it did not
 * change take the newer words, a clash takes `choices` (refused in words while one has none, writing nothing). The
 * draft then starts from the official text now: a new base, the event it starts after, `touched` and `kept`.
 */
async function mergeOnto(
	tx: Db,
	documentId: string,
	version: number,
	mine: DraftRow,
	choices: Map<string, Choice>,
	now: Date
): Promise<Done> {
	if (mine.baseText === null) return problem(STALE);
	const sections = await sectionsOf(tx, documentId);
	const base = await baseSteps(tx, documentId, sections, mine.baseText, mine.baseEventId);
	const put = together(base, mine.text, sections, choices);
	if (put.unresolved.length > 0) return problem(CHOOSE);
	if (put.text === null) return problem(CANNOT);
	const checked = checkText(put.text);
	if ('problem' in checked) return checked;
	// The draft starts from the official text now. What it kept over newer words stays its own change, and `kept`
	// says so, for the review: it is not a clash again until the document moves on that step itself.
	const baseText = sections.map((s) => s.text).join('');
	const ids = touchedSteps(
		sections.map(({ id, kind, text }) => ({ id, kind, text })),
		checked.text
	);
	const chosen = put.clashes.filter((c) => choices.get(c.id) === 'mine');
	const added = chosen.flatMap((c) => (c.id.startsWith(GONE) ? [] : [c.id]));
	// Taken out by someone and put back: the removed sections' ids, found by their words in one read.
	const putBack = chosen.filter((c) => c.id.startsWith(GONE)).map((c) => c.base);
	for (const gone of await removedSectionsOf(tx, documentId, putBack, mine.baseEventId))
		if (gone) added.push(gone);
	const kept = pruneKept(`${mine.kept ?? ''} ${added.join(' ')}`, sections, ids);
	await tx
		.update(draft)
		.set({
			baseVersion: version,
			text: checked.text,
			savedAt: now,
			baseText,
			baseEventId: await newestEvent(tx, documentId),
			touched: ids.join(' '),
			kept
		})
		.where(and(eq(draft.documentId, documentId), eq(draft.accountId, mine.accountId)));
	return { ok: true };
}

/**
 * "Use my draft on the new version" (ADR-0038 rule 13): the actor's draft, made again on the official text as it is
 * now. Every step the draft did not change takes the newer official words; every step only the draft changed keeps
 * the draft's; a step both changed needs `choices` (step id to 'mine' or 'theirs'), else this is refused in words
 * and nothing is written. A draft that is not behind is refused too. The draft then starts from the official text
 * now, with the clashes it kept as its own changes. `savedAt` is the draft's last save as the page saw it. Nothing
 * goes into the record. A draft with no base (saved before this) is `saveDraft` with `rebase`, as ever.
 */
export async function useDraftOnNew(
	db: Db,
	actorId: string,
	documentId: string,
	input: { savedAt: string; choices: unknown },
	now: Date
): Promise<Done> {
	const found = await editable(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	const choices = choicesOf(input?.choices);
	return db.transaction(async (tx): Promise<Done> => {
		const [now1] = await lockDocument(tx, found.doc.id);
		if (await archivedNow(tx, found.doc.id)) return problem(NOT_FOUND);
		const version = now1?.version ?? found.doc.version;
		const mine = await draftOf(tx, found.doc.id, actorId);
		if (!mine) return problem(NO_DRAFT);
		if (mine.baseText === null) return problem(STALE);
		if (mine.baseVersion === version) return problem(NOT_STALE);
		if (!sameSave(input?.savedAt, mine.savedAt)) return problem(DRAFT_MOVED);
		return mergeOnto(tx, found.doc.id, version, mine, choices, now);
	});
}

/**
 * What submitting the actor's draft would change, against the draft's OWN base version's sections when
 * that is still current; when stale, against the current sections with `stale: true`. Null when there is
 * no draft or no doc:edit. A step the draft kept over someone's newer words is marked with whose they were, and a
 * step it put back that someone took out says so (`kept`): read from the record by id, one read each.
 */
export async function reviewDraft(
	db: Db,
	actorId: string,
	documentId: string
): Promise<Review | null> {
	const found = await editable(db, actorId, documentId);
	if (!found) return null;
	const mine = await draftOf(db, found.doc.id, actorId);
	if (!mine) return null;
	const base = await sectionsOf(db, found.doc.id);
	const changes = diffBlocks(base, mine.text);
	const { renumbered } = stepsOf(base, changes, arrange(base, changes));
	const live = new Set(base.map((b) => b.id));
	const keptIds = (mine.kept ?? '').split(' ').filter((id) => id !== '');
	const replacing = (c: Change) =>
		(c.type === 'edit' || c.type === 'remove') && keptIds.includes(c.id) && live.has(c.id);
	const last = await lastOfficial(
		db,
		found.doc.id,
		changes.flatMap((c) => (replacing(c) ? [(c as { id: string }).id] : [])).slice(0, 50)
	);
	// Each removal puts its mark on the one added step that resembles it most, and on none when none does.
	const removals = await removalsOf(
		db,
		found.doc.id,
		keptIds.filter((id) => !live.has(id))
	);
	// Each text's character pairs are worked out once, within a fixed amount of work (`closestEach`).
	const adds = changes.flatMap((c, i) => (c.type === 'add' ? [{ i, text: c.text }] : []));
	const picks = closestEach(
		removals.map((r) => r.before),
		adds.map((a) => a.text)
	);
	const putBack = new Map<number, Removal>();
	removals.forEach((removal, k) => {
		const pick = picks[k] ?? -1;
		if (pick >= 0) putBack.set(adds[pick]!.i, removal);
	});
	const replaces = changes.map((c, i): Replaced | null => {
		const gone = putBack.get(i);
		if (gone)
			return gone.who === (found.member?.label ?? SOLO_LABEL)
				? null
				: { who: gone.who, at: gone.at, undoes: true };
		if (!replacing(c)) return null;
		const who = last.get((c as { id: string }).id);
		// Their own newer change is not news to them; one the record does not name is still marked.
		return who && who.who === (found.member?.label ?? SOLO_LABEL)
			? null
			: { who: who?.who ?? null, at: who?.at ?? null, undoes: false };
	});
	return {
		baseVersion: mine.baseVersion,
		savedAt: mine.savedAt.toISOString(),
		changes,
		renumbered: changes.map((c) => renumbered.includes(c)),
		stale: mine.baseVersion !== found.doc.version,
		replaces
	};
}

/** True when `savedAt` (an ISO string the review form carried) is the moment this draft was last saved. */
function sameSave(savedAt: unknown, saved: Date): boolean {
	if (typeof savedAt !== 'string') return false;
	const at = new Date(savedAt).getTime();
	return Number.isFinite(at) && at === saved.getTime();
}

/**
 * Makes the actor's draft the official text, or, where the approval gate is on and someone else may
 * approve here, a change that waits for agreement (`waiting: true`; the text and its version stay as they
 * are). Needs a reason (trimmed, 1–500 characters: "Say why you
 * are making this change."), a draft, and `baseVersion` equal to both the draft's base and the
 * document's current version ("This document changed since you started. Look at the changes again."), and
 * `savedAt` (ISO string) equal to when the draft was last saved, else it changed since it was reviewed
 * ("Your draft changed since you looked at the changes. Look at them again.").
 * No changes (or only layoutOnly ones) → "Nothing has changed." In ONE record() call, under the document
 * row lock: apply the changes to `section` (edit → text and kind updated in place, same id; add → new id;
 * remove → deleted; then every position rewritten 0..n-1 to the draft's order), bump document.version,
 * delete the draft. Entries, all carrying documentId, organizationId, the reason and actorLabel: one per
 * change, 'section.edited' (before/after text), 'section.added' (after), 'section.removed' (before),
 * 'section.moved' (before/after: positions as text), each with its sectionId.
 */
export async function submitDraft(
	db: Db,
	actorId: string,
	documentId: string,
	input: { reason: string; baseVersion: number; savedAt: string },
	now: Date
): Promise<Done<{ version: number; waiting?: true }> | Problem> {
	let found = await editable(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	// Changes whose time is up come first: this one is written on what they leave.
	if ((await advanceDocument(db, found.doc.id, now)) > 0) {
		found = await editable(db, actorId, documentId);
		if (!found) return problem(NOT_FOUND);
	}
	const { member, doc } = found;
	const reason = (typeof input?.reason === 'string' ? input.reason : '').trim();
	if (reason === '' || reason.length > 500) return problem(NO_REASON);
	const mine = await draftOf(db, doc.id, actorId);
	if (!mine) return problem(NO_DRAFT);
	if (input.baseVersion !== mine.baseVersion || input.baseVersion !== doc.version)
		return problem(STALE);
	if (!sameSave(input.savedAt, mine.savedAt)) return problem(DRAFT_MOVED);
	const checked = checkText(mine.text);
	if ('problem' in checked) return checked;

	// Take the lock, then read again what was read before: another change may have got in first.
	const unmoved = async (tx: Db) => {
		const [now1] = await lockDocument(tx, doc.id);
		// Archived since it was looked at: nothing is written.
		if (await archivedNow(tx, doc.id)) throw new Stop(problem(NOT_FOUND));
		const again = await draftOf(tx, doc.id, actorId);
		if (!now1 || now1.version !== doc.version || !again || again.baseVersion !== mine.baseVersion)
			throw new Stop(problem(STALE));
		// Saved again (another tab) since it was reviewed: the person has not seen this text.
		if (again.text !== mine.text || !sameSave(input.savedAt, again.savedAt))
			throw new Stop(problem(DRAFT_MOVED));
	};
	return submitText(
		db,
		{
			member,
			actorId,
			doc,
			text: checked.text,
			reason,
			draftSubmissionId: mine.submissionId,
			fromDraft: true
		},
		unmoved,
		now
	);
}

/**
 * The part of a submission that does not depend on where the text came from: the actor's own draft
 * (`submitDraft`), or words given with a reopen (ADR-0038). The caller has checked who may, the reason
 * (trimmed, 1 to 500 characters) and the text (`checkText`); `unmoved` is asked inside the transaction, under
 * the document's row lock, and throws `Stop` when what the caller read has moved. Where the document asks for
 * agreement the text becomes a waiting change (`waiting: true`), else it is official at once.
 * `also` are further entries for the same `record()` call: an entry whose `submissionId` is left out (not null)
 * names the waiting change this made. `draftSubmissionId` is the waiting change of theirs the text revises.
 * No changes (or only layoutOnly ones) → "Nothing has changed."
 */
export async function submitText(
	db: Db,
	input: {
		/** Null for a solo document (ADR-0044): nobody to ask, nothing to check, so it is official at once. */
		member: Member | null;
		actorId: string;
		doc: { id: string; title: string; version: number };
		text: string;
		reason: string;
		draftSubmissionId?: string | null;
		/** The text is the actor's own draft, which goes with the submission. False (the default): their draft stays. */
		fromDraft?: boolean;
		/** A step the new words always pair to, even when they are nothing like its old ones (a reopen). */
		pin?: string | null;
	},
	unmoved: (tx: Db) => Promise<void>,
	now: Date,
	also: NewEvent[] = []
): Promise<Done<{ version: number; waiting?: true }> | Problem> {
	const { member, actorId, doc, text, reason } = input;
	const base = await sectionsOf(db, doc.id);
	const change = rewrite(
		doc,
		base,
		text,
		{
			organizationId: member?.organizationId ?? null,
			actorLabel: member?.label ?? SOLO_LABEL,
			reason,
			at: now
		},
		input.pin
	);
	if (!change) return problem(NO_CHANGE);

	// Asked for in a round, or revising a change that waits, or only the owner's sign-off asks for a wait. A solo
	// document has nobody to ask: no round, no sign-off, no waiting change (ADR-0044 rule 6).
	const round = member ? await needsRound(db, actorId, doc.id) : false;
	const owner = member ? await ownerWait(db, doc.id, actorId) : null;
	// Only their own draft revises a change that waits: text given with a reopen never does (ADR-0038 rule 3).
	const revises = member && input.fromDraft ? !!(await draftRevises(db, actorId, doc.id)) : false;
	const waits = round || owner !== null || revises;
	try {
		if (waits && member) {
			await submitForAgreement(
				db,
				{
					member,
					accountId: actorId,
					document: doc,
					draft: { text, submissionId: input.fromDraft ? (input.draftSubmissionId ?? null) : null },
					reason,
					fromDraft: input.fromDraft,
					// No round to wait for, so the owner is the only one: the change waits for them at once.
					signOffNow: !round && owner !== null,
					pin: input.pin
				},
				unmoved,
				now,
				also
			);
			return { ok: true, version: doc.version, waiting: true };
		}
		await record(db, [...change.events, ...also], async (tx) => {
			await unmoved(tx);
			// Signed off since it was looked at: nothing reaches the sections without the owner's yes (ADR-0037).
			if (member && (await ownerWait(tx, doc.id, actorId))) throw new Stop(problem('Try again.'));
			await change.write(tx);
			if (input.fromDraft)
				await tx
					.delete(draft)
					.where(and(eq(draft.documentId, doc.id), eq(draft.accountId, actorId)));
			// Official at once, and checked all the same (ADR-0032 rule 1).
			await enqueueDirectCheck(tx, {
				documentId: doc.id,
				// Null for a solo document: it is never checked, and no AI company is called.
				organizationId: member?.organizationId ?? null,
				version: change.version,
				changes: asChangesFromEvents(
					change.events,
					reason,
					(id) => base.find((b) => b.id === id)?.text ?? null
				),
				now
			});
		});
		if (member) void kick();
	} catch (error) {
		if (error instanceof Stop) return error.answer;
		if (uniqueViolation(error) || foreignKeyViolation(error) || collided(error))
			return problem('Try again.');
		throw error;
	}
	return { ok: true, version: change.version };
}

/**
 * Whether submitting the actor's draft waits for anyone before it is official: it does when it revises a change
 * that waits, even after the gate was switched off (ADR-0018 rule 10), when a round asks (see `needsRound`), and
 * when the document's owner has to sign it off (ADR-0037 rule 3).
 */
export async function needsAgreement(
	db: Db,
	actorId: string,
	documentId: string
): Promise<boolean> {
	if (await draftRevises(db, actorId, documentId)) return true;
	if (await needsRound(db, actorId, documentId)) return true;
	return (await ownerWait(db, documentId, actorId)) !== null;
}

/** Whether the gate is on and anyone but the author may approve here: a round asks them first (ADR-0006 rule 3). */
async function needsRound(db: Db, actorId: string, documentId: string): Promise<boolean> {
	if (!(await gateOf(db, documentId)).gated) return false;
	const approvers = await holdersOf(db, documentId, 'doc:approve');
	approvers.delete(actorId);
	return approvers.size > 0;
}
