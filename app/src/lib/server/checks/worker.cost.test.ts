/**
 * TSK-78C2C6 every Claude call is counted whatever its answer, and a call that cannot succeed is not made again.
 * The client is the real SDK over a fetch that never reaches the network, so what the SDK does with an answer that
 * is cut off (it throws before the caller can read `usage`) is what these tests see.
 */
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkEntry, foundClash, submissionStep } from '#lib/server/db/schema.ts';
import { practiceMediator } from '../mediator/practice.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { STATUS } from '#lib/clashes.ts';
import { checksShown } from '#lib/server/findings/shown.ts';
import { Unusable } from '../mediator/answer.ts';
import { claudeMediator } from '../mediator/claude.ts';
import { claudeSuggester } from '../mediator/claude-suggest.ts';
import { MOST_CHANGES, MOST_PASS_BYTES, MOST_STEP_BYTES } from '../mediator/answer.ts';
import { APIConnectionError } from '@anthropic-ai/sdk';
import { limitOn } from './costs.ts';
import { enqueueJob } from './line.ts';
import {
	fakeSdk,
	LOCK,
	ONBOARDING,
	practiceDeps,
	world,
	type FakeReply,
	type World
} from './world.fixture.ts';
import {
	CALL_TIMEOUT_MS,
	claudeClient,
	drain,
	drainAll,
	LEASE_MS,
	openaiClient,
	type Deps
} from './worker.ts';

const USAGE = { input_tokens: 60_000, output_tokens: 16_000 };
const open: World[] = [];
afterEach(async () => {
	for (const w of open.splice(0)) await w.opened.close();
});
const made = async () => {
	const w = await world();
	open.push(w);
	return w;
};
const claude = (reply: FakeReply | ((call: number, body: unknown) => FakeReply)) => {
	const sdk = fakeSdk(reply);
	const deps: Deps = {
		hosted: true,
		lock: LOCK,
		setting: 'claude',
		ownerKey: 'owner-key-for-a-test',
		client: () => sdk.client
	};
	return { sdk, deps };
};
const label = (change: string, kind: string) => ({
	contradictions: [],
	labels: [{ change, label: kind }]
});
const CUT = '{"contradictions":[],"labels":[{"change":"c1","label":"add';
const DAY_3 =
	'1. Hand over the laptop on day 3\n2. Give the badge on the first morning\n3. Count the till\n';

describe('TSK-78C2C6 a call that cannot succeed is counted and not tried again', () => {
	for (const stop of ['max_tokens', 'refusal'])
		it(`${stop}: tokens stay on the entry, it ends at once, and the cap reads as reached`, async () => {
			const w = await made();
			await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
			const { sdk, deps } = claude({ text: CUT, stop, usage: USAGE });
			const now = w.at(1);
			expect(await drain(w.db, now, deps)).toMatchObject({ taken: 1, failed: 1, retried: 0 });
			const [entry] = await w.entries();
			expect(entry).toMatchObject({
				status: 'failed',
				error: 'answer_unusable',
				tries: 1,
				tokensIn: 60_000,
				tokensOut: 16_000,
				paidBy: null,
				checker: 'claude',
				changes: null
			});
			// The page says it, so nobody waits for it.
			const shown = await checksShown(w.db, w.ben, w.s.id, 'claude');
			expect(shown.ok && shown.changes[0]?.status).toBe(STATUS.unusable);
			// One call, and nothing more however long the line is drained.
			expect(sdk.seen.calls).toBe(1);
			expect(await drain(w.db, w.at(60 * 24), deps)).toMatchObject({ taken: 0 });
			expect(sdk.seen.calls).toBe(1);
			// What it cost counts: a $0.50 limit is reached by it, on Kairan's key.
			expect(await limitOn(w.db, w.s.orgId, now, { teamCents: 50, siteCents: 50 })).not.toBeNull();
		});

	it('an answer that is not JSON is counted as well, and is tried again like any failure', async () => {
		const w = await made();
		await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
		const { deps } = claude({ text: 'not json', usage: USAGE });
		expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, retried: 1 });
		expect((await w.entries())[0]).toMatchObject({
			status: 'waiting',
			error: 'checker_failed',
			tries: 1,
			tokensIn: 60_000,
			tokensOut: 16_000
		});
	});

	it('counts a wording call that was cut off, which the check goes on without', async () => {
		const w = await made();
		await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
		const { sdk, deps } = claude((call) =>
			call === 1
				? { answer: label('c1', 'wording'), usage: { input_tokens: 100, output_tokens: 50 } }
				: {
						text: '{"changed":tr',
						stop: 'max_tokens',
						usage: { input_tokens: 1_000, output_tokens: 500 }
					}
		);
		expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, done: 1 });
		expect(sdk.seen.calls).toBe(2);
		expect((await w.entries())[0]).toMatchObject({
			status: 'done',
			tokensIn: 1_100,
			tokensOut: 550
		});
	});
});

describe('TSK-78C2C6 an input too large for one answer makes no call', () => {
	it('a check with more changes than an answer can label', async () => {
		const w = await made();
		const many = Array.from({ length: MOST_CHANGES + 1 }, (_, i) => `${i + 1}. Line ${i}\n`).join(
			''
		);
		const done = await w.submit(w.s, w.ben, many, 'Why.', w.at(1));
		if (!done.ok) throw new Error(done.problem);
		const { sdk, deps } = claude({ answer: label('c1', 'other') });
		expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, failed: 1, retried: 0 });
		expect((await w.entries())[0]).toMatchObject({
			status: 'failed',
			error: 'too_large',
			tokensIn: 0
		});
		expect(sdk.seen.calls).toBe(0);
	});

	it('a pass over a document above the size an answer can return', async () => {
		const w = await made();
		const line = `${'word '.repeat(190)}`;
		const text = Array.from(
			{ length: Math.ceil(MOST_PASS_BYTES / 900) + 5 },
			(_, i) => `${i + 1}. ${line}\n`
		).join('');
		const big = await createDocument(
			w.db,
			w.s.owner,
			{ title: 'Large', text, departmentIds: [] },
			w.at(0)
		);
		if (!big.ok) throw new Error(big.problem);
		await enqueueJob(w.db, {
			kind: 'pass',
			documentId: big.id,
			organizationId: w.s.orgId,
			now: w.at(1)
		});
		const { sdk, deps } = claude({ answer: { steps: [] } });
		expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, failed: 1, retried: 0 });
		expect(
			(
				await w.db
					.select()
					.from(checkEntry)
					.where(and(eq(checkEntry.documentId, big.id)))
			)[0]
		).toMatchObject({ kind: 'pass', status: 'failed', error: 'too_large' });
		expect(sdk.seen.calls).toBe(0);
	});
});

describe('TSK-78C2C6 a call is bound by a time shorter than the lease', () => {
	it('a call takes less than the lease, twice over, and the drain stops taking when too little budget is left', async () => {
		expect(CALL_TIMEOUT_MS * 2).toBeLessThan(LEASE_MS);
		const w = await made();
		for (let i = 0; i < 3; i++)
			await w.submit(w.s, w.ben, DAY_3.replace('day 3', `day ${i + 4}`), `Why ${i}.`, w.at(1));
		const base = w.at(2).getTime();
		const budgetMs = CALL_TIMEOUT_MS + 5_000;
		// The first look at the clock begins the budget, the second takes; after that the budget is nearly spent.
		let looks = 0;
		const spentLater = () => new Date(base + (++looks <= 2 ? 0 : budgetMs - CALL_TIMEOUT_MS + 1));
		const total = await drainAll(w.db, practiceDeps({ batch: 1 }), spentLater, { budgetMs });
		expect(total.taken).toBe(1);
		// With the whole budget left, the same line is drained to the end.
		const rest = await drainAll(w.db, practiceDeps({ batch: 1 }), () => new Date(base));
		expect(rest.taken).toBeGreaterThanOrEqual(1);
	});
});

describe('TSK-78C2C6 the words a model gives for a clash are kept short', () => {
	it('cuts "why" at 1,000 whole characters', async () => {
		const w = await made();
		await w.submit(w.s, w.ben, DAY_3.replace('day 3', 'day 9'), 'Why.', w.at(1));
		const long = '😀'.repeat(1_500);
		const deps = practiceDeps({
			mediator: () => ({
				usage: () => ({ tokensIn: 0, tokensOut: 0 }),
				check: async (input) => {
					const res = await practiceMediator().check(input);
					return { ...res, contradictions: res.contradictions.map((c) => ({ ...c, why: long })) };
				}
			})
		});
		expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, done: 1 });
		const [clash] = await w.db.select().from(foundClash);
		expect(clash).toBeDefined();
		expect([...clash!.why]).toHaveLength(1_000);
		expect(clash!.why).toBe('😀'.repeat(1_000));
	});
});

describe('TSK-78C2C6 a call that is not answered is counted at the most it could cost', () => {
	const options = { model: 'm', effort: 'medium' as const };
	const input = {
		document: { title: 'T', sections: [{ id: 's1', text: 'Laptop on day 1' }] },
		changes: [
			{
				id: 'c1',
				type: 'edit' as const,
				sectionId: 's1',
				before: 'Laptop on day 1',
				after: 'Laptop on day 3',
				reason: 'r'
			}
		]
	};

	it('a timeout is counted whole and is not asked again; a broken connection is counted and may be', async () => {
		const hung = fakeSdk({ fail: 'hang' }, 30);
		const mediator = claudeMediator(hung.client, options);
		await expect(mediator.check(input)).rejects.toBeInstanceOf(Unusable);
		const used = mediator.usage();
		expect(used.tokensOut).toBe(16_000);
		expect(used.tokensIn).toBeGreaterThan(0);
		expect(hung.seen.calls).toBe(1);
		const suggester = claudeSuggester(hung.client, options);
		await expect(suggester.wording('A step.', { title: 'T' })).rejects.toBeInstanceOf(Unusable);
		expect(suggester.usage().tokensOut).toBe(16_000);

		const broken = fakeSdk({ fail: 'connection' });
		const second = claudeMediator(broken.client, options);
		const error: unknown = await second.check(input).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(APIConnectionError);
		expect(error).not.toBeInstanceOf(Unusable);
		expect(second.usage().tokensOut).toBe(16_000);

		// A request that never left (nothing answered on the address) reached nobody and costs nothing.
		const refused = fakeSdk({ fail: 'refused' });
		const third = claudeMediator(refused.client, options);
		const left: unknown = await third.check(input).catch((e: unknown) => e);
		expect(left).toBeInstanceOf(APIConnectionError);
		expect(third.usage()).toMatchObject({ tokensIn: 0, tokensOut: 0 });
	});

	it('a timeout on the second try after a misquote adds the estimate to what the first try cost', async () => {
		const misquoted = {
			contradictions: [
				{ change: 'c1', other: 's1', changeQuote: 'day 9', otherQuote: 'day 1', why: 'w' }
			],
			labels: [{ change: 'c1', label: 'contradiction' }]
		};
		const sdk = fakeSdk(
			(call) =>
				call === 1
					? { answer: misquoted, usage: { input_tokens: 500, output_tokens: 40 } }
					: { fail: 'hang' },
			30
		);
		const mediator = claudeMediator(sdk.client, options);
		await expect(mediator.check(input)).rejects.toBeInstanceOf(Unusable);
		expect(sdk.seen.calls).toBe(2);
		const used = mediator.usage();
		expect(used.tokensOut).toBe(40 + 16_000);
		expect(used.tokensIn).toBeGreaterThan(500);
	});

	it('in the worker a timeout ends the entry counted, and a broken connection is tried again counted', async () => {
		const w = await made();
		await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
		const hung = fakeSdk({ fail: 'hang' }, 30);
		const timeout: Deps = { ...claude({}).deps, client: () => hung.client };
		const now = w.at(1);
		expect(await drain(w.db, now, timeout)).toMatchObject({ taken: 1, failed: 1, retried: 0 });
		expect((await w.entries())[0]).toMatchObject({
			status: 'failed',
			error: 'answer_unusable',
			tokensOut: 16_000
		});
		expect(hung.seen.calls).toBe(1);
		expect(await limitOn(w.db, w.s.orgId, now, { teamCents: 30, siteCents: 30 })).not.toBeNull();

		const again = await made();
		await again.submit(again.s, again.ben, DAY_3, 'Why.', again.at(1));
		const broken = fakeSdk({ fail: 'connection' });
		const connection: Deps = { ...claude({}).deps, client: () => broken.client };
		expect(await drain(again.db, again.at(1), connection)).toMatchObject({ taken: 1, retried: 1 });
		expect((await again.entries())[0]).toMatchObject({
			status: 'waiting',
			error: 'checker_failed',
			tries: 1,
			tokensOut: 16_000
		});
	});

	it('a wording call that is not answered is counted, and the check stands without it', async () => {
		const w = await made();
		await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
		const sdk = fakeSdk(
			(call) =>
				call === 1
					? { answer: label('c1', 'wording'), usage: { input_tokens: 100, output_tokens: 50 } }
					: { fail: 'hang' },
			30
		);
		const deps: Deps = { ...claude({}).deps, client: () => sdk.client };
		expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, done: 1 });
		const [entry] = await w.entries();
		expect(entry).toMatchObject({ status: 'done', tokensOut: 16_050 });
		expect(entry!.tokensIn).toBeGreaterThan(100);
	});

	it('builds its clients with a timeout under the lease and no retries of their own', () => {
		const client = claudeClient('a-key-for-a-test');
		expect(client.timeout).toBe(CALL_TIMEOUT_MS);
		expect(client.maxRetries).toBe(0);
	});

	it('takes nothing from the environment: not its address, a second credential or its logging (ADR-0049 rule 8)', () => {
		vi.stubEnv('ANTHROPIC_BASE_URL', 'https://elsewhere.example');
		vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'a-token-from-the-environment');
		vi.stubEnv('ANTHROPIC_LOG', 'debug');
		vi.stubEnv('OPENAI_BASE_URL', 'https://elsewhere.example/v1');
		vi.stubEnv('OPENAI_LOG', 'debug');
		try {
			const claude = claudeClient('a-key-for-a-test');
			expect(claude.baseURL).toBe('https://api.anthropic.com');
			expect(claude.authToken).toBeNull();
			expect(claude.logLevel).toBe('warn');
			const openai = openaiClient('a-key-for-a-test');
			expect(openai.baseURL).toBe('https://api.openai.com/v1');
			expect(openai.logLevel).toBe('warn');
		} finally {
			vi.unstubAllEnvs();
		}
	});
});

describe('TSK-78C2C6 sizes fit what a call has time to answer', () => {
	it('a pass counts the id of each step: many short steps are too large too', async () => {
		const w = await made();
		// 140 short steps: their text alone is well under the limit, their ids put them over it.
		const text = Array.from({ length: 140 }, (_, i) => `${i + 1}. Step ${i + 1}\n`).join('');
		expect(Buffer.byteLength(text)).toBeLessThan(MOST_PASS_BYTES / 4);
		const big = await createDocument(
			w.db,
			w.s.owner,
			{ title: 'Many', text, departmentIds: [] },
			w.at(0)
		);
		if (!big.ok) throw new Error(big.problem);
		await enqueueJob(w.db, {
			kind: 'pass',
			documentId: big.id,
			organizationId: w.s.orgId,
			now: w.at(1)
		});
		const { sdk, deps } = claude({ answer: { steps: [] } });
		expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, failed: 1 });
		expect(sdk.seen.calls).toBe(0);
	});

	it('a wording call is skipped for a step too large to come back, and a combine of such versions ends', async () => {
		const w = await made();
		const long = 'word '.repeat(Math.ceil(MOST_STEP_BYTES / 5) + 10).trim();
		await w.submit(w.s, w.ben, ONBOARDING.replace('on day 1', `on day 1 ${long}`), 'Why.', w.at(1));
		const { sdk, deps } = claude({ answer: label('c1', 'wording') });
		expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, done: 1 });
		// Only the check was asked: no wording call for the long step.
		expect(sdk.seen.calls).toBe(1);

		// Two versions of one long step, each too large with the other to come back as one.
		const each = 'word '.repeat(Math.ceil(MOST_STEP_BYTES / 10)).trim();
		const base = `1. Start ${each} end\n`;
		const big = await createDocument(
			w.db,
			w.s.owner,
			{ title: 'Long', text: base, departmentIds: [] },
			w.at(0)
		);
		if (!big.ok) throw new Error(big.problem);
		const doc = { ...w.s, id: big.id };
		await w.submit(doc, w.ben, base.replace('Start', 'Begin'), 'One.', w.at(2));
		await w.submit(doc, w.cat, base.replace('Start', 'Open'), 'Two.', w.at(2));
		await drain(w.db, w.at(2), practiceDeps({ batch: 5 }));
		const [step] = await w.db
			.select()
			.from(submissionStep)
			.where(eq(submissionStep.kind, 'edited'));
		await enqueueJob(w.db, {
			kind: 'combine',
			documentId: big.id,
			organizationId: w.s.orgId,
			sectionId: step!.sectionId,
			now: w.at(3)
		});
		const calls = sdk.seen.calls;
		expect(await drain(w.db, w.at(3), deps)).toMatchObject({ failed: 1 });
		expect(sdk.seen.calls).toBe(calls);
		const combine = (
			await w.db.select().from(checkEntry).where(eq(checkEntry.kind, 'combine'))
		)[0]!;
		expect(combine).toMatchObject({ status: 'failed', error: 'too_large' });
	});

	it('says a check that was too large, and one that could not be answered, on the page', async () => {
		const w = await made();
		const many = Array.from({ length: MOST_CHANGES + 1 }, (_, i) => `${i + 1}. Line ${i}\n`).join(
			''
		);
		const done = await w.submit(w.s, w.ben, many, 'Why.', w.at(1));
		if (!done.ok) throw new Error(done.problem);
		await drain(w.db, w.at(1), claude({ answer: label('c1', 'other') }).deps);
		const shown = await checksShown(w.db, w.ben, w.s.id, 'claude');
		expect(shown.ok && shown.changes[0]?.status).toBe(STATUS.tooLarge);
		expect(STATUS.tooLarge).toContain('Split it into smaller changes');
	});
});
