/**
 * The helper's loop (TSK-BAE3A1): hold the stream, and for each new notice send one event. It knows nothing of
 * Claude Code or of the network: it is given a `Link` to Kairan and a function that sends an event, so a fake
 * of each tests it all.
 *
 * Nothing is lost and nothing is said twice in one run:
 * - the stream is opened first and the list read after it is open, so a notice written between the two is on
 *   the list;
 * - a notice is acknowledged (`after`) only once its event has been sent, so a crash between reading and
 *   sending leaves it for the next start;
 * - every id is remembered, so a notice that comes back (the list is read again after each signal, and after
 *   every reconnect) is not sent twice;
 * - a signal is only "something is new": the list is the truth, so a lost signal costs nothing.
 * A notice the person has already read on the website is acknowledged and not announced: they have seen it,
 * unless it needs them and still waits (an open page reads what it shows).
 */
import { LinkError, type Link } from './link.ts';
import { contentOf, metaOf } from './quote.ts';

export type Event = { content: string; meta: Record<string, string> };

export type Options = {
	link: Link;
	/** Sends one event to Claude Code. Throwing leaves the notice unacknowledged. */
	emit: (event: Event) => Promise<void>;
	signal: AbortSignal;
	/** Waits; resolves early when the signal aborts. */
	sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
	/** What is worth saying about the helper itself: never a key, never a notice's words. */
	say?: (line: string) => void;
	/** Waits this long (ms) after a failure, doubling up to `maxWait`. */
	firstWait?: number;
	maxWait?: number;
};

/** A breath between one stream ending and the next opening, so a stream that ends at once is no busy loop. */
const SHORT_PAUSE = 250;
/** The longest a server may ask the helper to wait. */
const MOST_PAUSE = 15 * 60 * 1000;

export const sleepFor = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve) => {
		if (signal.aborted) return resolve();
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener('abort', done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal.addEventListener('abort', done);
	});

/** Runs until the signal aborts, or until Kairan stops accepting the key. */
export async function runChannel(options: Options): Promise<void> {
	const { link, emit, signal } = options;
	const sleep = options.sleep ?? sleepFor;
	const say = options.say ?? (() => {});
	const firstWait = options.firstWait ?? 1000;
	const maxWait = options.maxWait ?? 30_000;
	const said = new Set<number>();
	let cursor = 0;
	let wait = firstWait;
	let draining: Promise<void> | null = null;
	let again = false;

	/** Reads what is after the cursor, sends it, and acknowledges it, until nothing is left. */
	async function drainOnce(): Promise<void> {
		for (;;) {
			const batch = await link.updates(cursor > 0 ? cursor : undefined, signal);
			// The marker is Kairan's memory of what was acknowledged: never start behind it.
			cursor = Math.max(cursor, batch.marker);
			const fresh = batch.notices.filter((n) => n.id > cursor);
			if (fresh.length === 0) return;
			for (const n of fresh.sort((a, b) => a.id - b.id)) {
				if (signal.aborted) return;
				// Read on the website is seen, unless it still waits for the person: an open Dashboard marks what it shows
				// as read, and must not win the race against this helper for something that needs an answer.
				if (!said.has(n.id) && (n.unread || (n.needsYou && n.stillWaits))) {
					await emit({ content: contentOf(n), meta: metaOf(n) });
				}
				said.add(n.id);
				cursor = Math.max(cursor, n.id);
			}
		}
	}

	/** One drain at a time; a signal that comes during one asks for another straight after. */
	function drain(): Promise<void> {
		again = true;
		if (draining) return draining;
		draining = (async () => {
			try {
				while (again && !signal.aborted) {
					again = false;
					await drainOnce();
				}
			} finally {
				draining = null;
			}
		})();
		return draining;
	}

	while (!signal.aborted) {
		let opened = false;
		let pause = wait;
		try {
			await link.watch(
				{
					onOpen: () => {
						opened = true;
						wait = firstWait;
						// After the stream is open: what was written before it is on the list.
						drain().catch((error) => say(`Could not read the list: ${describe(error)}`));
					},
					onSignal: () => {
						drain().catch((error) => say(`Could not read the list: ${describe(error)}`));
					}
				},
				signal
			);
			if (signal.aborted) return;
			// The stream ended (Kairan ends one after five minutes): open another at once.
			if (opened) {
				await (draining as Promise<void> | null)?.catch(() => undefined);
				await sleep(SHORT_PAUSE, signal);
				continue;
			}
		} catch (error) {
			if (signal.aborted) return;
			if (error instanceof LinkError && (error.status === 401 || error.status === 403)) {
				say(`${describe(error)} The helper stops listening; its get_updates tool still answers.`);
				return;
			}
			if (error instanceof LinkError && error.status === 405) {
				// A Kairan that cannot hold a stream: fall back to reading the list now and then.
				say(describe(error));
				await pollInstead();
				return;
			}
			// A 429 says how long to wait: never sooner than that (and never longer than a quarter of an hour).
			const asked = error instanceof LinkError && error.retryAfter ? error.retryAfter * 1000 : 0;
			pause = Math.min(Math.max(wait, asked), MOST_PAUSE);
			say(`${describe(error)} Trying again in ${Math.round(pause / 1000)} s.`);
		}
		await sleep(pause, signal);
		wait = Math.min(wait * 2, maxWait);
		// A notice that came while the stream was down is read before the next stream is up.
		await drain().catch(() => undefined);
	}

	/** Without a stream: read the list every so often, and say what is new. */
	async function pollInstead() {
		while (!signal.aborted) {
			await drain().catch((error) => say(`Could not read the list: ${describe(error)}`));
			await sleep(maxWait, signal);
		}
	}
}

/** What went wrong in words that hold nothing secret: only our own errors' messages. */
function describe(error: unknown): string {
	return error instanceof LinkError ? error.message : 'Something went wrong.';
}
