import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { firstDocumentId } from '#lib/server/documents/read.ts';
import type { PageServerLoad } from './$types';

/**
 * The landing page's "See an example SOP". Until there are accounts (Phase 1) there is one document,
 * the seeded example, so this goes to it.
 */
export const load: PageServerLoad = async () => {
	const id = await firstDocumentId(await getDb());
	if (!id) error(404, 'There is no document yet.');
	redirect(307, resolve('/(app)/documents/[id]', { id }));
};
