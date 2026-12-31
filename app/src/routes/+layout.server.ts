import { LOOK_COOKIE, lookOf } from '#lib/look.ts';
import { TIME_ZONE_COOKIE, zoneOf } from '#lib/time-zone.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, depends, cookies }) => {
	// Signing in or out in the browser reruns this, so the header changes without a reload.
	depends('app:account');
	// Rerun once in the browser when its zone is not the one this was written for (+layout.svelte).
	depends('app:zone');
	return {
		account: locals.account ? { email: locals.account.email } : null,
		/** How documents are shown, here and on the public example: Kairan's style or plain Markdown. */
		look: lookOf(cookies.get(LOOK_COOKIE)),
		/** The reader's time zone as their browser last saved it, or UTC: every time is written in it. */
		timeZone: zoneOf(cookies.get(TIME_ZONE_COOKIE))
	};
};
