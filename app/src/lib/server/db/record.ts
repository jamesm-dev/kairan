import { currentActing, markedFor } from '#lib/server/agents/acting.ts';
import { publish } from '#lib/server/live/signals.ts';
import { writeNotices } from '#lib/server/notices/write.ts';
import { event } from './schema.ts';
import type { Db } from './types.ts';

export type NewEvent = Omit<typeof event.$inferInsert, 'id'>;
/** An entry about a team: its organization is filled in by `recordForTeam`, and it names no document. */
export type NewTeamEvent = Omit<NewEvent, 'organizationId' | 'documentId' | 'sectionId'>;

/**
 * The people to signal for the transactions `record()` has open, until each commits. A `record()` inside
 * another one's transaction adds its people here, and only the outermost commit sends them.
 */
const NONE = 'A change needs at least one entry in the record.';

const waiting = new WeakMap<object, Set<string>>();

/** A transaction handle has `rollback`; the database itself does not. */
const inTransaction = (db: Db) =>
	typeof (db as unknown as { rollback?: unknown }).rollback === 'function';

/**
 * The only way state changes (ADR-0005): the change and its entry in the record are written in one
 * transaction, so neither can exist without the other. `events` may be a function, for a change that
 * only knows what it did once it holds its locks: it is asked after `write`, inside the same transaction.
 *
 * The same transaction writes who is told about it (`server/notices`), and the entries a person made
 * through an agent's key are marked as such (`server/agents/acting.ts`, read once before the transaction).
 * After the outermost commit, the people with something new get a signal, which carries no text.
 */
export function record<T>(
	db: Db,
	events: NewEvent[] | (() => NewEvent[]),
	write: (tx: Db) => Promise<T>
): Promise<T> {
	const none = NONE;
	// Thrown at once, not as a rejection: a change with nothing to record is a mistake in the code.
	if (Array.isArray(events) && events.length === 0) throw new Error(none);
	return recordAll(db, events, write);
}

async function recordAll<T>(
	db: Db,
	events: NewEvent[] | (() => NewEvent[]),
	write: (tx: Db) => Promise<T>
): Promise<T> {
	const acting = currentActing();
	const nested = inTransaction(db) ? waiting.get(db) : undefined;
	// Its commit cannot be waited for, so a signal would be lost without a word: said aloud where it can be.
	if (inTransaction(db) && !nested && process.env.NODE_ENV !== 'production')
		throw new Error('record() was given a transaction that record() did not open.');
	const told = new Set<string>();
	const result = await db.transaction(async (tx) => {
		waiting.set(tx, told);
		const out = await write(tx);
		const entries = markedFor(Array.isArray(events) ? events : events(), acting);
		if (entries.length === 0) throw new Error(NONE);
		const written = await tx.insert(event).values(entries).returning({
			id: event.id,
			type: event.type,
			documentId: event.documentId,
			organizationId: event.organizationId,
			sectionId: event.sectionId,
			submissionId: event.submissionId,
			actorLabel: event.actorLabel,
			at: event.at,
			after: event.after
		});
		for (const id of await writeNotices(tx, written)) told.add(id);
		return out;
	});
	// Only here has it committed. Inside another transaction it waits for that one; one this function did
	// not open cannot be waited for, so it tells nobody (nothing in the app does that).
	if (nested) for (const id of told) nested.add(id);
	else if (!inTransaction(db)) publish(told);
	return result;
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
