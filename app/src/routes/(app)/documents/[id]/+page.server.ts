import { error } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { readDocument } from '#lib/server/documents/read.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	const document = await readDocument(await getDb(), params.id);
	if (!document) error(404, 'There is no document here.');
	return { document };
};
