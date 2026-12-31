/**
 * The team owner's changes to who reaches a document. As team/index.ts: looks the actor up itself; refuses
 * anyone but the owner of the DOCUMENT's team ("Only the team owner can do that."); every id must belong to
 * that team, else "That could not be found in your team." (unknown, other-team and team-less documents
 * alike). Change + entries in one record() call, EVERY entry carrying BOTH documentId and organizationId,
 * actorLabel = the owner's label, people named by label, never an email. A refusal writes nothing.
 */
import { and, eq, exists, inArray, isNull, sql } from 'drizzle-orm';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import {
	department,
	departmentMember,
	document,
	documentDepartment,
	documentShare,
	membership,
	role,
	rolePermission
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { collided } from '#lib/server/errors.ts';
import {
	activeMember,
	departmentIn,
	isId,
	NOT_FOUND,
	NOT_OWNER,
	ownerOf,
	problem,
	foreignKeyViolation,
	roleIn,
	uniqueViolation,
	type Done,
	type Member,
	type Problem
} from '#lib/server/team/index.ts';

/** narrows: whole team → departments. opens: departments → whole team. moves: departments → other departments. */
export type PlacementEffect = 'none' | 'narrows' | 'opens' | 'moves';
/** Refused until confirmed. `problem` says in plain words what will happen (who loses or gains sight, shares withdrawn). */
export type NeedsConfirm = Problem & { confirm: 'narrows' | 'opens' };

/** Thrown inside a change to leave it, writing nothing, with this answer. */
class Stop extends Error {
	readonly result: Done;
	constructor(result: Done) {
		super('stop');
		this.result = result;
	}
}

/**
 * Takes the document's row lock: placing, sharing and withdrawing one document wait for each other, so what
 * a change read before it started is checked again, under the lock, before it writes.
 */
const lockDocument = (tx: Db, documentId: string) =>
	tx.select({ id: document.id }).from(document).where(eq(document.id, documentId)).for('update');

const CHANGED = 'This document was changed just now. Look again, then save.';

/** Writes the change and its entries (each with both ids) together. A race with another change is "Try again". */
async function change(
	db: Db,
	events: NewEvent[],
	write: (tx: Db) => Promise<void>
): Promise<Done | null> {
	try {
		await record(db, events, write);
		return null;
	} catch (error) {
		if (error instanceof Stop) return error.result;
		// A member leaving or being removed at this moment locks in the other order: the database undoes one.
		if (uniqueViolation(error) || foreignKeyViolation(error) || collided(error))
			return problem('Try again.');
		throw error;
	}
}

const note = (
	owner: Member,
	documentId: string,
	now: Date,
	type: string,
	before: string | null,
	after: string | null
): NewEvent => ({
	documentId,
	organizationId: owner.organizationId,
	type,
	actorLabel: owner.label,
	viaAgent: false,
	at: now,
	before,
	after,
	reason: null
});

/** The owner and the document, both of the owner's own team: else the plain refusal. */
async function ownerAndDocument(db: Db, actorId: string, documentId: string) {
	const owner = await ownerOf(db, actorId);
	if (!owner) return { refused: problem(NOT_OWNER) };
	const [doc] = isId(documentId)
		? await db
				.select({ id: document.id, title: document.title })
				.from(document)
				.where(and(eq(document.id, documentId), eq(document.organizationId, owner.organizationId)))
		: [];
	if (!doc) return { refused: problem(NOT_FOUND) };
	return { owner, doc };
}

const names = (list: string[]) => (list.length ? [...list].sort().join(', ') : 'Whole team');
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** Active members whose TEAM role can read: who sees a document that is in no department. */
async function teamReaders(db: Db, organizationId: string): Promise<Set<string>> {
	const rows = await db
		.select({ accountId: membership.accountId })
		.from(membership)
		.innerJoin(role, eq(role.id, membership.roleId))
		.innerJoin(rolePermission, eq(rolePermission.roleId, role.id))
		.where(
			and(
				eq(membership.organizationId, organizationId),
				isNull(membership.removedAt),
				eq(rolePermission.permission, 'doc:read')
			)
		);
	return new Set(rows.map((r) => r.accountId));
}

/** Active members of these departments whose department role can read. */
async function departmentReaders(
	db: Db,
	organizationId: string,
	departmentIds: string[]
): Promise<Set<string>> {
	if (departmentIds.length === 0) return new Set();
	const rows = await db
		.select({ accountId: membership.accountId })
		.from(department)
		.innerJoin(departmentMember, eq(departmentMember.departmentId, department.id))
		.innerJoin(
			membership,
			and(
				eq(membership.accountId, departmentMember.accountId),
				eq(membership.organizationId, organizationId),
				isNull(membership.removedAt)
			)
		)
		.innerJoin(rolePermission, eq(rolePermission.roleId, department.roleId))
		.where(
			and(
				inArray(department.id, departmentIds),
				eq(department.organizationId, organizationId),
				eq(rolePermission.permission, 'doc:read')
			)
		);
	return new Set(rows.map((r) => r.accountId));
}

/**
 * Places the document in exactly `departmentIds` ([] = whole team): distinct departments of the team.
 * 'narrows' / 'opens' → NeedsConfirm unless `confirmed`; 'moves' needs no confirmation; 'none' writes nothing.
 * 'opens' withdraws every direct share of the document in the same change.
 * Entries: 'document.placed' (before/after: names joined ', ' or 'Whole team') + one 'document.unshared' per
 * withdrawn share.
 */
export async function setDocumentPlacement(
	db: Db,
	actorId: string,
	documentId: string,
	input: { departmentIds: string[]; confirmed: boolean },
	now: Date
): Promise<Done<{ effect: PlacementEffect }> | NeedsConfirm> {
	const found = await ownerAndDocument(db, actorId, documentId);
	if (found.refused) return found.refused;
	const { owner, doc } = found;
	const orgId = owner.organizationId;
	if (!Array.isArray(input?.departmentIds)) return problem(NOT_FOUND);
	const target: { id: string; name: string }[] = [];
	for (const id of new Set(input.departmentIds)) {
		const dept = await departmentIn(db, orgId, id);
		if (!dept) return problem(NOT_FOUND);
		target.push({ id: dept.id, name: dept.name });
	}
	const current = await db
		.select({ id: department.id, name: department.name })
		.from(documentDepartment)
		.innerJoin(
			department,
			and(eq(department.id, documentDepartment.departmentId), eq(department.organizationId, orgId))
		)
		.where(eq(documentDepartment.documentId, doc.id));

	const same =
		current.length === target.length && current.every((c) => target.some((t) => t.id === c.id));
	const effect: PlacementEffect = same
		? 'none'
		: current.length === 0
			? 'narrows'
			: target.length === 0
				? 'opens'
				: 'moves';
	if (effect === 'none') return { ok: true, effect };

	if ((effect === 'narrows' || effect === 'opens') && input.confirmed !== true) {
		let words: string;
		if (effect === 'narrows') {
			const staying = await departmentReaders(
				db,
				orgId,
				target.map((t) => t.id)
			);
			const losing = [...(await teamReaders(db, orgId))].filter(
				(id) => id !== actorId && !staying.has(id)
			).length;
			words =
				`"${doc.title}" is open to the whole team now. Placing it in ${names(target.map((t) => t.name))} ` +
				`limits it to the people in ${target.length === 1 ? 'that department' : 'those departments'}, ` +
				`the people it is shared with and you: ${people(losing)} will no longer see it.`;
		} else {
			const already = await departmentReaders(
				db,
				orgId,
				current.map((c) => c.id)
			);
			const shared = await db
				.select({ accountId: documentShare.accountId })
				.from(documentShare)
				.where(eq(documentShare.documentId, doc.id));
			for (const s of shared) already.add(s.accountId);
			const gaining = [...(await teamReaders(db, orgId))].filter(
				(id) => id !== actorId && !already.has(id)
			).length;
			words =
				`Opening "${doc.title}" to the whole team lets everyone whose team role can read documents see it ` +
				`(${people(gaining)} more than now)` +
				(shared.length
					? `, and withdraws its ${shared.length} direct share${shared.length === 1 ? '' : 's'}.`
					: '.');
		}
		return { ok: false, problem: words, confirm: effect };
	}

	const events: NewEvent[] = [
		note(
			owner,
			doc.id,
			now,
			'document.placed',
			names(current.map((c) => c.name)),
			names(target.map((t) => t.name))
		)
	];
	const refused = await change(db, events, async (tx) => {
		await lockDocument(tx, doc.id);
		// Read again under the lock: if another change got in first, what was shown (and the entry's
		// "before") is out of date, so nothing is written.
		const held = await tx
			.select({ id: documentDepartment.departmentId })
			.from(documentDepartment)
			.innerJoin(
				department,
				and(
					eq(department.id, documentDepartment.departmentId),
					eq(department.organizationId, orgId)
				)
			)
			.where(eq(documentDepartment.documentId, doc.id));
		if (held.length !== current.length || !held.every((n) => current.some((c) => c.id === n.id)))
			throw new Stop(problem(CHANGED));
		await tx.delete(documentDepartment).where(eq(documentDepartment.documentId, doc.id));
		if (target.length > 0)
			await tx
				.insert(documentDepartment)
				.values(target.map((t) => ({ documentId: doc.id, departmentId: t.id })));
		if (effect !== 'opens') return;
		// Opening to the whole team withdraws every share, in this same change.
		const withdrawn = await tx
			.delete(documentShare)
			.where(eq(documentShare.documentId, doc.id))
			.returning({ accountId: documentShare.accountId, roleId: documentShare.roleId });
		for (const share of withdrawn) {
			const [who] = await tx
				.select({ label: membership.label })
				.from(membership)
				.where(and(eq(membership.organizationId, orgId), eq(membership.accountId, share.accountId)))
				.orderBy(sql`${membership.joinedAt} desc`)
				.limit(1);
			const [held] = await tx
				.select({ name: role.name })
				.from(role)
				.where(eq(role.id, share.roleId));
			events.push(
				note(
					owner,
					doc.id,
					now,
					'document.unshared',
					`${who?.label ?? 'A member'}: ${held?.name ?? ''}`,
					null
				)
			);
		}
	});
	if (refused && !refused.ok) return refused;
	return { ok: true, effect };
}

/**
 * Shares a document that is in ≥1 department with one ACTIVE member in none of its departments, with
 * any of the team's roles; sharing again with the same person changes the role (same role: ok, no entry).
 * Refused in words: document in no department ("It is open to the whole team already."), member in one of
 * its departments, person not in the team, role of another team. Inserted only while the membership is
 * active and the document still in a department, both checked after the document's row lock is held (so a
 * placement at the same moment waits for it, or is waited for). Entries 'document.shared' (after "<label>: <role>")
 * or 'document.share_changed' (before/after).
 */
export async function shareDocument(
	db: Db,
	actorId: string,
	documentId: string,
	input: { accountId: string; roleId: string },
	now: Date
): Promise<Done> {
	const found = await ownerAndDocument(db, actorId, documentId);
	if (found.refused) return found.refused;
	const { owner, doc } = found;
	const orgId = owner.organizationId;
	const target = await roleIn(db, orgId, input?.roleId);
	const person = await activeMember(db, orgId, input?.accountId);
	if (!target || !person) return problem(NOT_FOUND);
	if (person.accountId === actorId)
		return problem(
			'You can read every document in the team already. To edit this one, add yourself to one of its departments.'
		);

	const placed = await db
		.select({ id: department.id, name: department.name })
		.from(documentDepartment)
		.innerJoin(
			department,
			and(eq(department.id, documentDepartment.departmentId), eq(department.organizationId, orgId))
		)
		.where(eq(documentDepartment.documentId, doc.id));
	if (placed.length === 0) return problem('It is open to the whole team already.');
	const inside = await db
		.select({ name: department.name })
		.from(departmentMember)
		.innerJoin(department, eq(department.id, departmentMember.departmentId))
		.where(
			and(
				eq(departmentMember.accountId, person.accountId),
				inArray(
					department.id,
					placed.map((p) => p.id)
				)
			)
		);
	if (inside.length > 0)
		return problem(
			`${person.label} is in ${names(inside.map((i) => i.name))}, which already holds this document: ` +
				'change their role in the department instead.'
		);

	const [existing] = await db
		.select({ roleId: documentShare.roleId, roleName: role.name })
		.from(documentShare)
		.innerJoin(role, eq(role.id, documentShare.roleId))
		.where(
			and(eq(documentShare.documentId, doc.id), eq(documentShare.accountId, person.accountId))
		);
	if (existing?.roleId === target.id) return { ok: true };

	const stillActive = (tx: Db) =>
		tx
			.select({ one: sql`1` })
			.from(membership)
			.where(
				and(
					eq(membership.organizationId, orgId),
					eq(membership.accountId, person.accountId),
					isNull(membership.removedAt)
				)
			)
			.for('update');
	const stillPlaced = (tx: Db) =>
		tx
			.select({ one: sql`1` })
			.from(documentDepartment)
			.where(eq(documentDepartment.documentId, doc.id));
	const closed = new Stop(problem('It is open to the whole team already.'));
	const gone = new Stop(problem('That person could not be given access just now. Try again.'));

	const refused = existing
		? await change(
				db,
				[
					note(
						owner,
						doc.id,
						now,
						'document.share_changed',
						`${person.label}: ${existing.roleName}`,
						`${person.label}: ${target.name}`
					)
				],
				async (tx) => {
					await lockDocument(tx, doc.id);
					if ((await stillPlaced(tx)).length === 0) throw closed;
					const updated = await tx
						.update(documentShare)
						.set({ roleId: target.id })
						.where(
							and(
								eq(documentShare.documentId, doc.id),
								eq(documentShare.accountId, person.accountId),
								exists(stillActive(tx))
							)
						)
						.returning({ accountId: documentShare.accountId });
					if (updated.length === 0) throw gone;
				}
			)
		: await change(
				db,
				[note(owner, doc.id, now, 'document.shared', null, `${person.label}: ${target.name}`)],
				async (tx) => {
					// The document lock is held first, so the placement cannot change under this insert; the
					// member's row lock makes a removal at the same moment wait for it.
					await lockDocument(tx, doc.id);
					if ((await stillPlaced(tx)).length === 0) throw closed;
					const made = await tx
						.insert(documentShare)
						.select(
							tx
								.select({
									documentId: sql<string>`${doc.id}::uuid`.as('document_id'),
									accountId: membership.accountId,
									roleId: sql<string>`${target.id}::uuid`.as('role_id'),
									createdAt: sql<Date>`${now.toISOString()}::timestamptz`.as('created_at')
								})
								.from(membership)
								.where(
									and(
										eq(membership.organizationId, orgId),
										eq(membership.accountId, person.accountId),
										isNull(membership.removedAt),
										exists(stillPlaced(tx))
									)
								)
								.for('update')
						)
						.returning({ accountId: documentShare.accountId });
					if (made.length === 0) throw gone;
				}
			);
	return refused ?? { ok: true };
}

/** Withdraws a share. Nothing to withdraw: ok, no entry. Entry 'document.unshared' (before "<label>: <role>"). */
export async function unshareDocument(
	db: Db,
	actorId: string,
	documentId: string,
	accountId: string,
	now: Date
): Promise<Done> {
	const found = await ownerAndDocument(db, actorId, documentId);
	if (found.refused) return found.refused;
	const { owner, doc } = found;
	if (!isId(accountId)) return problem(NOT_FOUND);
	const [held] = await db
		.select({ roleName: role.name })
		.from(documentShare)
		.innerJoin(role, eq(role.id, documentShare.roleId))
		.where(and(eq(documentShare.documentId, doc.id), eq(documentShare.accountId, accountId)));
	if (!held) return { ok: true };
	const [who] = await db
		.select({ label: membership.label })
		.from(membership)
		.where(
			and(eq(membership.organizationId, owner.organizationId), eq(membership.accountId, accountId))
		)
		.orderBy(sql`${membership.joinedAt} desc`)
		.limit(1);
	const refused = await change(
		db,
		[
			note(
				owner,
				doc.id,
				now,
				'document.unshared',
				`${who?.label ?? 'A member'}: ${held.roleName}`,
				null
			)
		],
		async (tx) => {
			await lockDocument(tx, doc.id);
			const removed = await tx
				.delete(documentShare)
				.where(and(eq(documentShare.documentId, doc.id), eq(documentShare.accountId, accountId)))
				.returning({ accountId: documentShare.accountId });
			// Someone else withdrew it first: nothing to write.
			if (removed.length === 0) throw new Stop({ ok: true });
		}
	);
	return refused ?? { ok: true };
}
