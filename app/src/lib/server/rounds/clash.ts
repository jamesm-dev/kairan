/**
 * Finding clashes (ADR-0018 rule 5, ADR-0020): waiting changes of different people that say different
 * things about the same step. No AI: two versions are the same or they are not. A clash is worked out from
 * what waits, never stored, so it is over as soon as the versions are the same or only one is left. What
 * each author answered is kept with their version of the step.
 *
 * It only reads, and asks nothing about access: the callers have.
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { effectiveOwner, tieBreakerOf, type TieBreaker } from '#lib/owners.ts';
import { permissionsOn } from '#lib/server/access/index.ts';
import { account, document, event, membership, organization } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { clashesOn, type Clash, type Side } from './clash-core.ts';

export { clashesOn, type Clash, type Side };

/** What a person was shown, sent back with their answer, so nobody answers versions they have not seen. */
export const seenOf = (clash: Clash) => clash.sides.map((s) => s.mark).join(' ');

/** Its author has kept this version against every other there is now; a new one asks them again. */
export function keeps(clash: Clash, side: Side): boolean {
	const against = side.keptAgainst?.split(' ');
	return (
		against !== undefined &&
		clash.sides.every(
			(other) => other.change.accountId === side.change.accountId || against.includes(other.mark)
		)
	);
}

/**
 * Whether the clash waits for this person: an author who has not answered it, or the team owner, who
 * settles it once every author keeps theirs or the time to answer one of the changes is up.
 */
export function waitsFor(clash: Clash, accountId: string, isOwner: boolean): boolean {
	const unanswered = clash.sides.filter((s) => !keeps(clash, s));
	return (
		unanswered.some((s) => s.change.accountId === accountId) ||
		(isOwner && (unanswered.length === 0 || clash.sides.some((s) => s.change.heldAt !== null)))
	);
}

/**
 * What a person is to a document's clashes besides an author: the team's owner, the document's effective
 * owner (ADR-0037), or its creator.
 */
export type Standing = {
	owner: boolean;
	creator: boolean;
	ownerPresent: boolean;
	/** The person is the document's effective owner: the named owner while they can read it, else the team owner. */
	documentOwner: boolean;
	/** The document's own owner (not the team owner standing in) is the one who can settle: for the words on a page. */
	ownerActs: boolean;
};

/** Nothing: for a reader who is shown no clash. */
export const NO_STANDING: Standing = {
	owner: false,
	creator: false,
	ownerPresent: true,
	documentOwner: false,
	ownerActs: false
};

/**
 * Who breaks a tie: the team owner, the document's owner, or, where there is neither a document owner nor a
 * team owner left to ask, the creator (ADR-0006 rule 9, ADR-0037 rule 11). The rule is `tieBreakerOf`; the
 * callers have checked that the person can read the document, which the creator's power needs.
 */
export const breakerOf = (s: Standing): TieBreaker | null =>
	tieBreakerOf({
		teamOwner: s.owner,
		documentOwner: s.documentOwner,
		creator: s.creator,
		teamOwnerPresent: s.ownerPresent,
		ownerActs: s.ownerActs
	});

/** The document's owner and the creator settle a tie with a reason everyone sees; the team owner may leave it out. */
export const needsReason = (breaker: TieBreaker | null): boolean =>
	breaker === 'document' || breaker === 'creator';

/** Who settles ties here, for everyone's page: the document's owner (with the team owner), the team owner, or the creator. */
export const settledByOf = (s: Standing): TieBreaker =>
	s.ownerActs ? 'document' : s.ownerPresent ? 'owner' : 'creator';

/**
 * Whether this person owns the document's team, is its effective owner, created the document, whether it names
 * an owner, and whether the team has an owner who still belongs to it (their account is not deleted and they were not removed). The creator is who the
 * 'document.created' entry names, by label. It only reads, and asks nothing about access.
 */
export async function standingOn(db: Db, documentId: string, accountId: string): Promise<Standing> {
	const none = NO_STANDING;
	const [doc] = await db
		.select({
			organizationId: document.organizationId,
			ownerId: organization.ownerAccountId,
			namedId: document.ownerAccountId
		})
		.from(document)
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(eq(document.id, documentId));
	if (!doc?.organizationId) return none;
	const [present] = await db
		.select({ id: membership.id })
		.from(membership)
		.innerJoin(account, eq(account.id, membership.accountId))
		.where(
			and(
				eq(membership.accountId, doc.ownerId),
				eq(membership.organizationId, doc.organizationId),
				isNull(membership.removedAt),
				isNull(account.deletedAt)
			)
		)
		.limit(1);
	const [mine] = await db
		.select({ label: membership.label })
		.from(membership)
		.where(
			and(
				eq(membership.accountId, accountId),
				eq(membership.organizationId, doc.organizationId),
				isNull(membership.removedAt)
			)
		);
	const [made] = await db
		.select({ label: event.actorLabel })
		.from(event)
		.where(and(eq(event.documentId, documentId), eq(event.type, 'document.created')))
		.orderBy(asc(event.id))
		.limit(1);
	// The same rule as `ownerStanding`: the named owner while they can read the document, else the team owner.
	const named =
		doc.namedId !== null && (await permissionsOn(db, doc.namedId, documentId)).has('doc:read');
	const effective = effectiveOwner(
		{ ownerAccountId: doc.namedId, signOff: false },
		named,
		doc.ownerId
	);
	return {
		owner: doc.ownerId === accountId,
		creator: !!mine && made?.label === mine.label,
		ownerPresent: !!present,
		documentOwner: effective?.accountId === accountId,
		ownerActs: effective !== null && !effective.standingIn
	};
}
