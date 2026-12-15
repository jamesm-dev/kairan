import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { firstDocumentId } from '#lib/server/documents/read.ts';
import type { PageServerLoad } from './$types';

/** Until there are accounts (Phase 1) there is one document, so the start page goes to it. */
export const load: PageServerLoad = async () => {
	const id = await firstDocumentId(await getDb());
	if (!id) error(404, 'There is no document yet.');
	redirect(307, resolve('/documents/[id]', { id }));
};
