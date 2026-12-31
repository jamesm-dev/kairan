/**
 * How the activity panel sits beside a document on a wide screen (ADR-0018): shown or folded away, and
 * how wide. Both are preferences, kept in cookies the server also reads, like the sidebar's, so the
 * first paint is already right. Open unless folded away, and as narrow as it goes until widened.
 */
export const ACTIVITY_COOKIE = 'kairan_activity';
export type ActivityState = 'open' | 'folded';

export const activityState = (value: string | undefined | null): ActivityState =>
	value === 'folded' ? 'folded' : 'open';

/**
 * The panel's width, as a share of the page beside the sidebar, in whole percent: half of it at most.
 * The least is a width, not a share, so app.css holds it (`--activity-width`).
 */
export const ACTIVITY_SHARE_COOKIE = 'kairan_activity_share';
export const MOST_SHARE = 50;

export function activityShare(value: string | undefined | null): number | null {
	if (!/^[1-9]\d?$/.test(value ?? '')) return null;
	return Math.min(Number(value), MOST_SHARE);
}

/**
 * The saved share as a class for the page. The security policy allows no style written in the page, so
 * app.css has one class for each share. Joined like this, Tailwind does not take it for a class itself.
 */
export const shareClass = (share: number | null): string =>
	share === null ? '' : '[--activity-share:' + share + ']';
