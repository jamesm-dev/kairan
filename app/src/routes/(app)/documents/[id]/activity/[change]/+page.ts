import { loadParts } from '../../parts.ts';
import type { PageLoad } from './$types';

/** The parts of the lists that only some documents need are loaded only when this one does. */
export const load: PageLoad = async ({ data }) => ({
	...data,
	parts: await loadParts(data.pending, data.checks)
});
