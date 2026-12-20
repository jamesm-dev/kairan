/**
 * TSK-F61FD0 / TSK-FD6E81 the worker and the rest of the system act at once: a step taken out of a change at
 * the same revision, a second check for one change, a change that goes official while it is read, a write
 * that fails half way, a lease that is taken over, and the paid calls around one check.
 */
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRACTICE_CHECKER_LABEL } from '#lib/clashes.ts';
import {
	checkEntry,
	document,
	event,
	finding,
	foundClash,
	foundClashSide,
	submission,
	suggestion,
	submissionStep
} from '#lib/server/db/schema.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { advanceDocument } from '#lib/server/rounds/index.ts';
import { practiceMediator } from '../mediator/practice.ts';
import { practiceSuggester, type Suggester } from '../mediator/suggest.ts';
import type { CheckInput, CheckResult, Mediator } from '../mediator/mediator.ts';
import { enqueueCheck, enqueueJob } from './line.ts';
import { ONBOARDING, practiceDeps, world, type World } from './world.fixture.ts';
import { drain, KEY_WAIT_MS, MOST_WORDING } from './worker.ts';

afterEach(() => vi.restoreAllMocks());

const TWO_STEPS = ONBOARDING.replace('day 1', 'day 3').replace(
	'Count the till',
	'Count the till twice'
);
const later = (from: Date, ms: number) => new Date(from.getTime() + ms);

/** A checker that records what it was asked, may do something while it "thinks", and answers as practice. */
function spy(
	during?: (n: number) => Promise<void>,
	answer?: (i: CheckInput) => Promise<CheckResult>
) {
	const asked: CheckInput[] = [];
	const mediator: Mediator = {
		usage: () => ({ tokensIn: 0, tokensOut: 0 }),
		check: async (input) => {
			asked.push(structuredClone(input));
			await during?.(asked.length);
			return answer ? answer(input) : practiceMediator().check(input);
		}
	};
	return { asked, deps: practiceDeps({ mediator: () => mediator }) };
}
const entries = (w: World) => w.entries();
const written = async (w: World) => ({
	findings: await w.db.$count(finding),
	clashes: await w.db.$count(foundClash),
	sides: await w.db.$count(foundClashSide),
	checkerEvents: (await w.events()).filter((e) => e.actorLabel === PRACTICE_CHECKER_LABEL).length
});
const NOTHING = { findings: 0, clashes: 0, sides: 0, checkerEvents: 0 };

describe('a step taken out of a change at the same revision', () => {
	const take = (w: World, id: string) =>
		w.db
			.delete(submissionStep)
			.where(and(eq(submissionStep.submissionId, id), eq(submissionStep.place, 1)));

	it('is not checked at all when it was taken out before the call', async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, TWO_STEPS, 'Two.', w.at(1));
			const change = await w.only(w.s);
			await take(w, change.id);
			const { asked, deps } = spy();
			expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, done: 0 });
			expect(asked).toEqual([]);
			expect((await entries(w))[0]).toMatchObject({ status: 'done', checker: null, changes: null });
			expect(await written(w)).toEqual(NOTHING);
		} finally {
			await w.opened.close();
		}
	});

	it('writes nothing when it was taken out while the checker was thinking, and keeps what the call cost', async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, TWO_STEPS, 'Two.', w.at(1));
			const change = await w.only(w.s);
			const [first] = await entries(w);
			// What the settling of a clash does: a step goes, and a fresh check of the rest is queued.
			const { asked, deps } = spy(
				async () => {
					await take(w, change.id);
					await w.db.transaction(async (tx) => {
						await enqueueCheck(tx, {
							documentId: w.s.id,
							organizationId: w.s.orgId,
							submissionId: change.id,
							revision: change.revision,
							changes: first!.changes as never,
							now: w.at(2)
						});
					});
				},
				(input) =>
					Promise.resolve({
						contradictions: [],
						labels: Object.fromEntries(input.changes.map((c) => [c.id, 'wording' as const])),
						misquoted: 0,
						model: 'fake-model',
						tokensIn: 7,
						tokensOut: 5,
						ms: 3
					})
			);
			expect(await drain(w.db, w.at(1), deps)).toMatchObject({ taken: 1, done: 0, failed: 0 });
			expect(asked).toHaveLength(1);
			const [old, fresh] = (await entries(w)).sort(
				(x, y) => x.enqueuedAt.getTime() - y.enqueuedAt.getTime()
			);
			// The call was made, so what it cost stays on the entry: the pace count and the bill stay right.
			expect(old).toMatchObject({
				status: 'done',
				changes: null,
				checker: 'practice',
				paidBy: null,
				model: 'fake-model'
			});
			// What the call reported (7 in, 5 out) plus what the practice suggester records for the wording it
			// was asked for (ADR-0040 rule 3): never less than what was reported.
			// What the call reported (7 in, 5 out) plus what the practice suggester recorded for the wording it was
			// asked for (about four characters a token, ADR-0040 rule 3).
			expect(old).toMatchObject({ tokensIn: 22, tokensOut: 21 });
			expect(fresh).toMatchObject({ status: 'waiting', kind: 'check' });
			expect(await written(w)).toEqual(NOTHING);
		} finally {
			await w.opened.close();
		}
	});
});

describe('one check for a change', () => {
	it('runs only the newest of several unfinished entries, and finishes the older ones quietly', async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, TWO_STEPS, 'Two.', w.at(1));
			const change = await w.only(w.s);
			const [first] = await entries(w);
			await w.db.transaction(async (tx) => {
				await enqueueCheck(tx, {
					documentId: w.s.id,
					organizationId: w.s.orgId,
					submissionId: change.id,
					revision: change.revision,
					changes: first!.changes as never,
					now: w.at(2)
				});
			});
			const { asked, deps } = spy();
			expect(await drain(w.db, w.at(3), { ...deps, batch: 5 })).toMatchObject({ done: 1 });
			expect(asked).toHaveLength(1);
			const after = (await entries(w)).sort(
				(a, b) => a.enqueuedAt.getTime() - b.enqueuedAt.getTime()
			);
			expect(after[0]).toMatchObject({ status: 'done', checker: null, changes: null });
			expect(after[1]).toMatchObject({ status: 'done', checker: 'practice' });
		} finally {
			await w.opened.close();
		}
	});
});

describe('the other side goes official while the checker thinks', () => {
	it('puts the entry back, uses no try, and opens no clash under an id that was made up', async () => {
		const w = await world();
		try {
			const base =
				'Hand over the laptop on day 1\n2. Give the badge on the first morning\n3. Count the till\n';
			await w.submit(
				w.s,
				w.ben,
				`1. ${base}4. Send the weekly report by Tuesday\n`,
				'Earlier.',
				w.at(1)
			);
			await w.submit(
				w.s,
				w.cat,
				`1. ${base}4. Send the weekly report by Thursday\n`,
				'Later.',
				w.at(2)
			);
			const [ana, bob] = await w.changes(w.s);
			// Only the later change is checked: the earlier one's entry is done already.
			await w.db
				.update(checkEntry)
				.set({ status: 'done', changes: null, finishedAt: w.at(1) })
				.where(eq(checkEntry.submissionId, ana!.id));
			const { deps } = spy(async () => {
				await w.db.update(submission).set({ status: 'agreed' }).where(eq(submission.id, ana!.id));
			});
			await drain(w.db, w.at(3), deps);
			const [entry] = (await entries(w)).filter((e) => e.submissionId === bob!.id);
			expect(entry).toMatchObject({ status: 'waiting', tries: 0 });
			// The call was made: what it cost stays on the waiting entry, which is still not done.
			expect(entry!.model).not.toBeNull();
			expect(entry!.finishedAt).toBeNull();
			expect(await written(w)).toEqual(NOTHING);
		} finally {
			await w.opened.close();
		}
	});
});

describe('the reason that is relayed', () => {
	it('is the revised change’s new reason, as the page shows it', async () => {
		const w = await world();
		try {
			const base =
				'Hand over the laptop on day 1\n2. Give the badge on the first morning\n3. Count the till\n';
			await w.submit(
				w.s,
				w.ben,
				`1. ${base}4. Send the weekly report by Tuesday\n`,
				'First reason.',
				w.at(1)
			);
			await w.submit(
				w.s,
				w.cat,
				`1. ${base}4. Send the weekly report by Thursday\n`,
				'Later.',
				w.at(2)
			);
			const [ana, bob] = await w.changes(w.s);
			await w.db
				.update(submission)
				.set({ revisionReason: 'Revised reason.' })
				.where(eq(submission.id, ana!.id));
			await w.db
				.update(checkEntry)
				.set({ status: 'done', changes: null, finishedAt: w.at(1) })
				.where(eq(checkEntry.submissionId, ana!.id));
			const { asked, deps } = spy();
			await drain(w.db, w.at(3), deps);
			expect(asked).toHaveLength(1);
			expect(asked[0]!.changes.some((c) => c.reason === 'Revised reason.')).toBe(true);
			const told = (await w.events()).filter((e) => e.type === 'clash.asked');
			expect(told.some((e) => e.reason === 'Revised reason.')).toBe(true);
			expect(told.some((e) => e.reason === 'First reason.')).toBe(false);
			void bob;
		} finally {
			await w.opened.close();
		}
	});
});

describe('a change that goes official while it is read', () => {
	it('puts the entry back with no try used, and reads it again as an official change', async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, ONBOARDING.replace('day 1', 'day 3'), 'Why.', w.at(1));
			const change = await w.only(w.s);
			const { asked, deps } = spy(async (n) => {
				// Its round goes out and nobody objects, during the first call only.
				if (n === 1) await advanceDocument(w.db, w.s.id, w.at(24 * 5));
			});
			const now = w.at(24 * 5);
			expect(await drain(w.db, now, deps)).toMatchObject({
				taken: 1,
				done: 0,
				failed: 0,
				retried: 0
			});
			expect((await entries(w))[0]).toMatchObject({ status: 'waiting', tries: 0, error: null });
			expect(await written(w)).toEqual(NOTHING);
			expect(await drain(w.db, now, deps)).toMatchObject({ failed: 0, retried: 0 });
			expect(asked).toHaveLength(2);
			expect((await entries(w))[0]).toMatchObject({ status: 'done', checker: 'practice' });
			const [clash] = await w.db.select().from(foundClash);
			// The finding still opens the clash afterwards, with the change's own author as its side.
			expect(clash).toMatchObject({ submissionId: change.id, status: 'open' });
		} finally {
			await w.opened.close();
		}
	});
});

describe('all or nothing', () => {
	it('a write that fails after everything was written leaves nothing, and the entry is tried again', async () => {
		const w = await world();
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			await w.submit(w.s, w.ben, ONBOARDING.replace('day 1', 'day 3'), 'Why.', w.at(1));
			const real = w.db.transaction.bind(w.db);
			let n = 0;
			vi.spyOn(w.db, 'transaction').mockImplementation(((run: never, config: never) => {
				n += 1;
				// The first is the line taking its entry; the second is the write of the result.
				if (n !== 2) return real(run, config);
				return real(async (tx) => {
					await (run as (t: typeof tx) => Promise<unknown>)(tx);
					throw new Error('the database fell over');
				}, config);
			}) as never);
			expect(await drain(w.db, w.at(1), practiceDeps())).toMatchObject({
				taken: 1,
				retried: 1,
				done: 0
			});
			expect(n).toBeGreaterThanOrEqual(2);
			expect(await written(w)).toEqual(NOTHING);
			expect(await w.db.$count(suggestion)).toBe(0);
			expect((await entries(w))[0]).toMatchObject({
				status: 'waiting',
				tries: 1,
				error: 'checker_failed'
			});
			expect((await entries(w))[0]!.changes).not.toBeNull();
			expect(JSON.stringify(log.mock.calls)).not.toContain('fell over');
		} finally {
			await w.opened.close();
		}
	});
});

describe('the lease', () => {
	it('is renewed before the slow phases, and a worker that lost the entry writes nothing', async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, ONBOARDING.replace('day 1', 'day 3'), 'Why.', w.at(1));
			const now = w.at(1);
			let inCall: Date | null = null;
			const held = spy(async () => {
				inCall = (await entries(w))[0]!.takenUntil;
			});
			await drain(w.db, now, { ...held.deps, leaseMs: 1_000 });
			// Renewed before the call: already later than the first lease, which is now and one lease.
			expect(inCall!.getTime()).toBeGreaterThan(now.getTime() + 1_000);
			const [done] = await entries(w);
			expect(done).toMatchObject({ status: 'done' });
			// Renewed: held for at least a lease from the drain's own time, and by how long it ran.
			expect(done!.takenUntil!.getTime()).toBeGreaterThanOrEqual(now.getTime() + 1_000);

			const w2 = await world();
			try {
				await w2.submit(w2.s, w2.ben, ONBOARDING.replace('day 1', 'day 3'), 'Why.', w2.at(1));
				const other = later(w2.at(1), 9_000_000);
				const s = spy(async () => {
					// Another worker took the entry over while this one was thinking.
					await w2.db.update(checkEntry).set({ takenUntil: other });
				});
				expect(await drain(w2.db, w2.at(1), s.deps)).toMatchObject({
					done: 0,
					failed: 0,
					retried: 0
				});
				expect(await written(w2)).toEqual(NOTHING);
				expect((await entries(w2))[0]).toMatchObject({ status: 'taken', takenUntil: other });
			} finally {
				await w2.opened.close();
			}
		} finally {
			await w.opened.close();
		}
	});
});

describe('the paid calls around one check', () => {
	it('makes at most ten wording calls, all at once', async () => {
		const w = await world();
		try {
			const lines = (minutes: number) =>
				Array.from(
					{ length: 12 },
					(_, i) => `${i + 1}. check zone ${i + 1} every ${minutes} minutes\n`
				).join('');
			const made = await createDocument(
				w.db,
				w.s.owner,
				{ title: 'Zones', text: lines(5), departmentIds: [] },
				w.at(-90)
			);
			if (!made.ok) throw new Error(made.problem);
			const doc = { ...w.s, id: made.id };
			await w.submit(doc, w.ben, lines(6), 'More time.', w.at(1));
			let calls = 0;
			let flying = 0;
			let most = 0;
			const tidy = practiceSuggester();
			const suggester = (): Suggester => ({
				...tidy,
				wording: async (text, context) => {
					calls += 1;
					flying += 1;
					most = Math.max(most, flying);
					// Every call waits until all the others have been asked, which only happens if they overlap.
					await new Promise((r) => setTimeout(r, 30));
					flying -= 1;
					return tidy.wording(text, context);
				}
			});
			const allWording = (input: CheckInput): Promise<CheckResult> =>
				Promise.resolve({
					contradictions: [],
					labels: Object.fromEntries(input.changes.map((c) => [c.id, 'wording' as const])),
					misquoted: 0,
					model: 'kairan-practice',
					tokensIn: 0,
					tokensOut: 0,
					ms: 1
				});
			const { deps } = spy(undefined, allWording);
			await drain(w.db, w.at(1), { ...deps, suggester });
			expect(calls).toBe(MOST_WORDING);
			expect(most).toBeGreaterThan(1);
			expect(await w.db.$count(suggestion)).toBe(MOST_WORDING);
		} finally {
			await w.opened.close();
		}
	});

	it('ends a check that waits on a key error for a week, and clears its text', async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, ONBOARDING.replace('day 1', 'day 3'), 'Why.', w.at(1));
			const bad = Object.assign(new Error('no'), { status: 401 });
			const { deps } = spy(() => Promise.reject(bad));
			await drain(w.db, w.at(2), deps);
			expect((await entries(w))[0]).toMatchObject({
				status: 'waiting',
				tries: 0,
				error: 'key_or_credit'
			});
			const week = 7 * 24 * 60 * 60 * 1000;
			await drain(w.db, later(w.at(2), KEY_WAIT_MS), deps);
			expect((await entries(w))[0]).toMatchObject({ status: 'waiting' });
			await drain(w.db, later(w.at(1), week), deps);
			expect((await entries(w))[0]).toMatchObject({
				status: 'failed',
				error: 'key_or_credit',
				changes: null
			});
		} finally {
			await w.opened.close();
		}
	});
});

describe('a pass', () => {
	it('is finished without a call when the document has moved on from the version it was made for', async () => {
		const w = await world();
		try {
			await w.db.update(document).set({ version: 3 }).where(eq(document.id, w.s.id));
			await w.db.transaction(async (tx) => {
				await enqueueJob(tx, {
					kind: 'pass',
					documentId: w.s.id,
					organizationId: w.s.orgId,
					revision: 1,
					now: w.at(1)
				});
			});
			await drain(w.db, w.at(1), practiceDeps());
			expect((await entries(w))[0]).toMatchObject({ status: 'done', checker: null });
			expect(await w.db.$count(suggestion)).toBe(0);
		} finally {
			await w.opened.close();
		}
	});

	it('keeps a row only when it is one block of the step’s own kind and of a sane length', async () => {
		const w = await world();
		try {
			const lines = await w.lines();
			await w.db.transaction(async (tx) => {
				await enqueueJob(tx, {
					kind: 'pass',
					documentId: w.s.id,
					organizationId: w.s.orgId,
					revision: 1,
					now: w.at(1)
				});
			});
			const odd: Suggester = {
				...practiceSuggester(),
				pass: () =>
					Promise.resolve([
						{ id: lines[0]!.id, text: '1. Hand over the laptop.\n\n# And a heading\n' },
						{ id: lines[1]!.id, text: `2. ${'long '.repeat(2_000)}\n` },
						{ id: lines[2]!.id, text: '3. Count the till.\n' }
					])
			};
			await drain(w.db, w.at(1), practiceDeps({ suggester: () => odd }));
			const rows = await w.db.select().from(suggestion);
			expect(rows.map((r) => [r.kind, r.sectionId, r.seen, r.text, r.baseVersion])).toEqual([
				['pass', lines[2]!.id, '3. Count the till\n', '3. Count the till.\n', 1]
			]);
			expect(await w.db.$count(event, eq(event.type, 'suggestion.offered'))).toBe(1);
		} finally {
			await w.opened.close();
		}
	});
});
