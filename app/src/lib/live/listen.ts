import { untrack } from 'svelte';
import { page } from '$app/state';

/**
 * Hears that something is new, in the browser. `onNew` runs for each signal, and once again each time
 * the connection is made again after a gap, so whatever was missed while it was away is read from the
 * list. While the page is hidden nothing is read: it waits, and reads once when the page is shown, so a
 * tab left open in the background does not count as having seen anything. Gives back how to stop. The
 * address is a setting, so another channel can take over without the page knowing.
 *
 * Which channel is the layout's say (`live` in its data): the local stream, or on the published site
 * Supabase Realtime (lib/live/supabase.ts), loaded only then and only here, so the pages' first load does
 * not grow. The sign-out probe below belongs to the stream; the published channel asks for a pass instead,
 * and a 401 there ends it.
 */
export type ListenConfig = {
	/** Where the signals come from. */
	url: string;
	/** Waits before trying again: the first, and the longest. */
	retryMs?: number;
	maxRetryMs?: number;
};

/**
 * Set in a browser's storage to listen while the browser is driven by a test. A page that holds a stream
 * open is never "network idle", which the other tests wait for; so a driven browser listens only when asked.
 */
export const LISTEN_WHEN_DRIVEN = 'kairan-live';

export function listenForNew(onNew: () => void, config?: ListenConfig): () => void {
	// Read without being watched: the caller is an effect, and a page's data changing must not open it again.
	const published =
		!config && untrack((): unknown => (page.data as { live?: unknown }).live) === 'supabase';
	if (!published && typeof EventSource === 'undefined') return () => {};
	if (navigator.webdriver && localStorage.getItem(LISTEN_WHEN_DRIVEN) !== 'on') return () => {};
	const { url, retryMs, maxRetryMs } = config ?? { url: '/notices/stream' };
	const first = retryMs ?? 1000;
	const longest = maxRetryMs ?? 30000;
	let source: EventSource | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let probe: AbortController | undefined;
	let wait = first;
	let done = false;
	let connectedBefore = false;
	let owed = false;

	/** Reads the list now, or once the page is shown again. */
	const tell = () => {
		if (document.hidden) owed = true;
		else onNew();
	};
	const shown = () => {
		if (!document.hidden && owed) {
			owed = false;
			onNew();
		}
	};
	document.addEventListener('visibilitychange', shown);

	const open = () => {
		source = new EventSource(url);
		source.addEventListener('open', () => {
			wait = first;
			// The first time the page already has its list; after a gap it reads it again.
			if (connectedBefore) tell();
			connectedBefore = true;
		});
		source.addEventListener('new', tell);
		source.addEventListener('error', () => {
			// Closed (the ten minutes are up, the server went, or the person is signed out).
			source?.close();
			if (done) return;
			void again();
		});
	};
	/** Asks once whether the person is still signed in (a stream cannot say), then opens again, later each time. */
	const again = async () => {
		probe = new AbortController();
		try {
			const response = await fetch(url, { signal: probe.signal });
			void response.body?.cancel();
			probe.abort();
			if (response.status === 401) return;
		} catch {
			// Unreachable: try again below.
		}
		if (done) return;
		timer = setTimeout(open, wait);
		wait = Math.min(wait * 2, longest);
	};
	let stopPublished = () => {};
	if (published) {
		import('./supabase.ts').then(
			(m) => {
				if (!done) stopPublished = m.listenOnSupabase(tell);
			},
			// Without it the page still works: it shows what is new when it is next loaded.
			() => {}
		);
	} else open();
	return () => {
		done = true;
		stopPublished();
		clearTimeout(timer);
		probe?.abort();
		source?.close();
		document.removeEventListener('visibilitychange', shown);
	};
}
