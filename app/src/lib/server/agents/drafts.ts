/**
 * An assistant takes back a draft only if it is still exactly the one in hand: the same words, on the same
 * version, saved at the same moment. One conditional delete, so a person who saves their own draft in the
 * browser at that very instant never loses it. A draft is its author's workspace (ADR-0018): no entry.
 */
import { and, eq } from 'drizzle-orm';
import { draft } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

export type HeldDraft = { text: string; baseVersion: number; savedAt: Date };

/** Whether the draft was still that one, and is now gone. */
export async function discardIfUnchanged(
	db: Db,
	accountId: string,
	documentId: string,
	held: HeldDraft
): Promise<boolean> {
	const gone = await db
		.delete(draft)
		.where(
			and(
				eq(draft.documentId, documentId),
				eq(draft.accountId, accountId),
				eq(draft.text, held.text),
				eq(draft.baseVersion, held.baseVersion),
				eq(draft.savedAt, held.savedAt)
			)
		)
		.returning({ id: draft.documentId });
	return gone.length > 0;
}
