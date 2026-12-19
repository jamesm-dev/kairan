import { lazy, loadParts } from './parts.ts';
import type { PageLoad } from './$types';

/**
 * What only some pages show is loaded only by those pages: the owner's editor (it brings the Markdown
 * renderer), the record of one block (`?line`), and Archive (nothing to see without doc:delete or an
 * archived document). The server still renders them; the browser fetches their code only when the page
 * has them, and a failure to fetch it waits out a visit to another page (`lazy`).
 */
export const load: PageLoad = async ({ data }) => ({
	...data,
	OwnerEdit: data.editor ? await lazy(() => import('./OwnerEdit.svelte')) : null,
	LineRecord: data.line ? await lazy(() => import('./LineRecord.svelte')) : null,
	parts: await loadParts(data.pending, data.checks),
	Unresolved: data.pending.clashes.some(
		(c) => c.found && (c.found.outcome === 'waiting' || c.found.outcome === 'stuck')
	)
		? await lazy(() => import('./Unresolved.svelte'))
		: null,
	Archive:
		data.page.document.archivedAt || data.page.permissions.includes('doc:delete')
			? await lazy(() => import('./Archive.svelte'))
			: null
});
