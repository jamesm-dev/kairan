import { error } from '@sveltejs/kit';
import { diffBudget } from '#lib/documents/diff.ts';
import { getDb } from '#lib/server/db/index.ts';
import { documentHistory, olderFrom } from '#lib/server/documents/history.ts';
import { catchUp } from '#lib/server/rounds/index.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { limitsNow } from '#lib/server/limits-now.ts';
import { checkerInUse, loadChecks } from '../checks.ts';
import { pendingActions } from '../pending.ts';
import type { Actions, PageServerLoad } from './$types';

/** A document's activity on a page of its own: what the panel beside it shows, for the same people. */
export const load: PageServerLoad = async ({ params, locals, url }) => {
	// Signed in is checked once, in hooks.server.ts. Anyone who may not read the document gets null from
	// both, and the same 404 as for one that is not there.
	if (!locals.account) error(404, 'There is no document here.');
	const db = await getDb();
	await catchUp(db, locals.account?.id, params.id, new Date());
	const budget = diffBudget();
	const pending = await documentPending(db, locals.account.id, params.id, { budget });
	// One set of limits for the whole load: each team's answer is worked out once.
	const limits = limitsNow();
	const history = await documentHistory(db, locals.account.id, params.id, {
		older: olderFrom(url),
		budget,
		checker: await checkerInUse(db, params.id),
		limits
	});
	if (!pending || !history) error(404, 'There is no document here.');
	const checks = await loadChecks(db, locals.account.id, params.id, limits);
	return { id: params.id, pending, history, checks };
};

export const actions = pendingActions satisfies Actions;
