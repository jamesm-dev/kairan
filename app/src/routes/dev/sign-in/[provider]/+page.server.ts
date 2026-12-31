import { error, fail, redirect } from '@sveltejs/kit';
import { isProvider } from '#lib/sign-in.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * Development only (ADR-0045 rule 8, TSK-009456): the stand-in's sign-in page, played in place of Google's or
 * GitHub's. Every request here answers 404 on the published site: this page's own code runs only inside a check
 * that `__KAIRAN_HOSTED__` is false, which the build removes, and so is the stand-in itself. Next to a real
 * database it answers 404 too, as the outbox does.
 */
async function standIn(provider: string) {
	if (!__KAIRAN_HOSTED__ && isProvider(provider)) {
		const { databaseUrl } = await import('#lib/server/db/index.ts');
		const { isPostgresUrl } = await import('#lib/server/db/postgres.ts');
		const database = databaseUrl();
		if (!database || !isPostgresUrl(database))
			return { provider, stand: await import('#lib/server/sign-in/stand-in.ts') };
	}
	error(404, 'Not found');
}

export const load: PageServerLoad = async ({ params, url, setHeaders }) => {
	if (!__KAIRAN_HOSTED__) {
		setHeaders({ 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store' });
		const { provider, stand } = await standIn(params.provider);
		const asked = stand.askedFor(provider, url.origin, url.searchParams);
		return { provider, asked: asked !== null };
	}
	error(404, 'Not found');
};

export const actions: Actions = {
	/** "Sign in": hands the code to the site's own callback, as the real provider would. */
	allow: async ({ params, url, request }) => {
		if (!__KAIRAN_HOSTED__) {
			const { provider, stand } = await standIn(params.provider);
			const asked = stand.askedFor(provider, url.origin, url.searchParams);
			if (!asked) error(400, 'Not a sign-in the stand-in can play.');
			const data = await request.formData();
			const email = data.get('email');
			const made = stand.makeCode({
				provider,
				email: typeof email === 'string' ? email : '',
				verified: data.has('verified'),
				challenge: asked.challenge,
				redirectUri: asked.redirectUri
			});
			if (!made.ok) return fail(400, { problem: made.problem });
			const back = new URL(asked.redirectUri);
			back.searchParams.set('code', made.code);
			back.searchParams.set('state', asked.state);
			redirect(303, back.toString());
		}
		error(404, 'Not found');
	},
	/** "Cancel": the person says no, as on the provider's own page. */
	deny: async ({ params, url }) => {
		if (!__KAIRAN_HOSTED__) {
			const { provider, stand } = await standIn(params.provider);
			const asked = stand.askedFor(provider, url.origin, url.searchParams);
			if (!asked) error(400, 'Not a sign-in the stand-in can play.');
			const back = new URL(asked.redirectUri);
			back.searchParams.set('error', 'access_denied');
			back.searchParams.set('state', asked.state);
			redirect(303, back.toString());
		}
		error(404, 'Not found');
	}
};
