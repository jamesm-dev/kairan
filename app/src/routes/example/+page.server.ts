import { error } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { readExample } from '#lib/server/access/index.ts';
import type { PageServerLoad } from './$types';

/** The landing page's "See an example SOP": the public example, shown in place, for anyone. */
export const load: PageServerLoad = async () => {
	const document = await readExample(await getDb());
	if (!document) error(404, 'There is no document here.');
	return { document };
};
