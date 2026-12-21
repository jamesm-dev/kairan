/**
 * TSK-BEE698 a team's OpenAI key in the worker (ADR-0043 rules 8 and 9): used only for an offered OpenAI model, through
 * the OpenAI adapter; a refused key or a spent balance marks the key once with a fixed code and never repeats the
 * company's words; a plain rate limit is tried again; a failing key never moves onto Kairan's key. The company is a
 * local stand-in server: no network, no cost.
 */
import OpenAI from 'openai';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { checkEntry, event, teamKey } from '#lib/server/db/schema.ts';
import { setTeamKey } from '#lib/server/team/key.ts';
import { completed, failure, startStub, type Stub } from '../mediator/openai.fixture.ts';
import { currentPrompt, type ScoredModel } from '../mediator/scores.ts';
import { DAY_3, LOCK, world, type World } from './world.fixture.ts';
import { drain, KEY_WAIT_MS, keyFailureOf, type Deps } from './worker.ts';

const MODEL = 'gpt-6.2-sol';
const OFFERED: ScoredModel[] = [
	{
		company: 'openai',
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
const TEAM_KEY = ['sk', 'proj', 'T'.repeat(40)].join('-');
const OWNER_KEY = 'kairan-own-key-for-a-test';
const THEIR_WORDS = 'COMPANYWORDS-9d2e the company says this about the key';
const nothing = JSON.stringify({ contradictions: [], labels: [{ change: 'c1', label: 'other' }] });

let stub: Stub;
/** Every time the worker asked for Kairan's Claude client: it must stay at none. */
let claudeAsked: string[] = [];
beforeAll(async () => {
	stub = await startStub();
});
afterAll(() => stub.close());
afterEach(() => {
	stub.sent.length = 0;
	claudeAsked = [];
});

const deps = (over: Partial<Deps> = {}): Deps => ({
	hosted: true,
	lock: LOCK,
	setting: 'claude',
	ownerKey: OWNER_KEY,
	offered: OFFERED,
	openaiClient: (key) => new OpenAI({ apiKey: key, baseURL: stub.url, maxRetries: 0 }),
	client: (key) => {
		claudeAsked.push(key);
		return new Anthropic({ apiKey: key, baseURL: 'http://127.0.0.1:9', maxRetries: 0 });
	},
	...over
});

async function team(): Promise<World> {
	const w = await world();
	expect(
		await setTeamKey(w.db, w.s.owner, { provider: 'openai', key: TEAM_KEY }, LOCK, w.at(0))
	).toEqual({ ok: true });
	const done = await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
	if (!done.ok) throw new Error(done.problem);
	return w;
}
const keyRow = async (w: World) => (await w.db.select().from(teamKey))[0]!;
const keyFailed = async (w: World) =>
	(await w.db.select().from(event)).filter((e) => e.type === 'key.failed');

describe('TSK-BEE698 which key runs a check', () => {
	it('runs an OpenAI key on the first offered OpenAI model, through the OpenAI adapter', async () => {
		const w = await team();
		try {
			stub.reply(
				completed(nothing, {
					model: MODEL,
					usage: { input_tokens: 30, output_tokens: 20 }
				})
			);
			expect(await drain(w.db, w.at(1), deps())).toMatchObject({ taken: 1, done: 1 });
			expect(stub.sent.map((s) => [s.key, s.body.model])).toEqual([[TEAM_KEY, MODEL]]);
			expect(claudeAsked).toEqual([]);
			expect((await w.entries())[0]).toMatchObject({
				status: 'done',
				paidBy: w.s.orgId,
				model: MODEL,
				tokensIn: 30,
				tokensOut: 20
			});
		} finally {
			await w.opened.close();
		}
	});

	it('ignores a saved OpenAI key while no OpenAI model is offered: the team is checked as one with no key (ADR-0040 rule 9)', async () => {
		const w = await team();
		try {
			// Claude has an offered model, OpenAI has none: the key is saved but not used, so Kairan's key checks.
			const claudeOnly: ScoredModel[] = [
				{ ...OFFERED[0]!, company: 'anthropic', model: 'claude-sonnet-5-5' }
			];
			stub.reply(completed(nothing));
			await drain(w.db, w.at(1), deps({ offered: claudeOnly }));
			expect(stub.sent).toEqual([]);
			expect(claudeAsked).toEqual([OWNER_KEY]);
			expect((await w.entries())[0]).toMatchObject({ paidBy: null });
		} finally {
			await w.opened.close();
		}
	});

	it('never moves a failing OpenAI key’s checks to Kairan’s key', async () => {
		const w = await team();
		try {
			stub.reply(failure(401, 'invalid_api_key', 'invalid_request_error'));
			await drain(w.db, w.at(1), deps());
			await drain(w.db, new Date(w.at(1).getTime() + KEY_WAIT_MS + 1), deps());
			expect(stub.sent.every((s) => s.key === TEAM_KEY)).toBe(true);
			expect(claudeAsked).toEqual([]);
		} finally {
			await w.opened.close();
		}
	});
});

describe('TSK-BEE698 an OpenAI key that fails (ADR-0043 rule 9)', () => {
	const cases: [string, ReturnType<typeof failure>, string][] = [
		[
			'a 401 is refused',
			failure(401, 'invalid_api_key', 'invalid_request_error', THEIR_WORDS),
			'refused'
		],
		[
			'a spent balance by its type',
			failure(429, 'x', 'insufficient_quota', THEIR_WORDS),
			'no_credit'
		],
		[
			'a spent balance by its code',
			failure(429, 'credit_balance_exhausted', 'x', THEIR_WORDS),
			'no_credit'
		],
		['a 403 is gone', failure(403, 'forbidden', 'invalid_request_error', THEIR_WORDS), 'gone']
	];
	it.each(cases)(
		'%s marks the key once with the fixed code and waits',
		async (_name, fails, code) => {
			const w = await team();
			try {
				stub.reply(fails);
				const now = w.at(1);
				expect(await drain(w.db, now, deps())).toMatchObject({ taken: 1, retried: 1 });
				expect(await keyRow(w)).toMatchObject({ failure: code, failedAt: now });
				const [entry] = await w.entries();
				expect(entry).toMatchObject({ status: 'waiting', error: 'key_or_credit', tries: 0 });
				// A second failure of the same kind is not a second entry of the record.
				await drain(w.db, new Date(now.getTime() + KEY_WAIT_MS + 1), deps());
				expect(await keyFailed(w)).toHaveLength(1);
				const everything = JSON.stringify([
					await w.db.select().from(teamKey),
					await w.db.select().from(checkEntry),
					await w.db.select().from(event)
				]);
				expect(everything).not.toContain('COMPANYWORDS');
				expect(everything).not.toContain(TEAM_KEY);
				expect(claudeAsked).toEqual([]);
			} finally {
				await w.opened.close();
			}
		}
	);

	it.each([
		['a plain rate limit', failure(429, 'rate_limit_exceeded', 'requests')],
		['a 500', failure(500, 'server_error', 'server_error')]
	])('%s is an ordinary failure, tried again, and leaves the key alone', async (_name, fails) => {
		const w = await team();
		try {
			stub.reply(fails);
			expect(await drain(w.db, w.at(1), deps())).toMatchObject({ taken: 1, retried: 1 });
			expect((await w.entries())[0]).toMatchObject({
				status: 'waiting',
				error: 'checker_failed',
				tries: 1
			});
			expect(await keyRow(w)).toMatchObject({ failedAt: null, failure: null });
			expect(await keyFailed(w)).toHaveLength(0);
		} finally {
			await w.opened.close();
		}
	});

	it('reads the error’s status, code and type, never its words', () => {
		const api = (status: number, error: object) =>
			OpenAI.APIError.generate(
				status,
				{ error },
				'insufficient_quota in words only',
				new Headers()
			);
		expect(keyFailureOf(api(429, { message: 'insufficient_quota credit balance' }))).toBeNull();
		expect(keyFailureOf(api(429, { type: 'insufficient_quota' }))).toBe('no_credit');
		expect(keyFailureOf(api(401, {}))).toBe('refused');
		// A 400 that names a credit balance is Claude's way of saying it, not OpenAI's.
		expect(keyFailureOf(api(400, { message: 'credit balance' }))).toBeNull();
		expect(vi.isMockFunction(keyFailureOf)).toBe(false);
	});
});
