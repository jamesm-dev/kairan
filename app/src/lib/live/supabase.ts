/**
 * The published live channel, in the browser (ADR-0024, TSK-E4C688): Supabase Realtime, over one secure
 * websocket, on one private topic that only this person's short-lived pass opens. A signal says only that
 * something is new; the page then reads its list, so a signal that is lost loses nothing.
 *
 * Code only, until the spike (TSK-B9F038) has run it against the real service. What the sources read do not
 * say is marked UNKNOWN below, and the spike has to show each one. This file has no `$app` imports on
 * purpose: the address rules live in address.ts, which has no imports at all, and this file is loaded lazily, so the pages' first
 * load does not grow.
 */

import { liveAddress } from './address.ts';

/** What a browser's websocket gives and takes: the parts used here, so a test can stand in for it. */
export type SocketLike = {
	send(data: string): void;
	close(): void;
	onopen: ((event: unknown) => void) | null;
	onmessage: ((event: { data: unknown }) => void) | null;
	onclose: ((event: unknown) => void) | null;
	onerror: ((event: unknown) => void) | null;
};

/** A pass is never taken to last longer than this: a value beyond it is not what the server sends. */
const MOST_LASTS_MS = 15 * 60 * 1000;

/** What /notices/pass answers. */
/** `lastsMs` is how long the pass lasts from the moment it was made: renewal is timed from its arrival with it, never from a clock. */
export type Pass = { url: string; topic: string; pass: string; expiresAt: string; lastsMs: number };

export type SupabaseOptions = {
	/** Where a pass is asked for. */
	passUrl?: string;
	socket?: (address: string) => SocketLike;
	fetcher?: typeof fetch;
	retryMs?: number;
	maxRetryMs?: number;
	/** Phoenix wants a beat at least every 25 seconds. */
	heartbeatMs?: number;
	/** A fresh pass is asked for this long before the old one ends. */
	refreshBeforeMs?: number;
};

/** Reads the answer of /notices/pass; null if it is not what was promised. */
function readPass(value: unknown): Pass | null {
	if (!value || typeof value !== 'object') return null;
	const v = value as Record<string, unknown>;
	if (
		typeof v.url !== 'string' ||
		typeof v.topic !== 'string' ||
		typeof v.pass !== 'string' ||
		typeof v.expiresAt !== 'string' ||
		typeof v.lastsMs !== 'number' ||
		!(v.lastsMs > 0) ||
		v.lastsMs > MOST_LASTS_MS
	)
		return null;
	// Only the one address the policy allows; anything else is not connected to.
	if (
		!liveAddress(v.url) ||
		!v.topic.startsWith('kairan:') ||
		Number.isNaN(Date.parse(v.expiresAt))
	)
		return null;
	return {
		url: v.url,
		topic: v.topic,
		pass: v.pass,
		expiresAt: v.expiresAt,
		lastsMs: v.lastsMs
	};
}

/**
 * Hears this person's signals. `onNew` runs for each one, and once after each time the connection came back
 * after a gap. Asks for a pass over a POST to Kairan (the session or key says who), joins that one topic,
 * and asks again before the pass ends. A refusal (signed out, or no live service) ends it for good; any other
 * failure waits and tries again, longer each time. Gives back how to stop.
 *
 * Phoenix message form (vsn 2.0.0): the array `[join_ref, ref, topic, event, payload]` is the one shape the
 * Supabase docs show (for `access_token`). UNKNOWN from the sources read, to be shown by the spike: the
 * exact shape of the broadcast a client receives (any `broadcast` event on our topic is taken as a signal);
 * the heartbeat's topic and event (Phoenix's usual `phoenix` / `heartbeat` are used); and whether the pass
 * is accepted as the `apikey` in the address as well as the `access_token` in the join (it is sent as both).
 */
export function listenOnSupabase(onNew: () => void, options: SupabaseOptions = {}): () => void {
	const passUrl = options.passUrl ?? '/notices/pass';
	const open =
		options.socket ?? ((address: string) => new WebSocket(address) as unknown as SocketLike);
	const ask = options.fetcher ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
	const first = options.retryMs ?? 1000;
	const longest = options.maxRetryMs ?? 30000;
	const beat = options.heartbeatMs ?? 25000;
	const early = options.refreshBeforeMs ?? 60000;

	let done = false;
	/** The connection the page is using now. Every other one this client opened is closed or closing. */
	let socket: SocketLike | undefined;
	/** Everything ever opened and not yet closed, each with the way to stop its heartbeat. */
	const all = new Map<SocketLike, () => void>();
	let retry: ReturnType<typeof setTimeout> | undefined;
	let renew: ReturnType<typeof setTimeout> | undefined;
	/** A connect is waiting for its pass: only one at a time. */
	let connecting = false;
	let wait = first;
	let refs = 0;
	let joined = false;
	let connectedBefore = false;
	let joinRef = '';
	let topic = '';

	const next = () => String(++refs);

	/** A pass, or why not: 'gone' ends everything (signed out, or not offered), 'later' tries again. */
	const getPass = async (): Promise<Pass | 'gone' | 'later'> => {
		try {
			const response = await ask(passUrl, {
				method: 'POST',
				credentials: 'same-origin',
				cache: 'no-store'
			});
			if (response.status === 401 || response.status === 404) return 'gone';
			if (!response.ok) return 'later';
			return readPass(await response.json()) ?? 'later';
		} catch {
			return 'later';
		}
	};

	/** Closes one connection for good, and its heartbeat with it. */
	const drop = (here: SocketLike) => {
		all.get(here)?.();
		all.delete(here);
		try {
			here.close();
		} catch {
			// Already closed.
		}
	};

	/** The connection is lost or unusable: close it, and connect again after a wait (never two at once). */
	const again = () => {
		clearTimeout(renew);
		renew = undefined;
		joined = false;
		const old = socket;
		socket = undefined;
		if (old) drop(old);
		if (done || connecting || retry !== undefined) return;
		retry = setTimeout(() => {
			retry = undefined;
			void connect();
		}, wait);
		wait = Math.min(wait * 2, longest);
	};

	/** Swaps the pass inside the open connection, so the channel is not dropped when the old one ends. */
	const refresh = async () => {
		const here = socket;
		const got = await getPass();
		// A reconnect may have replaced the connection while the pass was out: then this answer is stale.
		if (done || !here || socket !== here) return;
		if (got === 'gone') return stop();
		if (got === 'later') return again();
		here.send(
			JSON.stringify([
				joinRef,
				next(),
				'realtime:' + topic,
				'access_token',
				{ access_token: got.pass }
			])
		);
		schedule(got);
	};

	const schedule = (got: Pass) => {
		clearTimeout(renew);
		// From the pass's own lifetime, counted from now (its arrival): the browser's clock and the server's
		// may disagree by minutes, and neither is read. At least 30 seconds, so a short pass cannot make a busy loop.
		renew = setTimeout(() => void refresh(), Math.max(30000, got.lastsMs - early));
	};

	const connect = async () => {
		if (done || connecting) return;
		connecting = true;
		let got: Pass | 'gone' | 'later';
		try {
			got = await getPass();
		} finally {
			connecting = false;
		}
		if (done) return;
		if (got === 'gone') return stop();
		if (got === 'later') return again();
		topic = got.topic;
		joined = false;
		const here = open(
			`${got.url}/realtime/v1/websocket?apikey=${encodeURIComponent(got.pass)}&vsn=2.0.0`
		);
		socket = here;
		let heart: ReturnType<typeof setInterval> | undefined;
		all.set(here, () => clearInterval(heart));
		here.onopen = () => {
			if (done || socket !== here) return;
			joinRef = next();
			here.send(
				JSON.stringify([
					joinRef,
					joinRef,
					'realtime:' + topic,
					'phx_join',
					{
						config: {
							broadcast: { ack: false, self: false },
							presence: { enabled: false },
							private: true
						},
						access_token: got.pass
					}
				])
			);
			heart = setInterval(
				() => here.send(JSON.stringify([null, next(), 'phoenix', 'heartbeat', {}])),
				beat
			);
			schedule(got);
		};
		here.onmessage = (event) => {
			if (socket !== here || typeof event.data !== 'string') return;
			let message: unknown;
			try {
				message = JSON.parse(event.data);
			} catch {
				return;
			}
			if (!Array.isArray(message) || message.length < 5) return;
			const [, ref, on, name, payload] = message as [unknown, unknown, unknown, unknown, unknown];
			if (on !== 'realtime:' + topic) return;
			if (name === 'phx_reply' && ref === joinRef) {
				const status = (payload as { status?: unknown } | null)?.status;
				if (status === 'ok') {
					joined = true;
					wait = first;
					// The first join: the page already has its list. After a gap it reads the list again.
					if (connectedBefore) onNew();
					connectedBefore = true;
				} else {
					// Refused: ask for a new pass and try again, later each time.
					again();
				}
			} else if (name === 'broadcast' && joined) onNew();
			else if (name === 'phx_close' || name === 'phx_error') again();
		};
		here.onclose = () => {
			// Whichever way it closed, its heartbeat ends with it.
			all.get(here)?.();
			all.delete(here);
			if (socket === here) again();
		};
		here.onerror = () => {
			// Closing ends in `onclose`, which tries again.
			try {
				here.close();
			} catch {
				// Already closed.
			}
		};
	};

	const stop = () => {
		done = true;
		clearTimeout(retry);
		clearTimeout(renew);
		retry = renew = undefined;
		socket = undefined;
		// Every connection ever opened that is still open, not only the current one.
		for (const here of [...all.keys()]) drop(here);
	};

	void connect();
	return stop;
}
