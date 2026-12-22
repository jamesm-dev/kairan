import { DrizzleQueryError } from 'drizzle-orm';

/**
 * What an error may say in the log. A failed query's own message repeats the values it was sent,
 * which can be what somebody wrote, so only the database's answer is kept.
 */
export function loggable(error: unknown): string {
	const inner = error instanceof DrizzleQueryError ? (error.cause ?? 'a query failed') : error;
	return inner instanceof Error ? (inner.stack ?? inner.message) : String(inner);
}

/**
 * Two changes met and the database undid one of them, all of it: a deadlock (40P01), when each held a lock
 * the other waited for, or a serialization failure (40001). Nothing of it was written, so trying again is fine.
 */
export const collided = (error: unknown) => {
	const cause = (error as { cause?: { code?: string } })?.cause ?? (error as { code?: string });
	return cause?.code === '40P01' || cause?.code === '40001';
};

/** Only the change that met another was undone: a page that makes several, one after another, may have saved some. */
export const COLLIDED =
	'Someone else changed the same thing at the same moment, and your change was stopped. Look again before you try again, in case part of it was saved.';

/** What a person reads on the error page when nothing else answered the error: never the error itself. */
export const shownFor = (error: unknown) =>
	collided(error) ? COLLIDED : 'Something went wrong on our side. Please try again in a moment.';
