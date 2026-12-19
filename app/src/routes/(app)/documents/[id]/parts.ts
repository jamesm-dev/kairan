import type { ChecksShown } from '#lib/server/findings/shown.ts';
import type { DocumentPending } from '#lib/server/rounds/pending.ts';
import type CheckNote from './CheckNote.svelte';
import type Conflicts from './Conflicts.svelte';
import type FoundClash from './FoundClash.svelte';
import type Offers from './Offers.svelte';

/**
 * The parts of the activity lists that only some documents need. Each is loaded only when the data has
 * something for it, so the browser fetches its code only then; the server renders them all the same.
 */
export type Parts = {
	Conflicts: typeof Conflicts | null;
	FoundClash: typeof FoundClash | null;
	CheckNote: typeof CheckNote | null;
	Offers: typeof Offers | null;
};

export async function loadParts(pending: DocumentPending, checks: ChecksShown): Promise<Parts> {
	return {
		Conflicts: pending.clashes.length > 0 ? (await import('./Conflicts.svelte')).default : null,
		FoundClash: pending.clashes.some((c) => c.found)
			? (await import('./FoundClash.svelte')).default
			: null,
		CheckNote: checks.changes.length > 0 ? (await import('./CheckNote.svelte')).default : null,
		Offers:
			checks.lines.length > 0 || checks.pass ? (await import('./Offers.svelte')).default : null
	};
}
