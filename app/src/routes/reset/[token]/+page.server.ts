import { fail } from '@sveltejs/kit';
import { previewReset, useResetLink } from '#lib/server/accounts/reset.ts';
import type { Problems } from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * An access reset link (ADR-0041). Public: the link itself is the secret, so the page is never stored
 * anywhere (`no-store`), and every link that does not work gets the same words.
 */
export const load: PageServerLoad = async ({ params, setHeaders, getClientAddress }) => {
	setHeaders({ 'cache-control': 'no-store' });
	return {
		preview: await previewReset(await getDb(), params.token, new Date(), getClientAddress())
	};
};

const field = (data: FormData, name: string) => {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
};

export const actions = {
	/** Never carries a password back: only what to fix, or the email and the new recovery codes (shown once). */
	default: async ({ request, params, getClientAddress }) => {
		// Its answer is never stored: the load above sets no-store for the page, and hooks.server.ts for the JSON answer.
		const data = await request.formData();
		const result = await useResetLink(
			await getDb(),
			params.token,
			{
				password: field(data, 'password'),
				again: field(data, 'again'),
				// An unticked box is not sent: a hidden mark says the choice was on the page.
				withdrawKeys: data.has('shown') ? data.has('withdraw') : true
			},
			new Date(),
			getClientAddress()
		);
		if (!result.ok) {
			const problems: Problems = result.problems;
			return fail(problems.form?.startsWith('Too many') ? 429 : 400, { problems });
		}
		return { done: true as const, email: result.email, codes: result.recoveryCodes };
	}
} satisfies Actions;
