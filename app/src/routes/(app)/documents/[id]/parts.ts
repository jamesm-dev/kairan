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

/** How long a failed load waits before it is tried again, as `hooks.client.ts` waits for a page being left. */
const WAIT = 10_000;

/**
 * Loads the code of a part a page shows. Safari stops a page's scripts when a visit to another page starts,
 * and SvelteKit would answer the failed script by loading this page again, which calls off the visit. So a
 * failure waits first: the page is gone before the wait ends. If it is still here, it tries once more, and
 * a second failure is the page's error, as before.
 */
export async function lazy<T>(
	load: () => Promise<{ default: T }>,
	wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<T> {
	try {
		return (await load()).default;
	} catch {
		await wait(WAIT);
		return (await load()).default;
	}
}

/**
 * The parts for this document's lists. `lists: false` is the page of one change, which shows its check but
 * neither the clashes nor the offers.
 */
export async function loadParts(
	pending: DocumentPending,
	checks: ChecksShown,
	{ lists = true }: { lists?: boolean } = {}
): Promise<Parts> {
	const none = Promise.resolve(null);
	// Fetched side by side: one after another would add a round trip each on a slow phone.
	const [conflicts, foundClash, checkNote, offers] = await Promise.all([
		lists && pending.clashes.length > 0 ? lazy(() => import('./Conflicts.svelte')) : none,
		lists && pending.clashes.some((c) => c.found)
			? lazy(() => import('./FoundClash.svelte'))
			: none,
		checks.changes.length > 0 ? lazy(() => import('./CheckNote.svelte')) : none,
		lists && (checks.lines.length > 0 || checks.pass) ? lazy(() => import('./Offers.svelte')) : none
	]);
	return { Conflicts: conflicts, FoundClash: foundClash, CheckNote: checkNote, Offers: offers };
}
