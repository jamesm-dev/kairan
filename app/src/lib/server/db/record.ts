import { event } from './schema.ts';
import type { Db } from './types.ts';

export type NewEvent = Omit<typeof event.$inferInsert, 'id'>;
/** An entry about a team: its organization is filled in by `recordForTeam`, and it names no document. */
export type NewTeamEvent = Omit<NewEvent, 'organizationId' | 'documentId' | 'sectionId'>;

/**
 * The only way state changes (ADR-0005): the change and its entry in the record are written in one
 * transaction, so neither can exist without the other. `events` may be a function, for a change that
 * only knows what it did once it holds its locks: it is asked after `write`, inside the same transaction.
 */
export function record<T>(
	db: Db,
	events: NewEvent[] | (() => NewEvent[]),
	write: (tx: Db) => Promise<T>
): Promise<T> {
	const none = 'A change needs at least one entry in the record.';
	if (Array.isArray(events) && events.length === 0) throw new Error(none);
	return db.transaction(async (tx) => {
		const result = await write(tx);
		const entries = Array.isArray(events) ? events : events();
		if (entries.length === 0) throw new Error(none);
		await tx.insert(event).values(entries);
		return result;
	});
}

/** `record()` for a change to a team (ADR-0013): every entry is stamped with the organization. */
export function recordForTeam<T>(
	db: Db,
	organizationId: string,
	events: NewTeamEvent[],
	write: (tx: Db) => Promise<T>
): Promise<T> {
	return record(
		db,
		events.map((entry) => ({ ...entry, organizationId })),
		write
	);
}
