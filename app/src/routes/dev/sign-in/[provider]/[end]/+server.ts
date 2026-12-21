import { error } from '@sveltejs/kit';
import { isProvider } from '#lib/sign-in.ts';
import type { RequestHandler } from './$types';

/**
 * Development only (ADR-0045 rule 8, TSK-009456): the stand-in's token and user endpoints, which the site's own
 * server calls as it would call Google's or GitHub's. 404 on the published site, where the stand-in's code is
 * removed by the build, and next to a real database.
 */
async function answer(provider: string, end: string, request: Request) {
	if (!__KAIRAN_HOSTED__ && isProvider(provider)) {
		const { databaseUrl } = await import('#lib/server/db/index.ts');
		const { isPostgresUrl } = await import('#lib/server/db/postgres.ts');
		const database = databaseUrl();
		if (!database || !isPostgresUrl(database)) {
			const stand = await import('#lib/server/sign-in/stand-in.ts');
			if (end === 'token' && request.method === 'POST')
				return stand.tokenReply(provider, new URLSearchParams(await request.text()));
			if (['userinfo', 'user', 'emails'].includes(end) && request.method === 'GET')
				return stand.userReply(provider, end, request.headers.get('authorization'));
		}
	}
	error(404, 'Not found');
}

export const GET: RequestHandler = ({ params, request }) =>
	answer(params.provider, params.end, request);
export const POST: RequestHandler = ({ params, request }) =>
	answer(params.provider, params.end, request);
