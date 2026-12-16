import { error } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { documentHistory, olderFrom } from '#lib/server/documents/history.ts';
import type { PageServerLoad } from './$types';

/** A document's activity on a page of its own: what the panel beside it shows, for the same people. */
export const load: PageServerLoad = async ({ params, locals, url }) => {
	// Signed in is checked once, in hooks.server.ts. Anyone who may not read the document gets null from
	// `documentHistory`, and the same 404 as for one that is not there.
	const history = locals.account
		? await documentHistory(await getDb(), locals.account.id, params.id, { older: olderFrom(url) })
		: null;
	if (!history) error(404, 'There is no document here.');
	return { id: params.id, history };
};
