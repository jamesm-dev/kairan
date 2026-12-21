/** Calls the endpoint the way an assistant does, for the tests of it. Not part of the app. */
import { randomBytes } from 'node:crypto';
import { agentToken } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { createToken, fingerprintOf } from '#lib/server/agents/tokens.ts';
import { handleMcp } from './handler.ts';

const ORIGIN = 'http://kairan.test';
let counter = 0;

/** A key for a person, as the Account page makes it. */
export async function keyFor(
	db: Db,
	accountId: string,
	name = `Helper ${++counter}`,
	now = new Date()
) {
	const made = await createToken(db, accountId, { name }, now);
	if (!made.ok) throw new Error(made.problem);
	return { token: made.token, id: made.id, name: made.name };
}

/**
 * A key a person made while they were in a team, kept after they left or were removed: createToken refuses an
 * account in no team (ADR-0044 rule 5), so a test of what such a key meets writes it the way createToken does.
 */
export async function keyKeptOutsideTeam(
	db: Db,
	accountId: string,
	name: string,
	now = new Date()
) {
	const token = `kairan_${randomBytes(32).toString('base64url')}`;
	await db
		.insert(agentToken)
		.values({ accountId, name, fingerprint: fingerprintOf(token), createdAt: now });
	return { token, name };
}

export type Sent = { status: number; headers: Headers; body: unknown };

/** One JSON-RPC message to /mcp, with whatever headers and body a test wants to bend. */
export async function post(
	db: Db,
	message: unknown,
	options: {
		token?: string;
		headers?: Record<string, string>;
		now?: Date;
		client?: string;
		raw?: string;
		method?: string;
	} = {}
): Promise<Sent> {
	const headers: Record<string, string> = {
		'content-type': 'application/json',
		accept: 'application/json, text/event-stream',
		...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
		...options.headers
	};
	const method = options.method ?? 'POST';
	const request = new Request(`${ORIGIN}/mcp`, {
		method,
		headers,
		...(method === 'POST' ? { body: options.raw ?? JSON.stringify(message) } : {})
	});
	const response = await handleMcp(request, {
		db,
		now: options.now ?? new Date(),
		client: options.client ?? '203.0.113.7'
	});
	const text = await response.text();
	let body: unknown = text;
	try {
		body = JSON.parse(text);
	} catch {
		// Not JSON: the text itself.
	}
	return { status: response.status, headers: response.headers, body };
}

let id = 0;
export const rpc = (method: string, params?: unknown) => ({
	jsonrpc: '2.0',
	id: ++id,
	method,
	...(params === undefined ? {} : { params })
});

export type ToolOut = { ok: boolean; problem?: string; [key: string]: unknown };

/** Calls one tool and reads its JSON answer. */
export async function call(
	db: Db,
	token: string,
	name: string,
	args: Record<string, unknown> = {},
	now?: Date
): Promise<ToolOut & { isError: boolean }> {
	const sent = await post(db, rpc('tools/call', { name, arguments: args }), { token, now });
	const body = sent.body as {
		result?: { content?: { text: string }[]; isError?: boolean };
		error?: { message: string };
	};
	if (!body.result)
		return { ok: false, problem: body.error?.message ?? String(sent.status), isError: true };
	const first = body.result.content?.[0]?.text ?? '{}';
	let parsed: ToolOut;
	try {
		parsed = JSON.parse(first) as ToolOut;
	} catch {
		// The SDK's own refusal of bad arguments is plain words.
		parsed = { ok: false, problem: first };
	}
	return { ...parsed, isError: body.result.isError === true };
}
