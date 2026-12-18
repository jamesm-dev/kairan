import type { HandleClientError } from '@sveltejs/kit/hooks';
import { keepPreference } from '#lib/preference.ts';
import { TIME_ZONE_COOKIE } from '#lib/time-zone.ts';

// The reader's time zone, for the server to write times in from the next visit on (no inline script).
try {
	keepPreference(
		TIME_ZONE_COOKIE,
		encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)
	);
} catch {
	// Without a zone, times stay in UTC.
}

/**
 * A link or a button pressed while a page's scripts are still loading starts an ordinary visit. Safari
 * then stops those scripts, and SvelteKit answers a script that failed by loading the same page again,
 * which calls off the visit: the press is lost, and so is what was typed. So an error met while the
 * person is leaving waits here. The page is gone before the wait ends; if it stays after all (the link
 * was a download), the error is handled then, as always.
 */
const WAIT = 10_000;
let leavingUntil = 0;
const leave = () => (leavingUntil = Date.now() + WAIT);

// iPhones never send `beforeunload`, so the press itself is watched too. A press that SvelteKit or a
// component has taken care of is marked as handled by the time it gets here.
addEventListener('beforeunload', leave);
addEventListener('submit', (event) => {
	if (!event.defaultPrevented) leave();
});
addEventListener('click', (event) => {
	const link = event.target instanceof Element && event.target.closest('a[href]');
	if (link && !event.defaultPrevented) leave();
});

export const handleError: HandleClientError = async (caught) => {
	const left = leavingUntil - Date.now();
	if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
	// What SvelteKit itself does where there is no hook.
	if (caught.kind === 'unknown') console.error(caught.error);
};
