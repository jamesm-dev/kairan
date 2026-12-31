/**
 * Whether a team's own key works (ADR-0040 rule 10). The clash worker writes it: when the company refuses the key,
 * says it is out of credit, or the key is gone, `team_key.failed_at` and `failure` are set together and one
 * `key.failed` entry is written for the failure; the first success after it clears both and writes `key.working`.
 * `failure` is one of four fixed codes, never the company's own message, which may repeat part of the key.
 * Shown to the team owner, never sent (a notice always belongs to a document).
 */
import { eq } from 'drizzle-orm';
import { CLAUDE_CHECKER_LABEL } from '#lib/clashes.ts';
import { record } from '#lib/server/db/record.ts';
import { teamKey } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { KEY_FAILED, KEY_WORKING } from './events.ts';

export const KEY_FAILURES = ['refused', 'no_credit', 'gone', 'other'] as const;
export type KeyFailure = (typeof KEY_FAILURES)[number];

/** Thrown inside the change to undo it: nothing changed, so there is nothing to record. */
class Unchanged extends Error {}

/**
 * Marks the key as failing, and writes one entry. A key already failing for the same reason is left alone (one
 * entry for each failure, not for each retry); a different reason is a new failure. False when nothing changed,
 * or the team has no key any more.
 */
export async function keyFailed(
	db: Db,
	organizationId: string,
	failure: KeyFailure,
	now: Date,
	/** When the key the failed call used was saved: a key saved since is a new key, and is not marked. */
	keySetAt?: Date
): Promise<boolean> {
	let was: string | null = null;
	try {
		await record(
			db,
			() => [
				{
					type: KEY_FAILED,
					actorLabel: CLAUDE_CHECKER_LABEL,
					viaAgent: false,
					at: now,
					before: was,
					after: failure,
					reason: null,
					organizationId
				}
			],
			async (tx) => {
				const [row] = await tx
					.select({ failure: teamKey.failure, setAt: teamKey.setAt })
					.from(teamKey)
					.where(eq(teamKey.organizationId, organizationId))
					.for('update');
				if (!row || row.failure === failure) throw new Unchanged();
				if (keySetAt && row.setAt.getTime() !== keySetAt.getTime()) throw new Unchanged();
				was = row.failure;
				await tx
					.update(teamKey)
					.set({ failedAt: now, failure })
					.where(eq(teamKey.organizationId, organizationId));
			}
		);
	} catch (error) {
		if (error instanceof Unchanged) return false;
		throw error;
	}
	return true;
}

/** The key worked: a failure it had is cleared, with one entry. False when it was not failing. */
export async function keyWorked(
	db: Db,
	organizationId: string,
	now: Date,
	keySetAt?: Date
): Promise<boolean> {
	// One cheap look first: nearly every success finds nothing to clear, and writes nothing.
	const [seen] = await db
		.select({ failure: teamKey.failure, setAt: teamKey.setAt })
		.from(teamKey)
		.where(eq(teamKey.organizationId, organizationId));
	if (!seen?.failure) return false;
	if (keySetAt && seen.setAt.getTime() !== keySetAt.getTime()) return false;
	let was: string | null = null;
	try {
		await record(
			db,
			() => [
				{
					type: KEY_WORKING,
					actorLabel: CLAUDE_CHECKER_LABEL,
					viaAgent: false,
					at: now,
					before: was,
					after: null,
					reason: null,
					organizationId
				}
			],
			async (tx) => {
				const [row] = await tx
					.select({ failure: teamKey.failure, setAt: teamKey.setAt })
					.from(teamKey)
					.where(eq(teamKey.organizationId, organizationId))
					.for('update');
				if (!row?.failure) throw new Unchanged();
				// Read again under the lock: a key saved since the look above is a new key, not blamed or cleared.
				if (keySetAt && row.setAt.getTime() !== keySetAt.getTime()) throw new Unchanged();
				was = row.failure;
				await tx
					.update(teamKey)
					.set({ failedAt: null, failure: null })
					.where(eq(teamKey.organizationId, organizationId));
			}
		);
	} catch (error) {
		if (error instanceof Unchanged) return false;
		throw error;
	}
	return true;
}
