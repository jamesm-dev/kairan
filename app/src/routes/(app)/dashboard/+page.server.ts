import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { recoveryCodesLeft } from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { listDocumentsFor } from '#lib/server/access/index.ts';
import { waitingFor } from '#lib/server/rounds/pending.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const db = await getDb();
	// One query after another: each process holds one connection.
	const documents = await listDocumentsFor(db, locals.account.id);
	const waiting = await waitingFor(db, locals.account.id, new Date());
	return { documents, waiting, codesLeft: await recoveryCodesLeft(db, locals.account.id) };
};
