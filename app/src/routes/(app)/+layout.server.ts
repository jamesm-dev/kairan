import { ACTIVITY_SHARE_COOKIE, activityShare } from '#lib/activity.ts';
import { SIDEBAR_COOKIE, sidebarState } from '#lib/sidebar.ts';
import type { LayoutServerLoad } from './$types';

/** The saved widths go out with the page, so its first paint is already the right one. */
export const load: LayoutServerLoad = ({ cookies, locals }) => ({
	sidebar: sidebarState(cookies.get(SIDEBAR_COOKIE)),
	activityShare: activityShare(cookies.get(ACTIVITY_SHARE_COOKIE)),
	/** Only what the sidebar and pages need: the team's name and whether this person owns it. */
	member: locals.member
		? { teamName: locals.member.teamName, isOwner: locals.member.isOwner }
		: null
});
