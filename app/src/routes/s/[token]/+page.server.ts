import { error } from '@sveltejs/kit';
import { tooManyTries } from '#lib/server/accounts/slowdown.ts';
import { getDb } from '#lib/server/db/index.ts';
import { findByToken, slowLinkLook } from '#lib/server/links/index.ts';
import type { PageServerLoad } from './$types';

/**
 * A solo document's public link (ADR-0044 rule 8, TSK-C027E4): the title and the official text, for anyone, and
 * nothing else. Never stored, never indexed, never passed on in a referrer. A wrong, stopped or unknown link, an
 * archived document and a deleted owner all get the same plain 404 as a page that does not exist.
 */
export const load: PageServerLoad = async ({ params, setHeaders, getClientAddress }) => {
	setHeaders({
		'x-robots-tag': 'noindex, nofollow',
		'referrer-policy': 'no-referrer',
		'cache-control': 'no-store'
	});
	const db = await getDb();
	const wait = await slowLinkLook(db, getClientAddress(), new Date());
	if (wait > 0) error(429, tooManyTries(wait));
	const shown = await findByToken(db, params.token);
	if (!shown) error(404, 'There is no document here.');
	return { document: shown };
};
