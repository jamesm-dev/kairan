/**
 * A stand-in for OpenAI's Responses API on 127.0.0.1, for tests (TSK-BEE698): it answers from a list and keeps what it
 * was sent. Every answer says `connection: close`, so a busy machine never reuses a connection this server has closed.
 * Not a test itself, and it never reaches the network.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Reply = { status: number; body: unknown };
export type Sent = { key: string | undefined; body: Record<string, unknown> };

/** A whole answer: one message holding the text, and the tokens it used. */
export const completed = (
	text: string,
	/** `usage: null` is an answer that does not say what it used. */
	over: { model?: string; usage?: { input_tokens: number; output_tokens: number } | null } = {}
): Reply => ({
	status: 200,
	body: {
		id: 'resp_test',
		object: 'response',
		status: 'completed',
		model: over.model ?? 'gpt-test',
		output: [
			{
				type: 'message',
				id: 'msg_test',
				role: 'assistant',
				status: 'completed',
				content: [{ type: 'output_text', text, annotations: [] }]
			}
		],
		usage:
			over.usage === null
				? null
				: (over.usage ?? { input_tokens: 10, output_tokens: 5, total_tokens: 15 })
	}
});

/** An answer that is a refusal, not text. */
export const refused = (): Reply => ({
	status: 200,
	body: {
		id: 'resp_test',
		object: 'response',
		status: 'completed',
		model: 'gpt-test',
		output: [
			{
				type: 'message',
				id: 'msg_test',
				role: 'assistant',
				status: 'completed',
				content: [{ type: 'refusal', refusal: 'No.' }]
			}
		],
		usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 }
	}
});

/** An answer that stopped before it was whole. */
export const incomplete = (): Reply => ({
	status: 200,
	body: {
		id: 'resp_test',
		object: 'response',
		status: 'incomplete',
		incomplete_details: { reason: 'max_output_tokens' },
		model: 'gpt-test',
		output: [
			{
				type: 'message',
				id: 'msg_test',
				role: 'assistant',
				status: 'incomplete',
				content: [{ type: 'output_text', text: '{"contradic', annotations: [] }]
			}
		],
		usage: { input_tokens: 10, output_tokens: 7, total_tokens: 17 }
	}
});

/** An error as OpenAI sends it. */
export const failure = (status: number, code: string, type: string, message = 'words'): Reply => ({
	status,
	body: { error: { message, type, param: null, code } }
});

export type Stub = {
	url: string;
	/** What it was sent, in order. */
	sent: Sent[];
	/** The answers to give, one for each request; the last repeats. */
	reply(...replies: Reply[]): void;
	close(): Promise<void>;
};

export async function startStub(): Promise<Stub> {
	let replies: Reply[] = [];
	const sent: Sent[] = [];
	const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
		let raw = '';
		req.on('data', (c) => (raw += c));
		req.on('end', () => {
			let body: Record<string, unknown> = {};
			try {
				body = JSON.parse(raw) as Record<string, unknown>;
			} catch {
				// Not JSON: kept as nothing.
			}
			sent.push({ key: req.headers.authorization?.replace(/^Bearer /, ''), body });
			const reply =
				replies[Math.min(sent.length - 1, replies.length - 1)] ?? failure(500, 'x', 'x');
			res.writeHead(reply.status, { 'content-type': 'application/json', connection: 'close' });
			res.end(JSON.stringify(reply.body));
		});
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
		sent,
		reply: (...next) => {
			replies = next;
		},
		close: () => new Promise<void>((r) => server.close(() => r()))
	};
}
