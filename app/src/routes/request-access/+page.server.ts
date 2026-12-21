import { fail } from '@sveltejs/kit';
import { askForAccess } from '#lib/server/access-requests/index.ts';
import { FREE_ASKS_ON_A_COMPUTER, FREE_ASKS_PER_CLIENT } from '#lib/server/accounts/slowdown.ts';
import { getDb } from '#lib/server/db/index.ts';
import type { Actions } from './$types';

const field = (data: FormData, name: string) => {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
};

/**
 * Anyone may ask for access (ADR-0044 rule 2, TSK-25FB86), signed in or not. The answer never says whether the
 * address has an account or a request already: a valid form always gets the same thank-you.
 */
export const actions = {
	default: async ({ request, getClientAddress }) => {
		const data = await request.formData();
		const typed = {
			email: field(data, 'email'),
			role: field(data, 'role'),
			teamName: field(data, 'teamName')
		};
		// The published site slows a client after a few asks; a computer, where everyone is one address, barely does.
		const free = __KAIRAN_HOSTED__ ? FREE_ASKS_PER_CLIENT : FREE_ASKS_ON_A_COMPUTER;
		const result = await askForAccess(await getDb(), typed, new Date(), getClientAddress(), free);
		if (!result.ok)
			return fail(result.problems.form?.startsWith('Too many') ? 429 : 400, {
				problems: result.problems,
				typed
			});
		return { done: true as const };
	}
} satisfies Actions;
