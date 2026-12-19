/**
 * The one endpoint an AI assistant talks to (ADR-0009, ADR-0033): a request in, a response out, nothing kept
 * between requests. Sign-in is the key in `Authorization: Bearer …` and nothing else: cookies are never
 * read, so a browser's session can never act here, and a request from a web page of another site is
 * refused by its Origin. The key's row is looked up on every request (agents/tokens.ts), the whole request
 * runs as the person (`actingThrough`), and it never logs a key, an argument or a document's words.
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { actingThrough } from '#lib/server/agents/acting.ts';
import { authenticate, keyStillWorks } from '#lib/server/agents/tokens.ts';
import type { Acting } from '#lib/server/agents/acting.ts';
import { listen } from '#lib/server/live/signals.ts';
import { NOTICES_URI } from './tools/updates.ts';
import type { Db } from '#lib/server/db/types.ts';
import { loggable } from '#lib/server/errors.ts';
import { buildServer } from './server.ts';

/** The most a request may carry. */
export const MAX_BODY_BYTES = 1024 * 1024;

export type McpDeps = {
	db: Db;
	now: Date;
	/** The caller's network address, for counting keys that do not work. */
	client: string;
	/**
	 * Whether this process can hold a stream open (GET /mcp). True on a computer and in the preview; false on the
	 * published site, whose functions end within seconds and keep nothing between requests (ADR-0001).
	 */
	live?: boolean;
	/** For tests: how long a stream lasts, and how often it checks the key. */
	stream?: { lastsMs?: number; beatMs?: number };
	/** Origins other than the site's own that may call (none, usually). */
	allowedOrigins?: string[];
};

const HEADERS = { 'cache-control': 'no-store', 'content-type': 'application/json' };

const rpcError = (status: number, code: number, message: string, more: HeadersInit = {}) =>
	new Response(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }), {
		status,
		headers: { ...HEADERS, ...more }
	});

/** The body, or null when it is bigger than `MAX_BODY_BYTES` (read as far as that and no further). */
async function bodyOf(request: Request): Promise<string | null> {
	const reader = request.body?.getReader();
	if (!reader) return '';
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > MAX_BODY_BYTES) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks).toString('utf8');
}

/** How long one stream stays open: the helper opens another and catches up. */
export const STREAM_LASTS_MS = 5 * 60 * 1000;
/** A quiet line now and then, which also asks again whether the key still works. */
export const STREAM_BEAT_MS = 20 * 1000;

/** How many streams one key may hold open at once: a helper needs one, and a runaway must not need more. */
export const MOST_STREAMS_PER_KEY = 3;
const holder = globalThis as unknown as Record<symbol, Map<string, number> | undefined>;
const OPEN = Symbol.for('kairan.mcp.streams');
const streamsOpen = (holder[OPEN] ??= new Map<string, number>());

const UPDATED = `event: message\ndata: ${JSON.stringify({
	jsonrpc: '2.0',
	method: 'notifications/resources/updated',
	params: { uri: NOTICES_URI }
})}\n\n`;

/**
 * The stream behind a subscription to kairan://notices (TSK-3EE1CA): `notifications/resources/updated`, and
 * nothing else, each time a live notice is written for THIS key's person (the account comes from the key and
 * from nowhere in the request). It says only that something is new; the assistant then calls get_updates, so
 * a signal that is lost loses nothing. The key is checked again before each push and with each quiet line,
 * and the stream ends at once for a key that is withdrawn; it ends by itself after five minutes.
 * Local only: it needs this process to stay alive and to hear the signal (live/signals.ts).
 */
function openStream(request: Request, deps: McpDeps, acting: Acting): Response {
	const { db } = deps;
	const lasts = deps.stream?.lastsMs ?? STREAM_LASTS_MS;
	const beat = deps.stream?.beatMs ?? STREAM_BEAT_MS;
	const encoder = new TextEncoder();
	let stop = () => {};
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			let stopped = false;
			const end = () => {
				if (stopped) return;
				stopped = true;
				const left = (streamsOpen.get(acting.tokenId) ?? 1) - 1;
				if (left > 0) streamsOpen.set(acting.tokenId, left);
				else streamsOpen.delete(acting.tokenId);
				unlisten();
				clearInterval(beating);
				clearTimeout(ending);
				try {
					controller.close();
				} catch {
					// Already closed by the other end.
				}
			};
			stop = end;
			streamsOpen.set(acting.tokenId, (streamsOpen.get(acting.tokenId) ?? 0) + 1);
			const send = (text: string) => {
				try {
					controller.enqueue(encoder.encode(text));
				} catch {
					end();
				}
			};
			// Is the key still good? A failure to ask ends the stream: it is never taken for a yes.
			const works = () => keyStillWorks(db, acting.tokenId).catch(() => false);
			let asking = false;
			let again = false;
			const onSignal = async () => {
				again = true;
				if (asking) return;
				asking = true;
				try {
					while (again && !stopped) {
						again = false;
						if (!(await works())) return end();
						if (!stopped) send(UPDATED);
					}
				} finally {
					asking = false;
				}
			};
			const unlisten = listen(acting.accountId, () => void onSignal());
			const beating = setInterval(() => {
				void works().then((ok) => (ok ? send(': still here\n\n') : end()));
			}, beat);
			const ending = setTimeout(end, lasts);
			request.signal.addEventListener('abort', end);
			// Gone before it started: the listener above never fires, so end now.
			if (request.signal.aborted) end();
			send('retry: 3000\n: connected\n\n');
		},
		cancel() {
			stop();
		}
	});
	return new Response(body, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-store',
			'x-accel-buffering': 'no'
		}
	});
}

export async function handleMcp(request: Request, deps: McpDeps): Promise<Response> {
	const { db, now } = deps;
	// A page of another site could make a browser send this; an assistant is no browser and sends no Origin.
	const origin = request.headers.get('origin');
	if (
		origin !== null &&
		origin !== new URL(request.url).origin &&
		!deps.allowedOrigins?.includes(origin)
	)
		return rpcError(403, -32000, 'This address is for assistants, not for other websites.');
	// A held-open stream is for a process that can hold one; the published site answers as it always has.
	const streaming = request.method === 'GET' && deps.live === true;
	if (!streaming && request.method !== 'POST')
		return rpcError(
			405,
			-32000,
			request.method === 'GET'
				? 'This site cannot hold a stream open yet: ask get_updates now and then instead.'
				: 'Send a POST.',
			{ allow: 'POST' }
		);
	const length = Number(request.headers.get('content-length') ?? 0);
	if (Number.isFinite(length) && length > MAX_BODY_BYTES)
		return rpcError(413, -32000, 'That request is too big.');

	const signed = await authenticate(db, request.headers.get('authorization'), deps.client, now);
	if (!signed.ok) {
		return rpcError(signed.status, -32001, signed.message, {
			...(signed.status === 401 ? { 'www-authenticate': 'Bearer error="invalid_token"' } : {}),
			...(signed.retryAfter ? { 'retry-after': String(signed.retryAfter) } : {})
		});
	}

	if (streaming) {
		if ((streamsOpen.get(signed.acting.tokenId) ?? 0) >= MOST_STREAMS_PER_KEY)
			return rpcError(
				429,
				-32000,
				'This key already holds as many streams open as it may. Close one, or wait a moment.',
				{ 'retry-after': '10' }
			);
		return openStream(request, deps, signed.acting);
	}

	const text = await bodyOf(request);
	if (text === null) return rpcError(413, -32000, 'That request is too big.');
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return rpcError(400, -32700, 'Parse error');
	}

	// One message at a time: a batch would turn one counted request into up to a hundred tool calls.
	if (Array.isArray(parsed))
		return rpcError(400, -32600, 'Send one message at a time: batches are not accepted.');

	const { acting } = signed;
	try {
		return await actingThrough(acting, async () => {
			const server = buildServer(
				{ db, accountId: acting.accountId, now },
				{ live: deps.live === true }
			);
			const transport = new WebStandardStreamableHTTPServerTransport({
				sessionIdGenerator: undefined,
				enableJsonResponse: true
			});
			await server.connect(transport);
			try {
				const response = await transport.handleRequest(request, { parsedBody: parsed });
				response.headers.set('cache-control', 'no-store');
				return response;
			} finally {
				await server.close();
			}
		});
	} catch (error) {
		console.error('mcp: a request failed:', loggable(error));
		return rpcError(500, -32603, 'Something went wrong on Kairan’s side.');
	}
}
