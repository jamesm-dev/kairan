/**
 * The one endpoint an AI assistant talks to (ADR-0009, ADR-0033): a request in, a response out, nothing kept
 * between requests. Sign-in is the key in `Authorization: Bearer …` and nothing else: cookies are never
 * read, so a browser's session can never act here, and a request from a web page of another site is
 * refused by its Origin. The key's row is looked up on every request (agents/tokens.ts), the whole request
 * runs as the person (`actingThrough`), and it never logs a key, an argument or a document's words.
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { actingThrough } from '#lib/server/agents/acting.ts';
import { authenticate } from '#lib/server/agents/tokens.ts';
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
	if (request.method !== 'POST') return rpcError(405, -32000, 'Send a POST.', { allow: 'POST' });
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
			const server = buildServer({ db, accountId: acting.accountId, now });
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
