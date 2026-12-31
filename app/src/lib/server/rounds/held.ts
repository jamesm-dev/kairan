/**
 * What waits for what at a deadline, besides the clashes among waiting changes (ADR-0020 rule 3,
 * ADR-0032 rule 8): a waiting change that is in a clash the checker found, and that is still open, is held
 * like one in a same-step clash, and is official once the clash is settled, dismissed or over. A change
 * that is official already holds nothing.
 */
import type { Db } from '#lib/server/db/types.ts';
import type { Clash } from './clash.ts';
import { openFoundClashes } from './found-open.ts';
import type { Waiting } from './index.ts';

/** The ids of the waiting changes that are on a side of an open found clash. */
export async function heldByFound(
	db: Db,
	documentId: string,
	waiting: Waiting[],
	sameStep: Clash[]
): Promise<Set<string>> {
	const open = await openFoundClashes(db, documentId, waiting, sameStep);
	const waits = new Set(waiting.map((w) => w.id));
	return new Set(
		open
			.flatMap((c) => [c.submissionId, c.otherSubmissionId])
			.filter((id): id is string => id !== null && waits.has(id))
	);
}
