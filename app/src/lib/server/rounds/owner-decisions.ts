/**
 * What waits for one person as the owner (ADR-0037 rules 3 to 6): documents holding a change that was agreed
 * to and now waits for the owner's yes or no, where this person is the one who decides it now: the document's
 * owner, or the team owner standing in for an owner who is gone or can no longer read it. get_pending shows
 * these and the evidence check compares them, so both ask here and see the same documents. Bounded: at most
 * OWNER_DOCUMENTS documents, the longest-waiting first, however many changes wait.
 */
import { and, asc, eq, exists, isNotNull, isNull, ne, notExists, or, sql } from 'drizzle-orm';
import { mayDecideForOwner } from '#lib/owners.ts';
import { documentIdsWith } from '#lib/server/access/index.ts';
import { document, membership, organization, submission } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ownerStanding } from '#lib/server/documents/owner.ts';
import { memberOf } from '#lib/server/team/index.ts';

/** Documents looked at: far more than anyone has waiting on them at once. */
export const OWNER_DOCUMENTS = 30;

export type OwnerDecisions = { id: string; title: string; changes: number }[];

type Row = { id: string; title: string; changes: number; since: Date; named: string | null };

/** Documents with a change that waits for this person's decision, longest-waiting first. */
export async function ownerDecisions(db: Db, accountId: string): Promise<OwnerDecisions> {
	const member = await memberOf(db, accountId);
	if (!member) return [];
	/** The document's named owner is an active member of its team: access/index.ts's own test of one. */
	const ownerIsActive = () =>
		db
			.select({ one: sql`1` })
			.from(membership)
			.where(
				and(
					eq(membership.organizationId, document.organizationId),
					eq(membership.accountId, document.ownerAccountId),
					isNull(membership.removedAt)
				)
			);
	const base = [
		eq(submission.status, 'waiting'),
		isNotNull(submission.ownerDueAt),
		isNull(document.archivedAt),
		eq(document.organizationId, member.organizationId)
	];
	const select = () =>
		db
			.select({
				id: document.id,
				title: document.title,
				changes: sql<number>`count(*)::int`,
				since: sql<Date>`min(${submission.ownerDueAt})`.mapWith(submission.ownerDueAt),
				named: document.ownerAccountId
			})
			.from(submission)
			.innerJoin(document, eq(document.id, submission.documentId))
			.innerJoin(organization, eq(organization.id, document.organizationId));
	const order = [sql`min(${submission.ownerDueAt})`, asc(document.id)] as const;
	// Q1: the documents they are named owner of, and those of a team they own whose owner is no longer a member.
	const mine: Row[] = await select()
		.where(
			and(
				...base,
				or(
					eq(document.ownerAccountId, accountId),
					and(eq(organization.ownerAccountId, accountId), notExists(ownerIsActive()))
				)
			)
		)
		.groupBy(document.id, document.title, document.ownerAccountId)
		.orderBy(...order)
		.limit(OWNER_DOCUMENTS);
	// Q2: a team owner also stands in where the owner is a member who can no longer read the document.
	const standing: Row[] = member.isOwner
		? await select()
				.where(
					and(
						...base,
						eq(organization.ownerAccountId, accountId),
						ne(document.ownerAccountId, accountId),
						exists(ownerIsActive())
					)
				)
				.groupBy(document.id, document.title, document.ownerAccountId)
				.orderBy(...order)
				.limit(OWNER_DOCUMENTS)
		: [];
	const readable = await documentIdsWith(db, accountId, 'doc:read');
	const out: Row[] = [];
	const seen = new Set<string>();
	// Q1 is settled by the query: the named owner decides while they can read it, and a team owner decides
	// where the named owner is no longer a member. Only Q2's owners, still members, need asking about.
	for (const d of mine) {
		if (seen.has(d.id) || !readable.has(d.id)) continue;
		seen.add(d.id);
		out.push(d);
	}
	for (const d of standing) {
		if (seen.has(d.id) || !readable.has(d.id)) continue;
		seen.add(d.id);
		const stand = await ownerStanding(db, d.id);
		if (mayDecideForOwner(stand?.effective ?? null, accountId)) out.push(d);
	}
	return out
		.sort((x, y) => x.since.getTime() - y.since.getTime() || x.id.localeCompare(y.id))
		.slice(0, OWNER_DOCUMENTS)
		.map(({ id, title, changes }) => ({ id, title, changes }));
}
