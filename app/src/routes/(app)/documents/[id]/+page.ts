import { loadParts } from './parts.ts';
import type { PageLoad } from './$types';

/**
 * What only some pages show is loaded only by those pages: the owner's editor (it brings the Markdown
 * renderer), the record of one block (`?line`), and Archive (nothing to see without doc:delete or an
 * archived document). The server still renders them; the browser fetches their code only when the page
 * has them.
 */
export const load: PageLoad = async ({ data }) => ({
	...data,
	OwnerEdit: data.editor ? (await import('./OwnerEdit.svelte')).default : null,
	LineRecord: data.line ? (await import('./LineRecord.svelte')).default : null,
	parts: await loadParts(data.pending, data.checks),
	Unresolved: data.pending.clashes.some(
		(c) => c.found && (c.found.outcome === 'waiting' || c.found.outcome === 'stuck')
	)
		? (await import('./Unresolved.svelte')).default
		: null,
	Archive:
		data.page.document.archivedAt || data.page.permissions.includes('doc:delete')
			? (await import('./Archive.svelte')).default
			: null
});
