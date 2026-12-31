import { LIVE_SIGNING_KEY, LIVE_WSS_URL } from '$app/env/private';
import { getDb } from '#lib/server/db/index.ts';
import { handlePass } from '#lib/server/live/pass.ts';
import { liveSettings } from '#lib/server/live/supabase.ts';
import type { RequestHandler } from './$types';

const settings = liveSettings({ LIVE_SIGNING_KEY, LIVE_WSS_URL }, __KAIRAN_HOSTED__);

/**
 * The pass that lets a page or an assistant listen to its own person's live channel (ADR-0024). The person is
 * the session, or the key in `Authorization`, and never anything in the request. 404 unless the published
 * site has both live settings. Everything is in `handlePass`.
 */
export const POST: RequestHandler = ({ request, locals, getClientAddress }) =>
	handlePass(request, {
		settings,
		db: getDb,
		now: new Date(),
		client: getClientAddress(),
		sessionAccountId: locals.account?.id ?? null
	});
