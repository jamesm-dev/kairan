/**
 * The helper's one road to Kairan: `get_updates` and the stream, both over /mcp with the person's key. It is
 * an interface so the channel's logic is tested with a fake one, and `kairanLink` is the real thing, plain
 * `fetch`. The key goes only into the Authorization header: never into a URL, a message or a log line.
 */
import type { Notice } from './quote.ts';

export type Batch = { marker: number; notices: Notice[]; more: boolean };

/** Why a call failed, without anything from the key or from what was said. */
export class LinkError extends Error {
	status: number | null;
	/** Seconds Kairan asked to wait, from Retry-After on a 429. */
	retryAfter: number | null;
	constructor(message: string, status: number | null = null, retryAfter: number | null = null) {
		super(message);
		this.retryAfter = retryAfter;
		this.name = 'LinkError';
		this.status = status;
	}
}

export interface Link {
	/** `get_updates`: `after` acknowledges everything up to it and asks for what follows. */
	updates(after: number | undefined, signal?: AbortSignal): Promise<Batch>;
	/**
	 * Holds the stream open. `onOpen` runs once it is open, `onSignal` for each "something is new". Resolves when
	 * the stream ends (Kairan ends one after five minutes); throws a `LinkError` when it cannot be opened.
	 */
	watch(handlers: { onOpen: () => void; onSignal: () => void }, signal: AbortSignal): Promise<void>;
}

const words = (status: number) =>
	status === 401
		? 'Kairan did not accept the key: it may have been switched off.'
		: status === 405
			? 'This Kairan cannot hold a stream open (the published site): calling get_updates only.'
			: `Kairan answered ${status}.`;

/** An answer that is not 200: its words, its status, and how long to wait when it said. */
function refusedBy(response: Response): LinkError {
	const seconds = Number(response.headers.get('retry-after'));
	return new LinkError(
		words(response.status),
		response.status,
		response.status === 429 && Number.isFinite(seconds) && seconds > 0 ? seconds : null
	);
}

/** Where a key may be sent unprotected: only to this very computer. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The real link to a Kairan at `base`. */
export function kairanLink(base: string, key: string, fetcher: typeof fetch = fetch): Link {
	let where: URL;
	try {
		where = new URL('/mcp', base);
	} catch {
		throw new LinkError('KAIRAN_URL is not an address.');
	}
	// The key travels in a header on every request: over plain http anyone on the way could read it.
	if (where.protocol !== 'https:' && !(where.protocol === 'http:' && LOOPBACK.has(where.hostname)))
		throw new LinkError(
			'KAIRAN_URL must start with https://, or be http://localhost: a key sent over plain http to another computer could be read on the way.'
		);
	const url = where.href;
	const auth = { authorization: `Bearer ${key}` };
	let id = 0;

	async function tool(args: Record<string, unknown>, signal?: AbortSignal) {
		let response: Response;
		try {
			response = await fetcher(url, {
				method: 'POST',
				// Never follow a redirect: the key is for this address only.
				redirect: 'error',
				headers: {
					...auth,
					'content-type': 'application/json',
					accept: 'application/json, text/event-stream'
				},
				body: JSON.stringify({
					jsonrpc: '2.0',
					id: ++id,
					method: 'tools/call',
					params: { name: 'get_updates', arguments: args }
				}),
				signal
			});
		} catch {
			throw new LinkError('Could not reach Kairan.');
		}
		if (!response.ok) throw refusedBy(response);
		let body: { result?: { content?: { text?: string }[]; isError?: boolean } };
		try {
			body = (await response.json()) as typeof body;
		} catch {
			throw new LinkError('Kairan answered with something unreadable.');
		}
		const first = body.result?.content?.[0]?.text;
		if (!first || body.result?.isError) throw new LinkError('Kairan refused the request.');
		return first;
	}

	return {
		async updates(after, signal) {
			const raw = await tool(after === undefined ? {} : { after }, signal);
			let parsed: Batch & { ok?: boolean };
			try {
				parsed = JSON.parse(raw) as Batch & { ok?: boolean };
			} catch {
				throw new LinkError('Kairan answered with something unreadable.');
			}
			if (!parsed.ok || !Array.isArray(parsed.notices))
				throw new LinkError('Kairan refused the request.');
			return { marker: parsed.marker, notices: parsed.notices, more: parsed.more === true };
		},

		async watch({ onOpen, onSignal }, signal) {
			let response: Response;
			try {
				response = await fetcher(url, {
					method: 'GET',
					redirect: 'error',
					headers: { ...auth, accept: 'text/event-stream' },
					signal
				});
			} catch {
				if (signal.aborted) return;
				throw new LinkError('Could not reach Kairan.');
			}
			if (!response.ok || !response.body) throw refusedBy(response);
			onOpen();
			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let pending = '';
			try {
				for (;;) {
					const { done, value } = await reader.read();
					if (done) return;
					pending += decoder.decode(value, { stream: true });
					// One event ends at a blank line. Only the "something is new" notification counts.
					let end: number;
					while ((end = pending.search(/\r?\n\r?\n/)) !== -1) {
						const block = pending.slice(0, end);
						pending = pending.slice(end).replace(/^\r?\n\r?\n/, '');
						if (block.includes('notifications/resources/updated')) onSignal();
					}
				}
			} catch {
				if (signal.aborted) return;
				throw new LinkError('The stream to Kairan broke.');
			} finally {
				reader.cancel().catch(() => undefined);
			}
		}
	};
}
