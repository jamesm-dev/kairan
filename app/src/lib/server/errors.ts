import { DrizzleQueryError } from 'drizzle-orm';

/**
 * What an error may say in the log. A failed query's own message repeats the values it was sent,
 * which can be what somebody wrote, so only the database's answer is kept.
 */
export function loggable(error: unknown): string {
	const inner = error instanceof DrizzleQueryError ? (error.cause ?? 'a query failed') : error;
	return inner instanceof Error ? (inner.stack ?? inner.message) : String(inner);
}
