import { error } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { catchUp } from '#lib/server/rounds/index.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { limitsNow } from '#lib/server/limits-now.ts';
import { loadChecks } from '../../checks.ts';
import { pendingActions } from '../../pending.ts';
import type { Actions, PageServerLoad } from './$types';

/** One waiting change with every step of it in full: the list beside a document shows only the start of a long one. */
export const load: PageServerLoad = async ({ params, locals }) => {
	if (!locals.account) error(404, 'There is no document here.');
	const db = await getDb();
	await catchUp(db, locals.account?.id, params.id, new Date());
	const pending = await documentPending(db, locals.account.id, params.id, { only: params.change });
	// Null for anyone who may not read the document, and the same 404 as for one that is not there.
	if (!pending) error(404, 'There is no document here.');
	const checks = await loadChecks(db, locals.account.id, params.id, limitsNow());
	return { id: params.id, pending, checks };
};

export const actions = pendingActions satisfies Actions;
