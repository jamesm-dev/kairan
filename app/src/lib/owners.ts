/**
 * Who owns a document and what that decides (ADR-0037), in rules only: no database, no clock. The pages
 * and `server/` ask these with plain data they have already read.
 */

/** What a document says about its owner. `ownerAccountId` is null when it has none. */
export type OwnerFacts = { ownerAccountId: string | null; signOff: boolean };

/** Who the actor is in relation to the document and its team. */
export type Standing = {
	accountId: string;
	/** Made the document. Null when nobody did (the public example). */
	creatorId: string | null;
	/** The owner of the team the document belongs to. */
	teamOwnerId: string;
	/** Whether the actor can still read the document: the creator's powers last only while they can (ADR-0037 rule 2). */
	canRead: boolean;
};

/**
 * Who sets the document's owner and its sign-off: the creator (while they can read it) and the
 * team owner, nobody else (ADR-0037 rule 2). The owner they name must be a current member who can read the document: the caller checks.
 */
export const maySetOwner = (who: Standing): boolean =>
	who.accountId === who.teamOwnerId ||
	(who.canRead && who.creatorId !== null && who.accountId === who.creatorId);

/** The person who may decide, and whether they are standing in because the named owner is gone. */
export type EffectiveOwner = { accountId: string; standingIn: boolean };

/**
 * Who decides what waits for the owner: the owner named, while they are still a member who can read the
 * document; else the team owner, until a new owner is set (ADR-0037 rule 6). Null when no owner is named.
 */
export function effectiveOwner(
	facts: OwnerFacts,
	ownerCanRead: boolean,
	teamOwnerId: string
): EffectiveOwner | null {
	if (facts.ownerAccountId === null) return null;
	if (ownerCanRead) return { accountId: facts.ownerAccountId, standingIn: false };
	return { accountId: teamOwnerId, standingIn: true };
}

/**
 * Whether a change by `actorId` must wait for the owner before it is official, however it would otherwise
 * have become so: sign-off is on, an owner is named, and the actor is not that owner. The team owner is not
 * exempt (ADR-0037 rule 3), and the owner's own changes need no separate sign-off (rule 4).
 */
export const mustWaitForOwner = (facts: OwnerFacts, actorId: string): boolean =>
	facts.signOff && facts.ownerAccountId !== null && facts.ownerAccountId !== actorId;

/** Whether the actor may approve or reject what waits for the owner. */
export const mayDecideForOwner = (effective: EffectiveOwner | null, actorId: string): boolean =>
	effective !== null && effective.accountId === actorId;

/**
 * Who may make a change that was sent back by objection official anyway (ADR-0037 rule 8): the document's
 * owner (or the team owner standing in), the team owner, or anyone holding `doc:override` on the document.
 * The caller also checks that the change is still back, not picked up or let go, and that its text still fits.
 */
export function mayOverride(who: {
	accountId: string;
	teamOwnerId: string;
	effective: EffectiveOwner | null;
	holdsOverride: boolean;
}): boolean {
	return (
		who.holdsOverride ||
		who.accountId === who.teamOwnerId ||
		(who.effective !== null && who.effective.accountId === who.accountId)
	);
}

/** Who settles a tie, by rank: see `tieBreakerOf`. */
export type TieBreaker = 'owner' | 'document' | 'creator';

/** What decides who settles a tie on one document, as plain facts the caller has read. */
export type TieStanding = {
	/** The actor owns the document's team. */
	teamOwner: boolean;
	/** The actor is the document's effective owner (the named owner while they can read it, else the team owner). */
	documentOwner: boolean;
	/** The actor made the document and can still read it. */
	creator: boolean;
	/** The team's owner still belongs to the team. */
	teamOwnerPresent: boolean;
	/** The document's named owner can act: a member who can still read it (not the team owner standing in). */
	ownerActs: boolean;
};

/**
 * Who settles a same-step clash or a found clash's tie on a document (ADR-0037 rule 11): the team owner as
 * ever (ADR-0018; their reason is optional); the document's owner, who says why, for everyone to see; the
 * creator only where the document has no owner who can act AND the team has no owner left (ADR-0006 rule 9), who says why
 * too. One rule for `rounds/clash.ts`, `settling.ts`, `found.ts` and Pending.
 */
export function tieBreakerOf(s: TieStanding): TieBreaker | null {
	if (s.teamOwner) return 'owner';
	if (s.documentOwner) return 'document';
	if (s.creator && !s.ownerActs && !s.teamOwnerPresent) return 'creator';
	return null;
}
