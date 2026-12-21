/**
 * What is queued for the clash checker when something becomes official, apart from a submit: a pass over
 * a finished round (TSK-E37F0A) and the check of a direct change (ADR-0032 rule 1). Imports no other part
 * of rounds, so that `leaving.ts` and the editor can use it.
 */
import { and, eq } from 'drizzle-orm';
import type { Change } from '#lib/server/checks/changes.ts';
import { enqueueCheck, enqueueJob } from '#lib/server/checks/line.ts';
import { checkEntry, document, submission } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

/**
 * When the last change of one send-out is settled (official, sent back or taken back) and at least one of
 * them became official, a pass over the new version is offered: one waiting entry per document version,
 * never two. Call it inside the same `record()` call that settled the change, and `kick()` after the commit
 * when it says true.
 */
export async function offerPass(
	tx: Db,
	change: { documentId: string; organizationId: string; outAt: Date | null },
	now: Date
): Promise<boolean> {
	if (!change.outAt) return false;
	const round = await tx
		.select({ status: submission.status })
		.from(submission)
		.where(and(eq(submission.documentId, change.documentId), eq(submission.outAt, change.outAt)));
	if (round.some((r) => r.status === 'waiting') || !round.some((r) => r.status === 'agreed'))
		return false;
	const [doc] = await tx
		.select({ version: document.version })
		.from(document)
		.where(eq(document.id, change.documentId));
	if (!doc) return false;
	const has = await tx.$count(
		checkEntry,
		and(
			eq(checkEntry.documentId, change.documentId),
			eq(checkEntry.kind, 'pass'),
			eq(checkEntry.revision, doc.version)
		)
	);
	if (has > 0) return false;
	await enqueueJob(tx, {
		kind: 'pass',
		documentId: change.documentId,
		organizationId: change.organizationId,
		revision: doc.version,
		now
	});
	return true;
}

/**
 * The check of a change that is official at once, with no submission: a direct change on a document
 * without the gate, or the owner's own edit (ADR-0032 rule 1). `version` is the document's new version.
 * Call it inside the `record()` call that makes the change, and `kick()` after the commit. A document of no team
 * (a solo document, ADR-0044) is never checked: no `organizationId`, no entry, so no call to any AI company.
 */
export async function enqueueDirectCheck(
	tx: Db,
	input: {
		documentId: string;
		organizationId: string | null;
		version: number;
		changes: Change[];
		now: Date;
	}
): Promise<void> {
	if (input.changes.length === 0 || input.organizationId === null) return;
	await enqueueCheck(tx, {
		documentId: input.documentId,
		organizationId: input.organizationId,
		// A direct change has no submission.
		submissionId: null,
		revision: input.version,
		changes: input.changes,
		now: input.now
	});
}
