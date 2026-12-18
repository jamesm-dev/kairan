import { and, eq, lte, or } from 'drizzle-orm';
import { checkEntry } from '../db/schema.ts';
import type { Change } from '../mediator/mediator.ts';
import type { Db } from '../db/types.ts';

export type { Change };

export type CheckKind = 'check' | 'combine' | 'pass';
export type CheckStatus = 'waiting' | 'taken' | 'done' | 'failed';
export type CheckEntry = typeof checkEntry.$inferSelect;

type Common = {
	documentId: string;
	organizationId: string;
	/** The moment it was added; also when it may first be taken unless `notBefore` says later. */
	now: Date;
	notBefore?: Date;
	/**
	 * The team the pace is counted against (ADR-0023 rule 4): the owner's team, never the key or any part
	 * of it. Null: Kairan's own key.
	 */
	paidBy?: string | null;
};

export type EnqueueCheck = Common & {
	/** Null for a direct change, official at once: it was never submitted, and `revision` is the document's new version. */
	submissionId: string | null;
	revision: number;
	/** The waiting steps, as the mediator takes them. Stored as a snapshot and cleared when done. */
	changes: Change[];
};

export type EnqueueJob = Common & {
	kind: 'combine' | 'pass';
	/** A combine is for one step: the step's section id (a same-step clash has no table, ADR-0020). */
	sectionId?: string | null;
	/** The found clash a combine job is about, when it is for a found clash and not a same-step one. */
	foundClashId?: string | null;
	submissionId?: string | null;
	revision?: number | null;
	changes?: Change[] | null;
};

async function insert(
	tx: Db,
	kind: CheckKind,
	input: Common & {
		submissionId?: string | null;
		revision?: number | null;
		changes?: Change[] | null;
		sectionId?: string | null;
		foundClashId?: string | null;
	}
): Promise<string> {
	const [row] = await tx
		.insert(checkEntry)
		.values({
			kind,
			documentId: input.documentId,
			organizationId: input.organizationId,
			submissionId: input.submissionId ?? null,
			revision: input.revision ?? null,
			// A copy: later edits to the caller's list must not change what waits in the line.
			changes: input.changes ? structuredClone(input.changes) : null,
			sectionId: input.sectionId ?? null,
			foundClashId: input.foundClashId ?? null,
			status: 'waiting',
			notBefore: input.notBefore ?? input.now,
			paidBy: input.paidBy ?? null,
			enqueuedAt: input.now
		})
		.returning({ id: checkEntry.id });
	if (!row) throw new Error('The waiting line did not return the new entry.');
	return row.id;
}

/**
 * Add a check to the waiting line inside the caller's transaction (pass `tx` from `record()`), so a
 * change and its check are written together or not at all. Call `kick()` after the transaction commits.
 */
export function enqueueCheck(tx: Db, input: EnqueueCheck): Promise<string> {
	return insert(tx, 'check', input);
}

/** The same for a combine or a pass job. */
export function enqueueJob(tx: Db, input: EnqueueJob): Promise<string> {
	return insert(tx, input.kind, input);
}

/**
 * What the worker may take at `now`: waiting, and not to be tried before a later time; or taken by a worker
 * whose time ran out (it died), which is tried again.
 */
export const isDue = (now: Date) =>
	or(
		and(eq(checkEntry.status, 'waiting'), lte(checkEntry.notBefore, now)),
		and(eq(checkEntry.status, 'taken'), lte(checkEntry.takenUntil, now))
	);

/** Whether anything in the waiting line is due: what the schedule asks before it starts the worker. */
export async function hasDue(db: Db, now: Date): Promise<boolean> {
	return (await db.$count(checkEntry, isDue(now))) > 0;
}
