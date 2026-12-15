import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, depends }) => {
	// Signing in or out in the browser reruns this, so the header changes without a reload.
	depends('app:account');
	return { account: locals.account ? { email: locals.account.email } : null };
};
