/**
 * Hears that something is new, in the browser. `onNew` runs for each signal, and once again each time
 * the connection is made again after a gap, so whatever was missed while it was away is read from the
 * list. While the page is hidden nothing is read: it waits, and reads once when the page is shown, so a
 * tab left open in the background does not count as having seen anything. Gives back how to stop. The
 * address is a setting, so another channel can take over without the page knowing.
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

export function listenForNew(
	onNew: () => void,
	config: ListenConfig = { url: '/notices/stream' }
): () => void {
	if (typeof EventSource === 'undefined') return () => {};
	if (navigator.webdriver && localStorage.getItem(LISTEN_WHEN_DRIVEN) !== 'on') return () => {};
	const first = config.retryMs ?? 1000;
	const longest = config.maxRetryMs ?? 30000;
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
		source = new EventSource(config.url);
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
			const response = await fetch(config.url, { signal: probe.signal });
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
	open();
	return () => {
		done = true;
		clearTimeout(timer);
		probe?.abort();
		source?.close();
		document.removeEventListener('visibilitychange', shown);
	};
}
