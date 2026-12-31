import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/**
 * Development only: on the published site this answers 404 and none of the file or database access
 * below is in the bundle. Both stores are read on every load, and `invalidateAll()` after a write
 * runs this again, so nothing is ever applied optimistically.
 */
export const load: PageServerLoad = async ({ setHeaders }) => {
	if (!__KAIRAN_HOSTED__) {
		// The page never belongs in a search index, and a snapshot is never worth caching.
		setHeaders({ 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store' });
		const { readManagement, ManagementError } = await import('#lib/server/management/index.ts');
		try {
			const { plan, board, today } = readManagement();
			return { plan, board, today, failed: null };
		} catch (failure) {
			if (failure instanceof ManagementError) {
				return { plan: null, board: null, today: '', failed: failure.message };
			}
			throw failure;
		}
	}
	error(404, 'Not found');
};
