import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { recoveryCodesLeft } from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { listDocuments } from '#lib/server/documents/read.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const db = await getDb();
	// One query after another: each process holds one connection.
	const documents = await listDocuments(db);
	return { documents, codesLeft: await recoveryCodesLeft(db, locals.account.id) };
};
