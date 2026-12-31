/** A small team with a gated onboarding document, for the tests of the clash checker. Not part of the app. */
import Anthropic from '@anthropic-ai/sdk';
import { eq } from 'drizzle-orm';
import { openLocal } from '#lib/server/db/local.ts';
import { checkEntry, event, membership, section } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { at, shops, T0 } from '#lib/server/rounds/shop.fixture.ts';
import { lockFrom } from '#lib/server/team/key.ts';
import type { Deps } from './worker.ts';

export const ONBOARDING =
	'1. Hand over the laptop on day 1\n2. Give the badge on the first morning\n3. Count the till\n';
/** Ben's change: the laptop comes on day 3, where the line Ana wrote says day 1. */
export const DAY_3 = ONBOARDING.replace('day 1', 'day 3');

export const LOCK = lockFrom('a test secret that is long enough to lock with')!;

/** The free checker, as on a laptop with nothing set. */
export const practiceDeps = (over: Partial<Deps> = {}): Deps => ({
	hosted: false,
	lock: LOCK,
	...over
});

export async function world(roles = ['Editor', 'Editor', 'Viewer']) {
	const opened: Opened = await openLocal('memory://');
	const db: Db = opened.db;
	const fixture = shops(() => db);
	const s = await fixture.shop(roles);
	const made = await createDocument(
		db,
		s.owner,
		{ title: 'Onboarding', text: ONBOARDING, departmentIds: [] },
		at(-100)
	);
	if (!made.ok) throw new Error(made.problem);
	const doc = { ...s, id: made.id };
	const [ben, cat] = s.people as [string, string];
	const labelOf = async (accountId: string) =>
		(await db.select().from(membership).where(eq(membership.accountId, accountId)))[0]!.label;
	const lines = () =>
		db.select().from(section).where(eq(section.documentId, doc.id)).orderBy(section.position);
	const entries = () => db.select().from(checkEntry).where(eq(checkEntry.documentId, doc.id));
	const events = () =>
		db.select().from(event).where(eq(event.documentId, doc.id)).orderBy(event.id);
	return { opened, db, ...fixture, s: doc, ben, cat, labelOf, lines, entries, events, T0, at };
}
export type World = Awaited<ReturnType<typeof world>>;

export type FakeReply = {
	/** The answer, as the JSON text of one text block. */
	answer?: unknown;
	/** The text itself, instead of the answer as JSON (cut off, or not JSON). */
	text?: string;
	stop?: string;
	usage?: { input_tokens: number; output_tokens: number };
	model?: string;
	/** No answer: the request hangs until the client gives up (its timeout), or the connection breaks. */
	fail?: 'hang' | 'connection' | 'refused';
};

/**
 * The real SDK client over a fetch that never reaches the network, answering as the API does. Tests that fake
 * `messages.parse()` instead would never see the SDK throw before `usage` is read, which is the case that matters.
 */
export function fakeSdk(
	reply: FakeReply | ((call: number, body: unknown) => FakeReply),
	/** The client's own timeout, in milliseconds: short, for a request that hangs. */
	timeout?: number
) {
	const seen = { calls: 0, bodies: [] as unknown[] };
	const fetchFake = (_url: unknown, init?: { body?: unknown; signal?: AbortSignal | null }) => {
		const body: unknown = JSON.parse(String(init?.body));
		seen.calls += 1;
		seen.bodies.push(body);
		const r = typeof reply === 'function' ? reply(seen.calls, body) : reply;
		if (r.fail === 'connection') return Promise.reject(new TypeError('fetch failed'));
		// Nothing answered on the address: the request never left, as fetch reports it.
		if (r.fail === 'refused')
			return Promise.reject(
				new TypeError('fetch failed', {
					cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' })
				})
			);
		if (r.fail === 'hang')
			return new Promise<Response>((_, reject) => {
				init?.signal?.addEventListener('abort', () =>
					reject(new DOMException('This operation was aborted', 'AbortError'))
				);
			});
		return Promise.resolve(
			new Response(
				JSON.stringify({
					id: 'msg_test',
					type: 'message',
					role: 'assistant',
					model: r.model ?? 'claude-fake',
					content: [{ type: 'text', text: r.text ?? JSON.stringify(r.answer ?? {}) }],
					stop_reason: r.stop ?? 'end_turn',
					stop_sequence: null,
					usage: r.usage ?? { input_tokens: 11, output_tokens: 7 }
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			)
		);
	};
	const client = new Anthropic({
		apiKey: 'test-not-a-key',
		fetch: fetchFake as unknown as typeof fetch,
		maxRetries: 0,
		...(timeout === undefined ? {} : { timeout })
	});
	return { client, seen };
}
