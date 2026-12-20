/**
 * TSK-BF6306, TSK-E91020 a team's own key in use (ADR-0040 rules 8 to 10): used only for an offered model, a failing
 * key written once on the key and shown, checks that wait and never move to Kairan's key, and a success that clears
 * it. The company is a local stub server reached through the SDK's baseURL: no network, no cost.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { and, eq } from 'drizzle-orm';
import Anthropic from '@anthropic-ai/sdk';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkEntry, event, organization, teamKey } from '#lib/server/db/schema.ts';
import { openAsDraft, takeBack } from '#lib/server/rounds/index.ts';
import { keyFailed, keyWorked } from '#lib/server/team/key-health.ts';
import { lockFrom, setTeamKey, teamKeyFor, teamKeyStatus } from '#lib/server/team/key.ts';
import { currentPrompt, type ScoredModel } from '../mediator/scores.ts';
import { practiceSuggester } from '../mediator/suggest.ts';
import { siteUsage } from './costs.ts';
import { enqueueJob } from './line.ts';
import { DAY_3, LOCK, world, type World } from './world.fixture.ts';
import { drain, KEY_WAIT_MS, type Deps } from './worker.ts';

// Counts who opens a team's key, and lets it through.
vi.mock('#lib/server/team/key.ts', async (original) => {
	const actual = await original<typeof import('#lib/server/team/key.ts')>();
	return { ...actual, teamKeyFor: vi.fn(actual.teamKeyFor) };
});

const MODEL = 'claude-sonnet-5-5';
const OFFERED: ScoredModel[] = [
	{
		company: 'anthropic',
		model: MODEL,
		caught: 0.97,
		correct: 0.93,
		failed: 0,
		cases: 60,
		date: '2027-01-05',
		set: 'holdout',
		effort: 'medium',
		runs: 3,
		prompt: currentPrompt()
	}
];
const TEAM_KEY = ['sk', 'ant', 'api03', 'T'.repeat(40)].join('-');
const OWNER_KEY = 'kairan-own-key-for-a-test';
const THEIR_WORDS = 'COMPANYWORDS-4c1f the company says this about the key';
const MIN = 60 * 1000;

/** A stand-in for the AI company: answers as told, and keeps what it was sent (the key and the model). */
type Reply = { status: number; body: unknown };
const answer = (): Reply => ({
	status: 200,
	body: {
		id: 'msg_1',
		type: 'message',
		role: 'assistant',
		model: MODEL,
		content: [
			{
				type: 'text',
				text: JSON.stringify({ contradictions: [], labels: [{ change: 'c1', label: 'other' }] })
			}
		],
		stop_reason: 'end_turn',
		stop_sequence: null,
		usage: { input_tokens: 30, output_tokens: 20 }
	}
});
const failure = (status: number, type: string, message = THEIR_WORDS): Reply => ({
	status,
	body: { type: 'error', error: { type, message } }
});

/** The key a request carries: the SDK sends it as x-api-key, or as a bearer token. */
const credentialOf = (req: IncomingMessage): string | undefined => {
	const header = req.headers['x-api-key'] ?? req.headers.authorization;
	return (Array.isArray(header) ? header[0] : header)?.replace(/^Bearer /, '');
};

let server: Server;
let base = '';
let reply: Reply = answer();
let seen: { key: string | undefined; model: unknown }[] = [];
beforeAll(async () => {
	server = createServer((req: IncomingMessage, res: ServerResponse) => {
		let raw = '';
		req.on('data', (c) => (raw += c));
		req.on('end', () => {
			let model: unknown;
			try {
				model = (JSON.parse(raw) as { model?: unknown }).model;
			} catch {
				model = undefined;
			}
			seen.push({ key: credentialOf(req), model });
			// A fresh connection for every request: a kept-alive one that this server closes after its 5 s idle time
			// is broken when the client reuses it on a busy machine, which the worker rightly counts as a lost call.
			res.writeHead(reply.status, { 'content-type': 'application/json', connection: 'close' });
			res.end(JSON.stringify(reply.body));
		});
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
afterEach(() => {
	vi.mocked(teamKeyFor).mockClear();
	reply = answer();
	seen = [];
});

const deps = (over: Partial<Deps> = {}): Deps => ({
	hosted: true,
	lock: LOCK,
	setting: 'claude',
	ownerKey: OWNER_KEY,
	offered: OFFERED,
	// No retries inside the SDK: one request for one try, so the stub counts what the worker does.
	client: (key) => new Anthropic({ apiKey: key, baseURL: base, maxRetries: 0 }),
	...over
});

/** A team with its own key saved and one change waiting to be checked. */
async function team(): Promise<World> {
	const w = await world();
	expect(
		await setTeamKey(w.db, w.s.owner, { provider: 'anthropic', key: TEAM_KEY }, LOCK, w.at(0))
	).toEqual({ ok: true });
	const done = await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
	if (!done.ok) throw new Error(done.problem);
	return w;
}
const keyRow = async (w: World) => (await w.db.select().from(teamKey))[0]!;
const keyEvents = async (w: World, type: string) =>
	(await w.db.select().from(event).where(eq(event.type, type))).filter(
		(e) => e.organizationId === w.s.orgId
	);
const status = async (w: World) => (await teamKeyStatus(w.db, w.s.owner))?.status;

describe('TSK-BF6306 a team key is used only for an offered model', () => {
	it('uses the key for the offered model, and keeps the checks in its own column', async () => {
		const w = await team();
		try {
			expect(await drain(w.db, w.at(1), deps())).toMatchObject({ taken: 1, done: 1 });
			expect(seen).toEqual([{ key: TEAM_KEY, model: MODEL }]);
			const [entry] = await w.entries();
			expect(entry).toMatchObject({
				status: 'done',
				checker: 'claude',
				paidBy: w.s.orgId,
				model: MODEL,
				tokensIn: 30,
				tokensOut: 20
			});
		} finally {
			await w.opened.close();
		}
	});

	it('uses no team key while scores.json offers no model: Kairan’s key checks, and the key is never opened', async () => {
		const w = await team();
		try {
			expect(await drain(w.db, w.at(1), deps({ offered: [] }))).toMatchObject({
				taken: 1,
				done: 1
			});
			expect(seen).toEqual([{ key: OWNER_KEY, model: 'claude-opus-5-5' }]);
			expect((await w.entries())[0]).toMatchObject({ paidBy: null });
			// With the default (the checked-in, empty file) it is the same.
			const { offered: _skip, ...plain } = deps();
			void _skip;
			await w.submit(w.s, w.cat, DAY_3.replace('day 3', 'day 4'), 'Why.', w.at(2));
			await drain(w.db, w.at(2), plain);
			expect(seen.every((s) => s.key === OWNER_KEY)).toBe(true);
		} finally {
			await w.opened.close();
		}
	});

	it('ignores a key from a company that has no offered model', async () => {
		const w = await world();
		try {
			expect(
				await setTeamKey(
					w.db,
					w.s.owner,
					{ provider: 'openai', key: 'sk-proj-' + 'A'.repeat(30) },
					LOCK,
					w.at(0)
				)
			).toEqual({ ok: true });
			await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
			await drain(w.db, w.at(1), deps());
			expect(seen).toEqual([{ key: OWNER_KEY, model: 'claude-opus-5-5' }]);
		} finally {
			await w.opened.close();
		}
	});
});

describe('TSK-E91020 a failing key', () => {
	const cases: [string, Reply, string, boolean][] = [
		['a 401 is refused', failure(401, 'authentication_error'), 'refused', true],
		[
			'a credit message is no_credit',
			failure(400, 'invalid_request_error', 'Your credit balance is too low. ' + THEIR_WORDS),
			'no_credit',
			true
		],
		['a 402 is no_credit', failure(402, 'billing_error'), 'no_credit', true],
		['a 403 is gone', failure(403, 'permission_error'), 'gone', true],
		['a 404 is gone', failure(404, 'not_found_error'), 'gone', true]
	];
	it.each(cases)('%s', async (_name, fails, code, waits) => {
		const w = await team();
		try {
			reply = fails;
			const now = w.at(1);
			expect(await drain(w.db, now, deps())).toMatchObject({ taken: 1, retried: 1 });
			expect(seen).toEqual([{ key: TEAM_KEY, model: MODEL }]);
			const row = await keyRow(w);
			expect(row.failure).toBe(code);
			expect(row.failedAt).toEqual(now);
			const [entry] = await w.entries();
			expect(entry).toMatchObject({ status: 'waiting', paidBy: w.s.orgId });
			if (waits) {
				// The key wait: 30 minutes, no try used.
				expect(entry).toMatchObject({ error: 'key_or_credit', tries: 0 });
				expect(entry!.notBefore.getTime()).toBe(now.getTime() + KEY_WAIT_MS);
			} else {
				expect(entry).toMatchObject({ error: 'checker_failed', tries: 1 });
			}
			// One entry of the record for the failure, with the code and nothing the company said.
			const [said] = await keyEvents(w, 'key.failed');
			expect(said).toMatchObject({
				after: code,
				before: null,
				documentId: null,
				actorLabel: 'Kairan clash checker'
			});
			// Shown to the owner as the code, from the key's own row.
			expect((await status(w))!).toMatchObject({ failure: code });
			// The company's words are nowhere: not on the key, an entry, or the record.
			const everything = JSON.stringify([
				await w.db.select().from(teamKey),
				await w.db.select().from(checkEntry),
				await w.db.select().from(event)
			]);
			expect(everything).not.toContain('COMPANYWORDS');
			expect(everything).not.toContain(TEAM_KEY);
		} finally {
			await w.opened.close();
		}
	});

	it('writes one entry for the failure, not one for each retry, and never uses Kairan’s key', async () => {
		const w = await team();
		try {
			reply = failure(401, 'authentication_error');
			let now = w.at(1);
			for (let i = 0; i < 4; i++) {
				expect(await drain(w.db, now, deps())).toMatchObject({ taken: 1 });
				now = new Date(now.getTime() + KEY_WAIT_MS + 1);
			}
			expect(seen).toHaveLength(4);
			expect(seen.every((s) => s.key === TEAM_KEY)).toBe(true);
			expect(await keyEvents(w, 'key.failed')).toHaveLength(1);
			const [entry] = await w.entries();
			expect(entry).toMatchObject({ status: 'waiting', paidBy: w.s.orgId, tries: 0 });
			// Another reason is another failure.
			reply = failure(402, 'billing_error');
			await drain(w.db, now, deps());
			expect((await keyEvents(w, 'key.failed')).map((e) => [e.before, e.after])).toEqual([
				[null, 'refused'],
				['refused', 'no_credit']
			]);
		} finally {
			await w.opened.close();
		}
	});

	it('is left as it is after a week of waiting, like any key trouble', async () => {
		const w = await team();
		try {
			reply = failure(401, 'authentication_error');
			await drain(w.db, w.at(1), deps());
			const week = new Date(w.at(1).getTime() + 8 * 24 * 60 * MIN);
			expect(await drain(w.db, week, deps())).toMatchObject({ failed: 1 });
			expect((await w.entries())[0]).toMatchObject({ status: 'failed', error: 'key_or_credit' });
		} finally {
			await w.opened.close();
		}
	});

	it('clears on the first success, with one entry, and says nothing more after', async () => {
		const w = await team();
		try {
			reply = failure(401, 'authentication_error');
			const t1 = w.at(1);
			await drain(w.db, t1, deps());
			expect((await keyRow(w)).failure).toBe('refused');
			reply = answer();
			const t2 = new Date(t1.getTime() + KEY_WAIT_MS + 1);
			expect(await drain(w.db, t2, deps())).toMatchObject({ taken: 1, done: 1 });
			const row = await keyRow(w);
			expect([row.failedAt, row.failure]).toEqual([null, null]);
			const [working] = await keyEvents(w, 'key.working');
			expect(working).toMatchObject({ before: 'refused', documentId: null });
			expect(await keyEvents(w, 'key.working')).toHaveLength(1);
			// A later success on a working key writes nothing.
			await w.submit(w.s, w.cat, DAY_3.replace('day 3', 'day 4'), 'Why.', t2);
			await drain(w.db, t2, deps());
			expect(await keyEvents(w, 'key.working')).toHaveLength(1);
		} finally {
			await w.opened.close();
		}
	});

	it('is cleared by saving a new key', async () => {
		const w = await team();
		try {
			reply = failure(401, 'authentication_error');
			await drain(w.db, w.at(1), deps());
			expect((await status(w))!.failure).toBe('refused');
			const other = ['sk', 'ant', 'api03', 'N'.repeat(40)].join('-');
			await setTeamKey(w.db, w.s.owner, { provider: 'anthropic', key: other }, LOCK, w.at(5));
			expect(await status(w)).toMatchObject({ failure: null, failedAt: null });
		} finally {
			await w.opened.close();
		}
	});

	it.each([
		['a 500', failure(500, 'api_error')],
		['a 429', failure(429, 'rate_limit_error')],
		['a 413 the document caused', failure(413, 'request_too_large')],
		['a 400 that is not about credit', failure(400, 'invalid_request_error', 'prompt is too long')]
	])('%s is an ordinary failure and leaves the key alone', async (_name, fails) => {
		const w = await team();
		try {
			reply = fails;
			expect(await drain(w.db, w.at(1), deps())).toMatchObject({ taken: 1, retried: 1 });
			const [entry] = await w.entries();
			expect(entry).toMatchObject({ status: 'waiting', error: 'checker_failed', tries: 1 });
			expect(entry!.notBefore.getTime()).toBeLessThan(w.at(1).getTime() + KEY_WAIT_MS);
			expect(await keyRow(w)).toMatchObject({ failedAt: null, failure: null });
			expect(await keyEvents(w, 'key.failed')).toHaveLength(0);
		} finally {
			await w.opened.close();
		}
	});

	it('does not blame a key saved after the call that failed was started', async () => {
		const w = await team();
		try {
			const old = (await keyRow(w)).setAt;
			const other = ['sk', 'ant', 'api03', 'N'.repeat(40)].join('-');
			await setTeamKey(w.db, w.s.owner, { provider: 'anthropic', key: other }, LOCK, w.at(5));
			expect(await keyFailed(w.db, w.s.orgId, 'refused', w.at(6), old)).toBe(false);
			expect(await keyRow(w)).toMatchObject({ failedAt: null, failure: null });
			expect(await keyEvents(w, 'key.failed')).toHaveLength(0);
			// A failure of the key now saved does mark it, and its success clears it.
			expect(await keyFailed(w.db, w.s.orgId, 'refused', w.at(6), w.at(5))).toBe(true);
			expect(await keyWorked(w.db, w.s.orgId, w.at(7), old)).toBe(false);
			expect((await keyRow(w)).failure).toBe('refused');
			expect(await keyWorked(w.db, w.s.orgId, w.at(7), w.at(5))).toBe(true);
		} finally {
			await w.opened.close();
		}
	});

	it('leaves the checks of a key that stays shut for a week as they are, like any key trouble', async () => {
		const w = await team();
		try {
			const wrong = lockFrom('another secret that is long enough to lock with')!;
			await drain(w.db, w.at(1), deps({ lock: wrong }));
			expect((await w.entries())[0]).toMatchObject({ status: 'waiting' });
			const week = new Date(w.at(1).getTime() + 8 * 24 * 60 * MIN);
			await drain(w.db, week, deps({ lock: wrong }));
			expect((await w.entries())[0]).toMatchObject({ status: 'failed', error: 'key_or_credit' });
			expect(seen).toEqual([]);
		} finally {
			await w.opened.close();
		}
	});

	it('says a key that will not open is gone, waits, makes no call, and never uses Kairan’s key', async () => {
		const w = await team();
		try {
			const wrong = lockFrom('another secret that is long enough to lock with')!;
			const now = w.at(1);
			expect(await drain(w.db, now, deps({ lock: wrong }))).toMatchObject({ taken: 0 });
			expect(seen).toEqual([]);
			expect((await keyRow(w)).failure).toBe('gone');
			expect((await w.entries())[0]).toMatchObject({ status: 'waiting', error: 'key_or_credit' });
			// Draining again at once finds the entry waiting out its half hour, and writes nothing more.
			await drain(w.db, now, deps({ lock: wrong }));
			expect(await keyEvents(w, 'key.failed')).toHaveLength(1);
		} finally {
			await w.opened.close();
		}
	});
});

describe('TSK-BF6306 the take', () => {
	it('keeps the team as the payer of a check that a newer one has replaced', async () => {
		const w = await team();
		try {
			const first = await w.only(w.s);
			expect(await openAsDraft(w.db, w.ben, w.s.id, first.id, w.at(2))).toEqual({ ok: true });
			const again = await w.submit(w.s, w.ben, DAY_3.replace('day 3', 'day 4'), 'Second.', w.at(3));
			if (!again.ok) throw new Error(again.problem);
			await drain(w.db, w.at(4), deps({ batch: 5 }));
			const entries = (await w.entries()).sort((x, y) => x.revision! - y.revision!);
			expect(entries).toHaveLength(2);
			// The older one was finished without a call, and still sits in the team's own column.
			expect(entries[0]).toMatchObject({ status: 'done', checker: null, paidBy: w.s.orgId });
			expect(entries[1]).toMatchObject({ status: 'done', checker: 'claude', paidBy: w.s.orgId });
			expect(seen).toHaveLength(1);
		} finally {
			await w.opened.close();
		}
	});

	it('opens the key of a team only when one of its entries is taken, not of every team with something due', async () => {
		const w = await team();
		try {
			const other = await w.shop(['Editor']);
			await setTeamKey(
				w.db,
				other.owner,
				{ provider: 'anthropic', key: ['sk', 'ant', 'api03', 'O'.repeat(40)].join('-') },
				LOCK,
				w.at(0)
			);
			// The other team is held by its cap: nothing of it is taken, so its key is never used.
			await w.db
				.update(organization)
				.set({ checkCapCents: 0 })
				.where(eq(organization.id, other.orgId));
			await enqueueJob(w.db, {
				kind: 'pass',
				documentId: other.id,
				organizationId: other.orgId,
				now: w.at(0)
			});
			expect(await drain(w.db, w.at(1), deps())).toMatchObject({ taken: 1, done: 1 });
			expect(seen.map((s) => s.key)).toEqual([TEAM_KEY]);
			// Only the key of the team whose entry was taken was opened: not the held team's.
			expect(vi.mocked(teamKeyFor).mock.calls.map((c) => c[2])).toEqual([w.s.orgId]);
			expect(
				await w.db.$count(
					checkEntry,
					and(eq(checkEntry.organizationId, other.orgId), eq(checkEntry.status, 'waiting'))
				)
			).toBe(1);
		} finally {
			await w.opened.close();
		}
	});

	it('leaves a payer at its pace out of the window, so a team on its own key past its pace cannot stall others', async () => {
		const w = await world();
		try {
			const a = await w.shop(['Editor']);
			const b = await w.shop(['Editor']);
			await setTeamKey(w.db, a.owner, { provider: 'anthropic', key: TEAM_KEY }, LOCK, w.at(0));
			const make = async (s: typeof a, n: number, from: number) => {
				for (let i = 0; i < n; i++)
					await enqueueJob(w.db, {
						kind: 'pass',
						documentId: s.id,
						organizationId: s.orgId,
						now: w.at(from + i)
					});
			};
			// Team A, older and many; team B, newer and one.
			await make(a, 6, 0);
			await make(b, 1, 10);
			const paced = deps({ perMinute: 1, batch: 1, suggester: () => practiceSuggester() });
			expect(await drain(w.db, w.at(11), paced)).toMatchObject({ taken: 1 });
			// A has had its one for the minute; the window now holds B's entry, not A's five.
			const second = await drain(w.db, w.at(11), paced);
			expect(second.taken).toBe(1);
			expect(second.paced).toBe(5);
			const mine = await w.db
				.select()
				.from(checkEntry)
				.where(eq(checkEntry.organizationId, b.orgId));
			expect(mine[0]!.status).not.toBe('waiting');
			expect(mine[0]!.paidBy).toBeNull();
		} finally {
			await w.opened.close();
		}
	});
});

describe('TSK-78C2C6 what a call cost stays with whoever paid it', () => {
	/** An answer that costs tokens and cannot be read as JSON: an ordinary failure, tried again. */
	const unreadable = (): Reply => {
		const ok = answer();
		const body = ok.body as { content: { text: string }[] };
		body.content[0]!.text = 'not json';
		return ok;
	};

	it('keeps the team as payer when the entry then ends without a result', async () => {
		const w = await team();
		try {
			reply = unreadable();
			const now = w.at(1);
			expect(await drain(w.db, now, deps())).toMatchObject({ taken: 1, retried: 1 });
			expect((await w.entries())[0]).toMatchObject({
				status: 'waiting',
				paidBy: w.s.orgId,
				tokensIn: 30,
				tokensOut: 20
			});
			// The change is taken back: the next take has nothing to ask, and ends the entry quietly.
			const change = await w.only(w.s);
			expect(await takeBack(w.db, w.ben, w.s.id, change.id, w.at(2))).toMatchObject({ ok: true });
			await drain(w.db, w.at(10), deps());
			const [entry] = await w.entries();
			expect(entry).toMatchObject({
				status: 'done',
				paidBy: w.s.orgId,
				tokensIn: 30,
				tokensOut: 20
			});
			// Nothing moved to Kairan's column, so none of it counts toward Kairan's ceilings.
			expect(await siteUsage(w.db, w.at(10))).toBe(0);
		} finally {
			await w.opened.close();
		}
	});

	it('ends an entry that carries a team’s tokens when another would pay, and queues the work again', async () => {
		const w = await team();
		try {
			reply = unreadable();
			expect(await drain(w.db, w.at(1), deps())).toMatchObject({ taken: 1, retried: 1 });
			// The team's key is no longer used (no model is offered): Kairan's key would pay for the next try.
			reply = answer();
			// The requeue is counted, so a drain that goes on takes the new entry at once.
			expect(await drain(w.db, w.at(10), deps({ offered: [] }))).toMatchObject({
				taken: 0,
				requeued: 1
			});
			await drain(w.db, w.at(10), deps({ offered: [] }));
			const entries = (await w.entries()).sort((a, b) => a.tokensIn - b.tokensIn);
			expect(entries).toHaveLength(2);
			const team1 = entries.find((e) => e.paidBy === w.s.orgId)!;
			const own = entries.find((e) => e.paidBy === null)!;
			expect(team1).toMatchObject({ status: 'failed', error: 'payer_changed', tokensIn: 30 });
			expect(own).toMatchObject({ status: 'done', tries: 1, tokensIn: 30, tokensOut: 20 });
			// Only the call Kairan's key made is Kairan's.
			expect(await siteUsage(w.db, w.at(10))).toBeGreaterThan(0);
			expect(own.tokensIn + team1.tokensIn).toBe(60);
		} finally {
			await w.opened.close();
		}
	});

	it('counts a try for an entry whose worker died, when it is queued again for another payer', async () => {
		const w = await team();
		try {
			reply = unreadable();
			expect(await drain(w.db, w.at(1), deps())).toMatchObject({ taken: 1, retried: 1 });
			await w.db.update(checkEntry).set({ status: 'taken', takenUntil: w.at(2), tries: 1 });
			await drain(w.db, w.at(10), deps({ offered: [] }));
			const fresh = (await w.entries()).find((e) => e.paidBy === null)!;
			// One try used before, one more for the worker that died.
			expect(fresh.tries).toBe(2);
		} finally {
			await w.opened.close();
		}
	});
});
