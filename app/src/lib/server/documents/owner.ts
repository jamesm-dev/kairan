/**
 * A document's owner and its sign-off (ADR-0037; epic "Gated Documents And Overrides"). The owner is the one
 * person whose yes is the last step before a change is official, when sign-off is on. Who sets them, who is
 * the owner now (the team owner standing in when the named one is gone), and whether a change has to wait.
 * The rules themselves are pure, in `lib/owners.ts`; the facts they take (can the creator still read it, can
 * the owner) are worked out here from `permissionsOn`, on every request.
 *
 * Rules every function here keeps:
 * - Looks the actor up itself. Anyone who may not set these, outsiders included, gets NOT_FOUND, as for a
 *   document that does not exist, and nothing is written.
 * - Each change is one `record()` call made holding the document's row lock, which then looks again at what it
 *   decided on.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';
import { effectiveOwner, maySetOwner, mustWaitForOwner, type EffectiveOwner } from '#lib/owners.ts';
import { permissionsOn } from '#lib/server/access/index.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { account, document, membership, organization, submission } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { lockDocument, Stop } from '#lib/server/editor/rewrite.ts';
import { standingOn } from '#lib/server/rounds/clash.ts';
import {
	CHANGE_OWNER_ASKED,
	DOCUMENT_OWNER_SET,
	DOCUMENT_SIGN_OFF
} from '#lib/server/rounds/events.ts';
import { isId, memberOf, NOT_FOUND, problem, type Done } from '#lib/server/team/index.ts';

const MAX_REASON = 500;
/** Who the record names for what Kairan does by itself. */
const KAIRAN = 'Kairan';
const NOT_A_PERSON = 'Pick someone on your team who can read this document.';
const NEEDS_OWNER = 'Name an owner before switching owner sign-off on.';
const SIGN_OFF_ON = 'Switch owner sign-off off before taking the owner away.';
const STILL_WAITING =
	'Changes still wait for the owner. Let the owner decide them, or name another owner instead.';

/** Who decides for a document now, and what its settings are. */
export type OwnerStanding = {
	organizationId: string;
	/** The one named, if any, even when they are gone. */
	ownerAccountId: string | null;
	signOff: boolean;
	teamOwnerId: string;
	/** The named owner is still a member who can read the document. */
	ownerCanRead: boolean;
	/** Who decides what waits for the owner: the owner, else the team owner standing in. Null: no owner is named. */
	effective: EffectiveOwner | null;
};

/** The document's owner settings and who decides for the owner, worked out now. Null for a document of no team. */
export async function ownerStanding(db: Db, documentId: string): Promise<OwnerStanding | null> {
	if (!isId(documentId)) return null;
	const [doc] = await db
		.select({
			organizationId: document.organizationId,
			ownerAccountId: document.ownerAccountId,
			signOff: document.signOff,
			teamOwnerId: organization.ownerAccountId
		})
		.from(document)
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(eq(document.id, documentId));
	if (!doc?.organizationId) return null;
	const ownerCanRead =
		doc.ownerAccountId !== null &&
		(await permissionsOn(db, doc.ownerAccountId, documentId)).has('doc:read');
	return {
		organizationId: doc.organizationId,
		ownerAccountId: doc.ownerAccountId,
		signOff: doc.signOff,
		teamOwnerId: doc.teamOwnerId,
		ownerCanRead,
		effective: effectiveOwner(
			{ ownerAccountId: doc.ownerAccountId, signOff: doc.signOff },
			ownerCanRead,
			doc.teamOwnerId
		)
	};
}

/**
 * Who a change by `actorId` has to wait for before it is official, or null when it need not: sign-off is
 * off, no owner is named, or the actor is the one who decides. The decider is the EFFECTIVE owner, so a team
 * owner who stands in for an owner who is gone does not wait for themselves (ADR-0037 rules 4 and 6). Cheap
 * when sign-off is off, as it nearly always is: one read.
 */
export async function ownerWait(
	db: Db,
	documentId: string,
	actorId: string
): Promise<EffectiveOwner | null> {
	if (!isId(documentId)) return null;
	const [doc] = await db
		.select({ signOff: document.signOff, ownerAccountId: document.ownerAccountId })
		.from(document)
		.where(eq(document.id, documentId));
	if (!doc?.signOff || doc.ownerAccountId === null) return null;
	const stand = await ownerStanding(db, documentId);
	if (!stand?.effective) return null;
	return mustWaitForOwner({ signOff: true, ownerAccountId: stand.effective.accountId }, actorId)
		? stand.effective
		: null;
}

/** The label a person has in a team, also once they have left it. */
async function labelOf(db: Db, organizationId: string, accountId: string): Promise<string | null> {
	const [row] = await db
		.select({ label: membership.label })
		.from(membership)
		.where(and(eq(membership.organizationId, organizationId), eq(membership.accountId, accountId)))
		.orderBy(desc(membership.joinedAt))
		.limit(1);
	return row?.label ?? null;
}

/** The actor and the document, when the actor may set its owner and sign-off. Asked again under the lock. */
async function mayChange(db: Db, actorId: string, documentId: unknown) {
	const member = await memberOf(db, actorId);
	if (!member || !isId(documentId)) return null;
	const [doc] = await db
		.select({
			id: document.id,
			ownerAccountId: document.ownerAccountId,
			signOff: document.signOff,
			archivedAt: document.archivedAt
		})
		.from(document)
		.where(and(eq(document.id, documentId), eq(document.organizationId, member.organizationId)));
	// An archived document is read-only until it is brought back.
	if (!doc || doc.archivedAt) return null;
	const canRead = (await permissionsOn(db, actorId, doc.id)).has('doc:read');
	const made = await standingOn(db, doc.id, actorId);
	const allowed = maySetOwner({
		accountId: actorId,
		creatorId: made.creator ? actorId : null,
		// The team owner is the only one the rule asks about, and `member` says whether the actor is.
		teamOwnerId: member.isOwner ? actorId : '',
		canRead
	});
	return allowed ? { member, doc } : null;
}

/** The reason, trimmed, or null when there is none; a problem when it is too long. */
function reasonOf(value: unknown): { reason: string | null } | { problem: string } {
	const typed = (typeof value === 'string' ? value : '').trim();
	if (typed.length > MAX_REASON)
		return { problem: `Keep the reason under ${MAX_REASON} characters, or leave it empty.` };
	return { reason: typed === '' ? null : typed };
}

/** Whether some waiting change of the document waits for its owner right now. */
async function ownerHasWaiting(db: Db, documentId: string): Promise<boolean> {
	const waiting = await db
		.select({ at: submission.ownerDueAt })
		.from(submission)
		.where(and(eq(submission.documentId, documentId), eq(submission.status, 'waiting')));
	return waiting.some((w) => w.at !== null);
}

/**
 * Names the document's owner, or takes the owner away (`ownerId: null`). Only the creator, while they can
 * still read the document, and the team owner. The owner must be a current member of the team who can read
 * the document. Sign-off needs an owner, so the owner is not taken away while it is on, nor while changes
 * wait for the owner. One entry with the old and new owner; the reason is optional, at most 500 characters.
 */
export async function setOwner(
	db: Db,
	actorId: string,
	documentId: string,
	input: { ownerId: string | null; reason?: string },
	now: Date
): Promise<Done> {
	const found = await mayChange(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	const { member, doc } = found;
	const typed = reasonOf(input?.reason);
	if ('problem' in typed) return problem(typed.problem);
	const next = input?.ownerId ?? null;
	if (next !== null && !isId(next)) return problem(NOT_A_PERSON);
	if (next === doc.ownerAccountId) return { ok: true };

	// The person named is a current member of this team, not deleted, who can read this document.
	const mayBe = async (tx: Db) => {
		if (next === null) return true;
		const [row] = await tx
			.select({ id: membership.id })
			.from(membership)
			.innerJoin(account, eq(account.id, membership.accountId))
			.where(
				and(
					eq(membership.accountId, next),
					eq(membership.organizationId, member.organizationId),
					isNull(membership.removedAt),
					isNull(account.deletedAt)
				)
			);
		return !!row && (await permissionsOn(tx, next, doc.id)).has('doc:read');
	};
	if (!(await mayBe(db))) return problem(NOT_A_PERSON);

	const after = next === null ? '' : ((await labelOf(db, member.organizationId, next)) ?? '');
	const before =
		doc.ownerAccountId === null
			? ''
			: ((await labelOf(db, member.organizationId, doc.ownerAccountId)) ?? '');
	try {
		// The entry for the change itself, then (filled in under the lock) one quiet note for each change that
		// already waits for the owner, so the new owner is told (ADR-0037 rule 3).
		const events: NewEvent[] = [
			{
				documentId: doc.id,
				organizationId: member.organizationId,
				type: DOCUMENT_OWNER_SET,
				actorLabel: member.label,
				viaAgent: false,
				at: now,
				before,
				after,
				reason: typed.reason
			}
		];
		return await record(
			db,
			() => events,
			async (tx) => {
				const [locked] = await lockDocument(tx, doc.id);
				// Asked again now that the document is held: the actor's standing, the document, the person named.
				const again = await mayChange(tx, actorId, doc.id);
				if (!locked || !again) throw new Stop(problem(NOT_FOUND));
				if (again.doc.ownerAccountId !== doc.ownerAccountId)
					throw new Stop(problem('The owner changed while you were looking. Look again.'));
				if (!(await mayBe(tx))) throw new Stop(problem(NOT_A_PERSON));
				if (next === null) {
					if (again.doc.signOff) throw new Stop(problem(SIGN_OFF_ON));
					if (await ownerHasWaiting(tx, doc.id)) throw new Stop(problem(STILL_WAITING));
				}
				const was = (await ownerStanding(tx, doc.id))?.effective?.accountId ?? null;
				await tx.update(document).set({ ownerAccountId: next }).where(eq(document.id, doc.id));
				if (next !== null && was !== next) {
					const waiting = await tx
						.select({ id: submission.id, at: submission.ownerDueAt })
						.from(submission)
						.where(and(eq(submission.documentId, doc.id), eq(submission.status, 'waiting')))
						.orderBy(submission.submittedAt, submission.id);
					for (const w of waiting.filter((x) => x.at !== null))
						events.push({
							documentId: doc.id,
							organizationId: member.organizationId,
							submissionId: w.id,
							type: CHANGE_OWNER_ASKED,
							actorLabel: KAIRAN,
							viaAgent: false,
							at: now,
							after
						});
				}
				return { ok: true as const };
			}
		);
	} catch (error) {
		if (error instanceof Stop) return error.answer;
		throw error;
	}
}

/**
 * Switches owner sign-off on or off. Only the creator, while they can still read the document, and the team
 * owner. On needs an owner named. Off leaves the changes that wait for the owner waiting (ADR-0037 rule 7).
 * One entry, 'on' or 'off' before and after, with an optional reason of at most 500 characters.
 */
export async function setSignOff(
	db: Db,
	actorId: string,
	documentId: string,
	input: { on: boolean; reason?: string },
	now: Date
): Promise<Done> {
	const found = await mayChange(db, actorId, documentId);
	if (!found) return problem(NOT_FOUND);
	const { member, doc } = found;
	const typed = reasonOf(input?.reason);
	if ('problem' in typed) return problem(typed.problem);
	if (typeof input?.on !== 'boolean') return problem('Switch it on or off.');
	if (input.on === doc.signOff) return { ok: true };
	if (input.on && doc.ownerAccountId === null) return problem(NEEDS_OWNER);
	try {
		return await record(
			db,
			[
				{
					documentId: doc.id,
					organizationId: member.organizationId,
					type: DOCUMENT_SIGN_OFF,
					actorLabel: member.label,
					viaAgent: false,
					at: now,
					before: doc.signOff ? 'on' : 'off',
					after: input.on ? 'on' : 'off',
					reason: typed.reason
				}
			],
			async (tx) => {
				const [locked] = await lockDocument(tx, doc.id);
				const again = await mayChange(tx, actorId, doc.id);
				if (!locked || !again) throw new Stop(problem(NOT_FOUND));
				if (again.doc.signOff !== doc.signOff)
					throw new Stop(problem('The setting changed while you were looking. Look again.'));
				if (input.on && again.doc.ownerAccountId === null) throw new Stop(problem(NEEDS_OWNER));
				await tx.update(document).set({ signOff: input.on }).where(eq(document.id, doc.id));
				return { ok: true as const };
			}
		);
	} catch (error) {
		if (error instanceof Stop) return error.answer;
		throw error;
	}
}
