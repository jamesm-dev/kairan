import { ACTIVITY_SHARE_COOKIE, activityShare } from '#lib/activity.ts';
import { SIDEBAR_COOKIE, sidebarState } from '#lib/sidebar.ts';
import { getDb } from '#lib/server/db/index.ts';
import { loggable } from '#lib/server/errors.ts';
import { markPickedUp, noticesFor } from '#lib/server/notices/read.ts';
import type { LayoutServerLoad } from './$types';

/** What every signed-in page shows of a person's notices: how many are new, and the newest. */
type Shown = { unread: number; newest: { line: string; documentTitle: string } | null };

async function noticesShown(accountId: string, onScreen: boolean): Promise<Shown> {
	try {
		const db = await getDb();
		const now = new Date();
		const { items, unread } = await noticesFor(db, accountId, {
			limit: 1,
			unreadOnly: true,
			withWaiting: false,
			now
		});
		// Picked up only when it is on screen: the Dashboard hides this bar and shows the list itself.
		// Nothing is written when it was already noted: most loads write nothing.
		const fresh = items.filter((i) => !i.pickedUp).map((i) => i.id);
		if (onScreen && fresh.length > 0) await markPickedUp(db, accountId, fresh, now);
		const [newest] = items;
		return {
			unread,
			newest: newest ? { line: newest.line, documentTitle: newest.documentTitle } : null
		};
	} catch (error) {
		// The notices are an extra: a page does not fail for them.
		console.error('notices: the list could not be read:', loggable(error));
		return { unread: 0, newest: null };
	}
}

/** The saved widths go out with the page, so its first paint is already the right one. */
export const load: LayoutServerLoad = async ({ cookies, locals, depends, url }) => {
	// A signal that something is new runs this again (lib/live/listen.ts), and nothing else on the page.
	depends('kairan:notices');
	return {
		sidebar: sidebarState(cookies.get(SIDEBAR_COOKIE)),
		activityShare: activityShare(cookies.get(ACTIVITY_SHARE_COOKIE)),
		/** Only what the sidebar and pages need: the team's name and whether this person owns it. */
		member: locals.member
			? { teamName: locals.member.teamName, isOwner: locals.member.isOwner }
			: null,
		notices: locals.account
			? await noticesShown(locals.account.id, !url.pathname.startsWith('/dashboard'))
			: null,
		/** Whether this page listens for signals: not in the published app until its own channel exists. */
		live: !!locals.account && !__KAIRAN_HOSTED__
	};
};
