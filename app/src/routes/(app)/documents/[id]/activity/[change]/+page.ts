import { loadParts } from '../../parts.ts';
import type { PageLoad } from './$types';

/** One change shows its check, and neither the clashes nor the offers: only that part is loaded. */
export const load: PageLoad = async ({ data }) => ({
	...data,
	parts: await loadParts(data.pending, data.checks, { lists: false })
});
