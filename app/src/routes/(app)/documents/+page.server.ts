import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { listDocuments } from '#lib/server/documents/read.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	return { documents: await listDocuments(await getDb()) };
};
