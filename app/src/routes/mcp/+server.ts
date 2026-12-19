import { getDb } from '#lib/server/db/index.ts';
import { handleMcp } from '#lib/server/mcp/handler.ts';
import type { RequestHandler } from './$types';

/**
 * The address an AI assistant connects to (ADR-0033). Everything is in `handleMcp`: it reads the key from
 * the Authorization header, never a cookie, and checks the Origin itself.
 *
 * GET is the held-open stream behind a subscription to kairan://notices (TSK-3EE1CA). It is open on a
 * computer and in the preview; on the published site it is not: a Netlify function ends within seconds and
 * keeps nothing between requests (ADR-0001), so there GET answers 405 and an assistant asks get_updates.
 */
const run: RequestHandler = async ({ request, getClientAddress }) =>
	handleMcp(request, {
		db: await getDb(),
		now: new Date(),
		client: getClientAddress(),
		live: !__KAIRAN_HOSTED__
	});

export const POST = run;
export const GET = run;
