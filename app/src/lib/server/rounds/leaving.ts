/**
 * Someone leaving a team, removed by its owner or by deleting their account: every change of theirs still
 * waiting there goes back to them at once, and none becomes official without them (ADR-0026). Apart from
 * `./index.ts`, which needs `#lib/server/team`, so that the team's own module can call it.
 */
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { NewEvent } from '#lib/server/db/record.ts';
import { document, submission, submissionStep } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { CHANGE_BACK } from './events.ts';
import { offerPass } from './pass.ts';

/** Why a change went back, in `submission.backWhy` and its entry's `after`: its author left the team. */
export const LEFT = 'left';

/**
 * Sends back every change `person` has waiting in this team, with one entry each. Call it before their
 * account or membership is locked: it first takes the row lock of each document it changes, in one order,
 * as sharing and a round going out lock a document before the member, so they take turns. A change
 * submitted at this very moment, on a document not locked here, goes back when its round closes instead.
 * Whether a pass was queued (see `offerPass`).
 */
export async function sendBackOnLeaving(
	tx: Db,
	organizationId: string,
	person: { accountId: string; label: string },
	now: Date,
	events: NewEvent[]
): Promise<boolean> {
	const theirs = and(
		eq(submission.organizationId, organizationId),
		eq(submission.accountId, person.accountId),
		eq(submission.status, 'waiting')
	);
	const on = await tx
		.selectDistinct({ id: submission.documentId })
		.from(submission)
		.where(theirs)
		.orderBy(asc(submission.documentId));
	if (on.length === 0) return false;
	const ids = on.map((d) => d.id);
	await tx
		.select({ id: document.id })
		.from(document)
		.where(inArray(document.id, ids))
		.orderBy(asc(document.id))
		.for('update');
	const sent = await tx
		.update(submission)
		.set({ status: 'back', backWhy: LEFT, settledAt: now })
		.where(and(theirs, inArray(submission.documentId, ids)))
		.returning({
			id: submission.id,
			documentId: submission.documentId,
			organizationId: submission.organizationId,
			reason: submission.reason,
			outAt: submission.outAt,
			submittedAt: submission.submittedAt
		});
	sent.sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || cmp(a.id, b.id));
	for (const change of sent)
		events.push({
			documentId: change.documentId,
			organizationId: change.organizationId,
			submissionId: change.id,
			type: CHANGE_BACK,
			actorLabel: person.label,
			viaAgent: false,
			at: now,
			reason: change.reason,
			before: now.toISOString(),
			after: LEFT
		});
	// One of them may have been the last of its send-out to be settled: the pass is offered then. When this
	// says true, the caller calls `kick()` once the transaction has committed.
	let offered = false;
	const rounds = new Set<string>();
	for (const change of sent) {
		const round = `${change.documentId} ${change.outAt?.getTime()}`;
		if (rounds.has(round)) continue;
		rounds.add(round);
		offered = (await offerPass(tx, change, now)) || offered;
	}
	return offered;
}

/**
 * Lets go of every change of this account's that went back and was never picked up: what it would have
 * made is deleted with the account, as its drafts are. The record keeps that it went back (ADR-0026).
 */
export async function letGoOfAll(tx: Db, accountId: string, now: Date): Promise<void> {
	const gone = await tx
		.update(submission)
		.set({ text: null, handledAt: now })
		.where(
			and(
				eq(submission.accountId, accountId),
				eq(submission.status, 'back'),
				isNull(submission.handledAt)
			)
		)
		.returning({ id: submission.id });
	if (gone.length > 0)
		await tx.delete(submissionStep).where(
			inArray(
				submissionStep.submissionId,
				gone.map((g) => g.id)
			)
		);
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
