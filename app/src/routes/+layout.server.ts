import { LOOK_COOKIE, lookOf } from '#lib/look.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, depends, cookies }) => {
	// Signing in or out in the browser reruns this, so the header changes without a reload.
	depends('app:account');
	return {
		account: locals.account ? { email: locals.account.email } : null,
		/** How documents are shown, here and on the public example: Kairan's style or plain Markdown. */
		look: lookOf(cookies.get(LOOK_COOKIE))
	};
};
