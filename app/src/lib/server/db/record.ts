import { event } from './schema.ts';
import type { Db } from './types.ts';

export type NewEvent = Omit<typeof event.$inferInsert, 'id'>;

/**
 * The only way state changes (ADR-0005): the change and its entry in the record are written in one
 * transaction, so neither can exist without the other.
 */
export function record<T>(db: Db, events: NewEvent[], write: (tx: Db) => Promise<T>): Promise<T> {
	if (events.length === 0) throw new Error('A change needs at least one entry in the record.');
	return db.transaction(async (tx) => {
		const result = await write(tx);
		await tx.insert(event).values(events);
		return result;
	});
}
