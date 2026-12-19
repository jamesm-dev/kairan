/**
 * Finding clashes (ADR-0018 rule 5, ADR-0020): waiting changes of different people that say different
 * things about the same step. No AI: two versions are the same or they are not. A clash is worked out from
 * what waits, never stored, so it is over as soon as the versions are the same or only one is left. What
 * each author answered is kept with their version of the step.
 *
 * It only reads, and asks nothing about access: the callers have.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
	account,
	document,
	event,
	membership,
	organization,
	submissionStep
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import type { Waiting } from './index.ts';
import { fingerprints, stillFits } from './merge.ts';

/** One version of the step: a waiting change that rewords it or takes it out. */
export type Side = {
	change: Waiting;
	/** Which version of which change: another as soon as its author writes other words. */
	mark: string;
	/** The marks its author kept theirs against. Null: they have not. */
	keptAgainst: string | null;
};

/** One step, and every version of it, however many there are. In the order their changes are settled. */
export type Clash = { sectionId: string; sides: Side[] };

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
 * The clashes among a document's waiting changes, in the order of its steps. A change that does not fit
 * the text any more has no part in one: it goes back to its author when its time is up.
 */
export async function clashesOn(db: Db, documentId: string, waiting: Waiting[]): Promise<Clash[]> {
	if (new Set(waiting.map((w) => w.accountId)).size < 2) return [];
	const versions = and(
		inArray(
			submissionStep.submissionId,
			waiting.map((w) => w.id)
		),
		inArray(submissionStep.kind, ['edited', 'removed'])
	);
	// Asked first, and without any text: nearly always no step is in two changes.
	const shared = await db
		.select({ id: submissionStep.sectionId })
		.from(submissionStep)
		.where(versions)
		.groupBy(submissionStep.sectionId)
		.having(sql`count(distinct ${submissionStep.submissionId}) > 1`);
	if (shared.length === 0) return [];

	const rows = await db
		.select({
			submissionId: submissionStep.submissionId,
			sectionId: submissionStep.sectionId,
			kind: submissionStep.kind,
			makes: submissionStep.makes,
			keptAgainst: submissionStep.keptAgainst
		})
		.from(submissionStep)
		.where(
			and(
				versions,
				inArray(
					submissionStep.sectionId,
					shared.map((s) => s.id)
				)
			)
		);
	const touched = await db
		.select({
			submissionId: submissionStep.submissionId,
			sectionId: submissionStep.sectionId,
			words: submissionStep.words
		})
		.from(submissionStep)
		.where(inArray(submissionStep.submissionId, [...new Set(rows.map((r) => r.submissionId))]));
	const steps = await sectionsOf(db, documentId);
	const now = new Map(steps.map((s) => [s.id, fingerprints(s.text)]));
	const overtaken = new Set(touched.filter((s) => !stillFits(now, s)).map((s) => s.submissionId));

	return steps.flatMap(({ id }): Clash[] => {
		const here = rows.filter((r) => r.sectionId === id && !overtaken.has(r.submissionId));
		const sides = waiting.flatMap((change) => {
			const row = here.find((r) => r.submissionId === change.id);
			if (!row) return [];
			// A reworded step from before versions were told apart by their words: told apart by its revision.
			const makes =
				row.makes ?? (row.kind === 'removed' ? 'removed' : `${change.id}.${change.revision}`);
			return [{ ...row, change, makes, mark: `${change.id}:${makes}` }];
		});
		const differ = new Set(sides.map((s) => s.makes)).size > 1;
		// One person's own two changes to a step are theirs to sort out: the first counts, the other goes back.
		const people = new Set(sides.map((s) => s.change.accountId)).size;
		if (!differ || people < 2) return [];
		return [
			{
				sectionId: id,
				sides: sides.map(({ change, mark, keptAgainst }) => ({ change, mark, keptAgainst }))
			}
		];
	});
}

/** What a person is to a document's clashes besides an author: the team's owner, or the document's creator. */
export type Standing = { owner: boolean; creator: boolean; ownerPresent: boolean };

/** Who breaks a tie: the team owner, or, when the team has no owner left to ask, the creator (ADR-0006 rule 9). */
export const breakerOf = (s: Standing): 'owner' | 'creator' | null =>
	s.owner ? 'owner' : s.creator && !s.ownerPresent ? 'creator' : null;

/**
 * Whether this person owns the document's team, created the document, and whether the team has an owner
 * who still belongs to it (their account is not deleted and they were not removed). The creator is who the
 * 'document.created' entry names, by label. It only reads, and asks nothing about access.
 */
export async function standingOn(db: Db, documentId: string, accountId: string): Promise<Standing> {
	const none = { owner: false, creator: false, ownerPresent: true };
	const [doc] = await db
		.select({ organizationId: document.organizationId, ownerId: organization.ownerAccountId })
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
	return {
		owner: doc.ownerId === accountId,
		creator: !!mine && made?.label === mine.label,
		ownerPresent: !!present
	};
}
