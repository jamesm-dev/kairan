/**
 * Whether the activity panel sits beside a document on a wide screen (ADR-0018): a preference, kept in
 * a cookie the server also reads, like the sidebar's, so the first paint is already right. Open unless
 * folded away.
 */
export const ACTIVITY_COOKIE = 'kairan_activity';
export type ActivityState = 'open' | 'folded';

export const activityState = (value: string | undefined | null): ActivityState =>
	value === 'folded' ? 'folded' : 'open';
