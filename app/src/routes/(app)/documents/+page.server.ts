import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { listDocumentsFor } from '#lib/server/access/index.ts';
import { createPlaces } from '#lib/server/editor/index.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const db = await getDb();
	return {
		documents: await listDocumentsFor(db, locals.account.id),
		places: await createPlaces(db, locals.account.id)
	};
};
