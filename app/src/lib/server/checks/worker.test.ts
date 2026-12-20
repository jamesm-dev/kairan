/**
 * TSK-F61FD0 the worker takes the waiting line and writes what the checker finds, TSK-FD6E81 it retries and
 * gives up in the open, TSK-357611 it stores what the checker threw away, TSK-43A28F it asks the last editor
 * of an official line, TSK-8CC4BB it relays each side's words and reason apart, and the jobs half of
 * TSK-DD3D4E, TSK-EBF8FD and TSK-E37F0A: wording, combined versions and a pass over the steps.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { CLAUDE_CHECKER_LABEL, MAX_TRIES, PRACTICE_CHECKER_LABEL } from '#lib/clashes.ts';
import {
	checkEntry,
	document,
	event,
	finding,
	foundClash,
	foundClashSide,
	section,
	submission,
	submissionStep,
	suggestion
} from '#lib/server/db/schema.ts';
import { advanceDocument, openAsDraft, takeBack } from '#lib/server/rounds/index.ts';
import { setTeamKey } from '#lib/server/team/key.ts';
import { PRACTICE_MODEL, practiceMediator } from '../mediator/practice.ts';
import type { CheckInput, CheckResult, Mediator } from '../mediator/mediator.ts';
import { enqueueCheck, enqueueJob } from './line.ts';
import { DAY_3, LOCK, practiceDeps, world, type World } from './world.fixture.ts';
import { drain, drainAll, KEY_WAIT_MS, LEASE_MS, type Deps } from './worker.ts';

let w: World;
beforeAll(async () => {
	w = await world();
});
afterAll(() => w.opened.close());
afterEach(() => vi.restoreAllMocks());

const MIN = 60 * 1000;
const later = (from: Date, ms: number) => new Date(from.getTime() + ms);
const entryOf = async (submissionId: string, world: World = w, revision?: number) =>
	(await world.db.select().from(checkEntry).where(eq(checkEntry.submissionId, submissionId)))
		.filter((e) => revision === undefined || e.revision === revision)
		.sort((a, b) => a.enqueuedAt.getTime() - b.enqueuedAt.getTime())
		.at(-1)!;
const submitted = async (who: string, text: string, reason: string, now: Date, doc = w.s) => {
	const done = await w.submit(doc, who, text, reason, now);
	if (!done.ok) throw new Error(done.problem);
	return await w.only(doc);
};
/** A checker that records what it was asked and answers like the practice one, or as told. */
const spy = (answer?: (input: CheckInput) => Promise<CheckResult>) => {
	const asked: CheckInput[] = [];
	const mediator: Mediator = {
		usage: () => ({ tokensIn: 0, tokensOut: 0 }),
		check: (input) => {
			asked.push(structuredClone(input));
			return answer ? answer(input) : practiceMediator().check(input);
		}
	};
	return { asked, deps: practiceDeps({ mediator: () => mediator }) };
};
const clashesOf = (submissionId: string, world: World = w) =>
	world.db.select().from(foundClash).where(eq(foundClash.submissionId, submissionId));
const sidesOf = (clashId: string, world: World = w) =>
	world.db.select().from(foundClashSide).where(eq(foundClashSide.clashId, clashId));
const eventsOf = (submissionId: string | null, type?: string, world: World = w) =>
	world
		.events()
		.then((all) =>
			all.filter((e) => e.submissionId === submissionId && (type === undefined || e.type === type))
		);

describe('TSK-F61FD0 a check finds a clash with an official line', () => {
	it('stores it with both sides, marked practice, asks both people and finishes the entry', async () => {
		const now = w.at(1);
		const change = await submitted(w.ben, DAY_3, 'IT needs two days to set it up.', now);
		const before = await entryOf(change.id);
		expect(before).toMatchObject({ status: 'waiting', kind: 'check' });

		const result = await drain(w.db, now, practiceDeps());
		expect(result).toMatchObject({ taken: 1, done: 1, failed: 0, retried: 0 });

		const done = await entryOf(change.id);
		expect(done).toMatchObject({
			status: 'done',
			checker: 'practice',
			model: PRACTICE_MODEL,
			// The practice checker records what a Claude check of the same text would use (ADR-0040 rule 3).
			tokensIn: 48,
			tokensOut: 100,
			misquoted: 0,
			paidBy: null,
			changes: null,
			error: null
		});
		expect(done.finishedAt).toEqual(now);

		const steps = await w.db
			.select()
			.from(submissionStep)
			.where(eq(submissionStep.submissionId, change.id));
		const [clash, ...more] = await clashesOf(change.id);
		expect(more).toEqual([]);
		const [line] = (await w.lines()).filter((l) => l.text.startsWith('1. Hand over'));
		expect(clash).toMatchObject({
			status: 'open',
			practice: true,
			revision: change.revision,
			// The step comes from the change's own step, never from the checker's word for it.
			sectionId: steps[0]!.sectionId,
			text: '1. Hand over the laptop on day 3\n',
			quote: 'day 3',
			otherSubmissionId: null,
			otherSectionId: line!.id,
			otherText: '1. Hand over the laptop on day 1\n',
			otherQuote: 'day 1'
		});
		expect(clash!.why.length).toBeGreaterThan(0);

		// Both sides, always: the author, and the official line's last editor, the team's owner.
		const sides = await sidesOf(clash!.id);
		expect(sides.map((s) => [s.role, s.accountId, s.answer]).sort()).toEqual(
			[
				['change', w.ben, null],
				['other', w.s.owner, null]
			].sort()
		);

		const [found] = await w.db.select().from(finding).where(eq(finding.submissionId, change.id));
		expect(found).toMatchObject({
			label: 'contradiction',
			practice: true,
			checkId: done.id,
			sectionId: steps[0]!.sectionId
		});
	});

	it('records it under the checker’s own label, with the two messages in three separate columns', async () => {
		const [change] = await w.changes(w.s);
		const all = await w.events();
		const checkerEvents = all.filter((e) => e.actorLabel === PRACTICE_CHECKER_LABEL);
		expect(checkerEvents.map((e) => e.type)).toEqual([
			'change.checked',
			'clash.found',
			'clash.asked',
			'clash.asked'
		]);
		expect(checkerEvents.every((e) => !e.viaAgent && e.place === null)).toBe(true);
		const [clash] = await clashesOf(change!.id);
		const asked = checkerEvents.filter((e) => e.type === 'clash.asked');
		// Ben is told what the official line says, and that a line has no reason.
		expect(asked[0]).toMatchObject({
			submissionId: change!.id,
			sectionId: clash!.sectionId,
			before: clash!.otherText,
			reason: null,
			after: clash!.why
		});
		// The line's last editor is told what Ben wrote and why he wrote it: words and reason apart.
		expect(asked[1]).toMatchObject({
			submissionId: null,
			sectionId: clash!.otherSectionId,
			before: clash!.text,
			reason: 'IT needs two days to set it up.',
			after: clash!.why
		});
		expect(checkerEvents[0]).toMatchObject({ submissionId: change!.id, after: 'practice' });
		// Nothing was written as a person: no event of the checker's kind has any other actor.
		const kinds = ['change.checked', 'clash.found', 'clash.asked', 'suggestion.offered'];
		expect(
			all
				.filter((e) => kinds.includes(e.type))
				.every((e) => e.actorLabel === PRACTICE_CHECKER_LABEL)
		).toBe(true);
	});

	it('is not asked twice: a finished entry is never taken again', async () => {
		expect(await drain(w.db, w.at(2), practiceDeps())).toMatchObject({ taken: 0 });
	});
});

describe('TSK-43A28F who is asked about an official line', () => {
	it('is its newest editor by label; nobody when they have left; never the author twice', async () => {
		const world2 = await import('./world.fixture.ts').then((m) => m.world());
		try {
			const lineId = (await world2.lines())[0]!.id;
			const base = {
				documentId: world2.s.id,
				organizationId: world2.s.orgId,
				sectionId: lineId,
				viaAgent: false,
				reason: 'x'
			};
			const catLabel = await world2.labelOf(world2.cat);
			await world2.db.insert(event).values([
				{
					...base,
					type: 'section.edited',
					actorLabel: catLabel,
					at: world2.at(-50),
					before: 'a',
					after: 'b'
				}
			]);
			const one = await world2.submit(world2.s, world2.ben, DAY_3, 'First.', world2.at(1));
			expect(one.ok).toBe(true);
			const c1 = await world2.only(world2.s);
			await drain(world2.db, world2.at(1), practiceDeps());
			const [k1] = await world2.db
				.select()
				.from(foundClash)
				.where(eq(foundClash.submissionId, c1.id));
			const s1 = await world2.db
				.select()
				.from(foundClashSide)
				.where(eq(foundClashSide.clashId, k1!.id));
			expect(s1.find((s) => s.role === 'other')!.accountId).toBe(world2.cat);

			// Someone no longer in the team: nobody can answer for the line.
			await world2.db.insert(event).values({
				...base,
				type: 'section.edited',
				actorLabel: 'Someone Gone',
				at: world2.at(0),
				before: 'b',
				after: 'c'
			});
			const two = await world2.submit(
				world2.s,
				world2.cat,
				DAY_3.replace('Hand over', 'Send over'),
				'Second.',
				world2.at(2)
			);
			expect(two.ok).toBe(true);
			const c2 = (await world2.changes(world2.s)).findLast((c) => c.accountId === world2.cat)!;
			await drain(world2.db, world2.at(2), practiceDeps());
			const [k2] = await world2.db
				.select()
				.from(foundClash)
				.where(eq(foundClash.submissionId, c2.id));
			const s2 = await world2.db
				.select()
				.from(foundClashSide)
				.where(eq(foundClashSide.clashId, k2!.id));
			// Always both sides stored; the second one has nobody.
			expect(s2.map((s) => [s.role, s.accountId])).toEqual(
				expect.arrayContaining([
					['change', world2.cat],
					['other', null]
				])
			);
			const asked = (await world2.events()).filter(
				(e) =>
					e.type === 'clash.asked' &&
					e.after === k2!.why &&
					e.at.getTime() === world2.at(2).getTime()
			);
			// Only the one person who can answer is asked.
			expect(asked).toHaveLength(1);
			expect(asked[0]!.submissionId).toBe(c2.id);
		} finally {
			await world2.opened.close();
		}
	});

	it('is the one person left when the author wrote the line last: nobody else is asked', async () => {
		const world3 = await import('./world.fixture.ts').then((m) => m.world());
		try {
			await world3.submit(world3.s, world3.ben, DAY_3, 'Mine.', world3.at(1));
			const lineId = (await world3.lines())[0]!.id;
			await world3.db.insert(event).values({
				documentId: world3.s.id,
				organizationId: world3.s.orgId,
				sectionId: lineId,
				type: 'section.edited',
				actorLabel: await world3.labelOf(world3.ben),
				viaAgent: false,
				at: world3.at(0),
				before: 'a',
				after: 'b'
			});
			await drain(world3.db, world3.at(1), practiceDeps());
			const [clash] = await world3.db.select().from(foundClash);
			const sides = await world3.db
				.select()
				.from(foundClashSide)
				.where(eq(foundClashSide.clashId, clash!.id));
			expect(sides.map((s) => [s.role, s.accountId]).sort()).toEqual(
				[
					['change', world3.ben],
					['other', null]
				].sort()
			);
		} finally {
			await world3.opened.close();
		}
	});
});

describe('a check against another waiting change', () => {
	it('opens a found clash with that change’s author as the other side, and relays its reason', async () => {
		const w2 = await world();
		try {
			const report = (day: string) =>
				`1. Send the report by Friday\n2. Count the till\n3. Lock the door\n4. Send the weekly report by ${day}\n`;
			// Two people add the same kind of step, one wanting Tuesday, the other Wednesday.
			const first = await w2.db
				.update(document)
				.set({ title: 'Onboarding' })
				.where(eq(document.id, w2.s.id));
			expect(first).toBeDefined();
			const ana = await w2.submit(
				w2.s,
				w2.ben,
				'1. Hand over the laptop on day 1\n2. Give the badge on the first morning\n3. Count the till\n4. Send the weekly report by Tuesday\n',
				'Ana wants it earlier.',
				w2.at(1)
			);
			expect(ana.ok).toBe(true);
			const bob = await w2.submit(
				w2.s,
				w2.cat,
				'1. Hand over the laptop on day 1\n2. Give the badge on the first morning\n3. Count the till\n4. Send the weekly report by Thursday\n',
				'Bob needs more time.',
				w2.at(2)
			);
			expect(bob.ok).toBe(true);
			const [a, b] = await w2.changes(w2.s);
			void report;
			await drain(w2.db, w2.at(3), practiceDeps({ batch: 5 }));
			const found = await w2.db.select().from(foundClash).where(eq(foundClash.documentId, w2.s.id));
			const across = found.filter((f) => f.otherSubmissionId !== null);
			expect(across.length).toBeGreaterThan(0);
			const mine = across.find((f) => f.submissionId === b!.id)!;
			expect(mine).toMatchObject({ otherSubmissionId: a!.id });
			const sides = await sidesOf(mine.id, w2);
			expect(sides.map((s) => [s.role, s.accountId]).sort()).toEqual(
				[
					['change', w2.cat],
					['other', w2.ben]
				].sort()
			);
			// Bob is told Ana's words and her reason, apart; Ana is told Bob's.
			const asked = (await w2.events()).filter(
				(e) => e.type === 'clash.asked' && e.after === mine.why && e.sectionId !== null
			);
			const toBob = asked.find((e) => e.submissionId === b!.id);
			expect(toBob).toMatchObject({ before: mine.otherText, reason: 'Ana wants it earlier.' });
			const toAna = asked.find((e) => e.submissionId === a!.id);
			expect(toAna).toMatchObject({ before: mine.text, reason: 'Bob needs more time.' });
		} finally {
			await w2.opened.close();
		}
	});

	it('opens none for a pair a same-step clash already covers', async () => {
		const w2 = await world();
		try {
			const edit = (day: string) =>
				`1. Hand over the laptop on day ${day}\n2. Give the badge on the first morning\n3. Count the till\n`;
			await w2.submit(w2.s, w2.ben, edit('2'), 'Two.', w2.at(1));
			await w2.submit(w2.s, w2.cat, edit('3'), 'Three.', w2.at(2));
			const [a, b] = await w2.changes(w2.s);
			await drain(w2.db, w2.at(3), practiceDeps({ batch: 5 }));
			expect((await w2.entries()).every((e) => e.status === 'done')).toBe(true);
			const found = await w2.db.select().from(foundClash).where(eq(foundClash.documentId, w2.s.id));
			// Edits of one step are a same-step clash (ADR-0020); the checker adds nothing between them.
			expect(found.filter((f) => f.otherSubmissionId !== null)).toEqual([]);
			expect([a, b].every(Boolean)).toBe(true);
		} finally {
			await w2.opened.close();
		}
	});
});

describe('a check that no longer matters is finished without a call', () => {
	it('when the change was revised, or went back, since', async () => {
		const w2 = await world();
		try {
			const { asked, deps } = spy();
			const who = w2.ben;
			await w2.submit(w2.s, who, DAY_3, 'First.', w2.at(1));
			const first = await w2.only(w2.s);
			expect(await openAsDraft(w2.db, who, w2.s.id, first.id, w2.at(2))).toEqual({ ok: true });
			await w2.submit(w2.s, who, DAY_3.replace('day 3', 'day 4'), 'Second.', w2.at(3));
			const entries = (await w2.entries()).sort((a, b) => a.revision! - b.revision!);
			expect(entries.map((e) => e.revision)).toEqual([1, 2]);
			await drain(w2.db, w2.at(4), { ...deps, batch: 5 });
			// Only the revision that still stands was asked about.
			expect(asked).toHaveLength(1);
			expect(asked[0]!.changes[0]!.after).toContain('day 4');
			const after = (await w2.entries()).sort((a, b) => a.revision! - b.revision!);
			expect(after[0]).toMatchObject({ status: 'done', checker: null, model: null, changes: null });
			expect(after[1]).toMatchObject({ status: 'done', checker: 'practice' });
			expect(
				(await w2.events()).filter((e) => e.type === 'change.checked').map((e) => e.submissionId)
			).toEqual([first.id]);

			// Taken back: it went back to its author; nothing is asked.
			expect(await takeBack(w2.db, who, w2.s.id, first.id, w2.at(5))).toMatchObject({ ok: true });
			await w2.submit(w2.s, w2.cat, DAY_3.replace('day 3', 'day 5'), 'Cat.', w2.at(6));
			const cat = (await w2.changes(w2.s)).findLast((c) => c.accountId === w2.cat)!;
			await takeBack(w2.db, w2.cat, w2.s.id, cat.id, w2.at(7));
			const before = asked.length;
			await drain(w2.db, w2.at(8), { ...deps, batch: 5 });
			expect(asked).toHaveLength(before);
			expect((await entryOf(cat.id, w2)).status).toBe('done');
		} finally {
			await w2.opened.close();
		}
	});

	it('is checked against the text it replaced when it is official already', async () => {
		const w2 = await world();
		try {
			const { asked, deps } = spy();
			await w2.submit(w2.s, w2.ben, DAY_3, 'Official soon.', w2.at(1));
			const change = await w2.only(w2.s);
			// Its round goes out and nobody objects: it is official before anyone looked at it.
			await advanceDocument(w2.db, w2.s.id, w2.at(24 * 5));
			expect((await w2.changes(w2.s))[0]!.status).toBe('agreed');
			await drain(w2.db, w2.at(24 * 5), deps);
			expect(asked).toHaveLength(1);
			const texts = asked[0]!.document.sections.map((s) => s.text);
			// The step it changed reads as it did before the change, not as it does now.
			expect(texts).toContain('1. Hand over the laptop on day 1\n');
			expect(texts).not.toContain('1. Hand over the laptop on day 3\n');
			expect((await entryOf(change.id, w2)).status).toBe('done');
			// Its clash still opens: the line is unresolved, with its author as the line's editor.
			const [clash] = await clashesOf(change.id, w2);
			expect(clash).toMatchObject({ status: 'open', quote: 'day 3', otherQuote: 'day 1' });
			expect((await sidesOf(clash!.id, w2)).map((x) => x.role).sort()).toEqual(['change', 'other']);
		} finally {
			await w2.opened.close();
		}
	});
});

describe('TSK-FD6E81 failures are tried again, in the open, and finally left as they are', () => {
	const change = async (w2: World, doc = w2.s) => {
		await w2.submit(doc, w2.ben, DAY_3, 'Why.', w2.at(1));
		return await w2.only(doc);
	};
	const boom = (text: string) => spy(() => Promise.reject(new Error(`could not read: ${text}`)));

	it('puts it back with one more try and a later time, and stores a short fixed code only', async () => {
		const w2 = await world();
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const c = await change(w2);
			const secretWords = 'Hand over the laptop on day 3';
			const { deps } = boom(secretWords);
			const now = w2.at(1);
			expect(await drain(w2.db, now, deps)).toMatchObject({ taken: 1, retried: 1, done: 0 });
			expect(await entryOf(c.id, w2)).toMatchObject({
				status: 'waiting',
				tries: 1,
				notBefore: later(now, MIN),
				error: 'checker_failed'
			});
			// Not yet due.
			expect(await drain(w2.db, later(now, MIN - 1), deps)).toMatchObject({ taken: 0 });
			// 1, 2, 4, then 8 minutes after the first four.
			const waits = [MIN * 2, MIN * 4, MIN * 8];
			let t = later(now, MIN);
			for (const [i, wait] of waits.entries()) {
				await drain(w2.db, t, deps);
				expect(await entryOf(c.id, w2)).toMatchObject({
					status: 'waiting',
					tries: i + 2,
					notBefore: later(t, wait)
				});
				t = later(t, wait);
			}
			await drain(w2.db, t, deps);
			const failed = await entryOf(c.id, w2);
			expect(failed).toMatchObject({ status: 'failed', tries: MAX_TRIES, changes: null });
			expect(failed.error).toBe('checker_failed');
			expect(failed.finishedAt).toEqual(t);
			// Left alone: never taken again.
			expect(await drain(w2.db, later(t, 24 * 60 * MIN), deps)).toMatchObject({ taken: 0 });
			// Nothing of the document, and nothing of the error, was kept or logged.
			const kept = JSON.stringify(await w2.db.select().from(checkEntry));
			expect(kept).not.toContain('laptop');
			expect(JSON.stringify(log.mock.calls)).not.toContain('laptop');
			expect(await w2.db.$count(foundClash)).toBe(0);
			expect((await w2.events()).filter((e) => e.actorLabel === PRACTICE_CHECKER_LABEL)).toEqual(
				[]
			);
		} finally {
			await w2.opened.close();
		}
	});

	it('uses no try for a key or credit error, and waits longer', async () => {
		const w2 = await world();
		try {
			const c = await change(w2);
			const error = Object.assign(new Error('credit balance is too low'), { status: 400 });
			const { deps } = spy(() => Promise.reject(error));
			const now = w2.at(1);
			expect(await drain(w2.db, now, deps)).toMatchObject({ taken: 1, retried: 1 });
			expect(await entryOf(c.id, w2)).toMatchObject({
				status: 'waiting',
				tries: 0,
				notBefore: later(now, KEY_WAIT_MS),
				error: 'key_or_credit'
			});
			for (const status of [401, 403]) {
				const bad = Object.assign(new Error('nope'), { status });
				const t = later(now, KEY_WAIT_MS * status);
				await drain(w2.db, t, spy(() => Promise.reject(bad)).deps);
				expect(await entryOf(c.id, w2)).toMatchObject({ tries: 0, error: 'key_or_credit' });
			}
		} finally {
			await w2.opened.close();
		}
	});

	it('takes over an entry whose worker died, counting it as a try, and gives up after the last', async () => {
		const w2 = await world();
		try {
			const c = await change(w2);
			const now = w2.at(1);
			const dead = (tries: number) =>
				w2.db
					.update(checkEntry)
					.set({ status: 'taken', takenUntil: later(now, LEASE_MS - 1), tries })
					.where(eq(checkEntry.submissionId, c.id));
			await dead(0);
			// Its time is not up: nobody else takes it.
			expect(await drain(w2.db, now, practiceDeps())).toMatchObject({ taken: 0 });
			await drain(w2.db, later(now, LEASE_MS), practiceDeps());
			expect(await entryOf(c.id, w2)).toMatchObject({ status: 'done', tries: 1 });

			await w2.db
				.update(checkEntry)
				.set({ status: 'taken', takenUntil: now, tries: MAX_TRIES - 1, changes: [] })
				.where(eq(checkEntry.submissionId, c.id));
			await drain(w2.db, later(now, 1), practiceDeps());
			expect(await entryOf(c.id, w2)).toMatchObject({
				status: 'failed',
				error: 'gave_up',
				changes: null
			});
		} finally {
			await w2.opened.close();
		}
	});
});

describe('the checker is off', () => {
	it('takes nothing with MEDIATOR=off, or published with no key', async () => {
		const w2 = await world();
		try {
			await w2.submit(w2.s, w2.ben, DAY_3, 'Why.', w2.at(1));
			const { asked, deps } = spy();
			expect(await drain(w2.db, w2.at(2), { ...deps, setting: 'off' })).toMatchObject({ taken: 0 });
			expect(
				await drain(w2.db, w2.at(2), {
					...deps,
					mediator: undefined,
					hosted: true,
					ownerKey: undefined
				})
			).toMatchObject({ taken: 0 });
			expect(asked).toEqual([]);
			expect((await w2.entries())[0]).toMatchObject({ status: 'waiting', tries: 0, checker: null });
			// Phase 1 works as it did: the change still waits and goes on.
			expect((await w2.changes(w2.s))[0]!.status).toBe('waiting');
		} finally {
			await w2.opened.close();
		}
	});
});

/** A client that never reaches the network: it answers with no clash and says which key it was given. */
function fakeClaude() {
	const keys: string[] = [];
	let calls = 0;
	const answer = {
		parsed_output: { contradictions: [], labels: [{ change: 'c1', label: 'addition' }] },
		usage: { input_tokens: 11, output_tokens: 7 },
		model: 'claude-fake',
		stop_reason: 'end_turn'
	};
	const client = (key: string) => {
		keys.push(key);
		return {
			messages: {
				parse: () => {
					calls += 1;
					return Promise.resolve(answer);
				}
			}
		} as unknown as Anthropic;
	};
	return { client, keys, calls: () => calls };
}

describe('TSK-357611 / ADR-0023 the pace and the payer', () => {
	const many = async (w2: World, n: number) => {
		for (let i = 0; i < n; i += 1) {
			const text = DAY_3.replace('Count the till', `Count the till ${i} times`);
			await w2.submit(w2.s, w2.ben, text, `Reason ${i}.`, w2.at(1));
		}
	};

	it('paces Claude checks per payer per minute, counted from the database', async () => {
		const w2 = await world();
		try {
			await many(w2, 5);
			const claude = fakeClaude();
			const deps: Deps = {
				hosted: true,
				lock: null,
				setting: 'claude',
				ownerKey: 'owner-key-for-a-test',
				client: claude.client,
				batch: 5,
				perMinute: 2
			};
			const now = w2.at(2);
			expect(await drain(w2.db, now, deps)).toMatchObject({ taken: 2, done: 2, paced: 3 });
			// The same minute: nothing more, whoever asks, even a second worker with nothing in memory.
			expect(await drain(w2.db, later(now, 30_000), deps)).toMatchObject({ taken: 0, paced: 3 });
			expect(await drain(w2.db, later(now, 61_000), deps)).toMatchObject({ taken: 2, paced: 1 });
			expect(claude.calls()).toBe(4);
			const done = (await w2.entries()).filter((e) => e.status === 'done');
			expect(done.every((e) => e.checker === 'claude' && e.model === 'claude-fake')).toBe(true);
			expect(done.every((e) => e.paidBy === null && e.tokensIn === 11 && e.tokensOut === 7)).toBe(
				true
			);
			// drainAll waits out the pace while there is time, and then finishes the line.
			const slept: number[] = [];
			let clock = later(now, 125_000);
			await drainAll(w2.db, deps, () => clock, {
				budgetMs: 10 * MIN,
				sleep: (ms) => {
					slept.push(ms);
					clock = later(clock, 61_000);
					return Promise.resolve();
				}
			});
			expect((await w2.entries()).every((e) => e.status === 'done')).toBe(true);
		} finally {
			await w2.opened.close();
		}
	});

	it('does not pace the practice checker', async () => {
		const w2 = await world();
		try {
			await many(w2, 4);
			expect(await drain(w2.db, w2.at(2), practiceDeps({ batch: 4, perMinute: 1 }))).toMatchObject({
				taken: 4,
				done: 4,
				paced: 0
			});
		} finally {
			await w2.opened.close();
		}
	});

	it('never uses a team’s saved key while scores.json offers no model, and keeps no key anywhere', async () => {
		const w2 = await world();
		try {
			const teamKey = ['sk', 'ant', 'api03', 'T'.repeat(40)].join('-');
			expect(
				await setTeamKey(w2.db, w2.s.owner, { provider: 'anthropic', key: teamKey }, LOCK, w2.at(0))
			).toEqual({ ok: true });
			await many(w2, 3);
			const claude = fakeClaude();
			const deps: Deps = {
				hosted: true,
				lock: LOCK,
				ownerKey: 'owner-key-for-a-test',
				client: claude.client,
				batch: 5,
				perMinute: 2
			};
			const now = w2.at(2);
			expect(await drain(w2.db, now, deps)).toMatchObject({ taken: 2, paced: 1 });
			// ADR-0040 rule 9: scores.json offers no model today, so only Kairan's own key runs Claude.
			expect(new Set(claude.keys)).toEqual(new Set(['owner-key-for-a-test']));
			const done = (await w2.entries()).filter((e) => e.status === 'done');
			expect(done.every((e) => e.paidBy === null && e.checker === 'claude')).toBe(true);
			const kept = JSON.stringify([
				await w2.db.select().from(checkEntry),
				await w2.events(),
				await w2.db.select().from(finding)
			]);
			expect(kept).not.toContain(teamKey);
			expect(kept).not.toContain('owner-key-for-a-test');
			expect(done[0]!.model).toBe('claude-fake');
			expect((await w2.events()).some((e) => e.actorLabel === CLAUDE_CHECKER_LABEL)).toBe(true);
		} finally {
			await w2.opened.close();
		}
	});

	it('never takes one entry twice, however many workers drain at once', async () => {
		const w2 = await world();
		try {
			await many(w2, 4);
			const { asked, deps } = spy();
			const d = { ...deps, batch: 2 };
			const results = await Promise.all([
				drain(w2.db, w2.at(2), d),
				drain(w2.db, w2.at(2), d),
				drain(w2.db, w2.at(2), d)
			]);
			expect(results.reduce((n, r) => n + r.taken, 0)).toBe(4);
			expect(asked).toHaveLength(4);
			expect((await w2.entries()).every((e) => e.status === 'done')).toBe(true);
		} finally {
			await w2.opened.close();
		}
	});
});

describe('TSK-357611 what the checker threw away is stored', () => {
	it('adds the findings it threw away to those it was told of, and checks again what it returns', async () => {
		const w2 = await world();
		try {
			const c = await (async () => {
				await w2.submit(w2.s, w2.ben, DAY_3, 'Why.', w2.at(1));
				return await w2.only(w2.s);
			})();
			const { deps } = spy(async (input) => {
				const real = await practiceMediator().check(input);
				return {
					...real,
					misquoted: 2,
					tokensIn: 30,
					tokensOut: 12,
					model: 'claude-fake',
					contradictions: [
						...real.contradictions,
						// Words that are nowhere: thrown away here too, and counted.
						{ change: 'c1', other: 's1', changeQuote: 'nowhere', otherQuote: 'day 1', why: 'x' }
					]
				};
			});
			await drain(w2.db, w2.at(1), deps);
			expect(await entryOf(c.id, w2)).toMatchObject({ misquoted: 3, tokensIn: 30, tokensOut: 12 });
			expect(await clashesOf(c.id, w2)).toHaveLength(1);
		} finally {
			await w2.opened.close();
		}
	});
});

describe('TSK-DD3D4E wording, TSK-EBF8FD combined versions, TSK-E37F0A a pass', () => {
	it('offers one suggestion for each step labelled wording, and says so in the record', async () => {
		const w2 = await world();
		try {
			const messy =
				'1. Hand over the laptop on day 1\n2. give  the badge on the first morning\n3. Count the till\n';
			await w2.submit(w2.s, w2.ben, messy, 'Tidier.', w2.at(1));
			const c = await w2.only(w2.s);
			const { deps } = spy(async (input) => ({
				...(await practiceMediator().check(input)),
				labels: { c1: 'wording' }
			}));
			await drain(w2.db, w2.at(1), deps);
			const [step] = await w2.db
				.select()
				.from(submissionStep)
				.where(eq(submissionStep.submissionId, c.id));
			const [found] = await w2.db.select().from(finding).where(eq(finding.submissionId, c.id));
			expect(found).toMatchObject({ label: 'wording', practice: true });
			const rows = await w2.db.select().from(suggestion).where(eq(suggestion.submissionId, c.id));
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({
				kind: 'wording',
				sectionId: step!.sectionId,
				practice: true,
				state: 'offered',
				text: '2. Give the badge on the first morning.\n',
				seen: '2. give  the badge on the first morning\n',
				baseVersion: 1
			});
			const [offered] = await eventsOf(c.id, 'suggestion.offered', w2);
			expect(offered).toMatchObject({
				actorLabel: PRACTICE_CHECKER_LABEL,
				sectionId: step!.sectionId,
				before: '2. give  the badge on the first morning\n',
				after: '2. Give the badge on the first morning.\n'
			});
			// It only advises: the change and the text are as they were.
			expect((await w2.only(w2.s)).status).toBe('waiting');
		} finally {
			await w2.opened.close();
		}
	});

	it('writes a combined version for a clash it found, and for a same-step clash', async () => {
		const w2 = await world();
		try {
			await w2.submit(w2.s, w2.ben, DAY_3, 'Why.', w2.at(1));
			const c = await w2.only(w2.s);
			await drain(w2.db, w2.at(1), practiceDeps());
			const [clash] = await clashesOf(c.id, w2);
			await w2.db.transaction(async (tx) => {
				await enqueueJob(tx, {
					kind: 'combine',
					documentId: w2.s.id,
					organizationId: w2.s.orgId,
					submissionId: c.id,
					revision: c.revision,
					sectionId: clash!.sectionId,
					foundClashId: clash!.id,
					now: w2.at(2)
				});
			});
			expect(await drain(w2.db, w2.at(2), practiceDeps())).toMatchObject({ taken: 1, done: 1 });
			const [combined] = await w2.db
				.select()
				.from(suggestion)
				.where(eq(suggestion.foundClashId, clash!.id));
			expect(combined).toMatchObject({
				kind: 'combined',
				practice: true,
				state: 'offered',
				submissionId: c.id,
				sectionId: clash!.sectionId,
				baseVersion: 1
			});
			expect(combined!.text).toContain('day 3');
			expect(combined!.text).toContain('day 1');
			expect(JSON.parse(combined!.seen!)).toEqual([clash!.text, clash!.otherText]);
			const asked = await eventsOf(c.id, 'suggestion.offered', w2);
			expect(asked.map((e) => e.after)).toContain(combined!.text);

			// A same-step clash has no table: two waiting versions of one step.
			const w3 = await world();
			try {
				const edit = (day: string) => DAY_3.replace('day 3', `day ${day}`);
				await w3.submit(w3.s, w3.ben, edit('2'), 'Two.', w3.at(1));
				await w3.submit(w3.s, w3.cat, edit('3'), 'Three.', w3.at(2));
				const [one] = await w3.changes(w3.s);
				const [stepRow] = await w3.db
					.select()
					.from(submissionStep)
					.where(eq(submissionStep.submissionId, one!.id));
				await w3.db.transaction(async (tx) => {
					await enqueueJob(tx, {
						kind: 'combine',
						documentId: w3.s.id,
						organizationId: w3.s.orgId,
						sectionId: stepRow!.sectionId,
						now: w3.at(3)
					});
				});
				await drain(w3.db, w3.at(3), practiceDeps());
				const [made] = await w3.db.select().from(suggestion);
				expect(made).toMatchObject({ kind: 'combined', foundClashId: null, submissionId: null });
				expect(made!.text).toContain('day 2');
				expect(made!.text).toContain('day 3');
			} finally {
				await w3.opened.close();
			}
		} finally {
			await w2.opened.close();
		}
	});

	it('writes a suggestion for each step of a pass that changes, and none that tidies nothing', async () => {
		const w2 = await world();
		try {
			await w2.db.transaction(async (tx) => {
				await enqueueJob(tx, {
					kind: 'pass',
					documentId: w2.s.id,
					organizationId: w2.s.orgId,
					revision: 1,
					now: w2.at(1)
				});
			});
			await drain(w2.db, w2.at(1), practiceDeps());
			const rows = await w2.db.select().from(suggestion).where(eq(suggestion.documentId, w2.s.id));
			const lines = await w2.lines();
			// "Count the till" lacks its full stop: the one step the pass would tidy.
			expect(rows.map((r) => [r.kind, r.sectionId, r.practice, r.submissionId])).toEqual(
				lines.filter((l) => !/[.!?]\n?$/.test(l.text)).map((l) => ['pass', l.id, true, null])
			);
			expect(rows.every((r) => r.baseVersion === 1 && r.state === 'offered')).toBe(true);
			expect(
				(await w2.entries()).filter((e) => e.kind === 'pass').every((e) => e.status === 'done')
			).toBe(true);
			// Advice only: the document is as it was.
			expect((await w2.lines()).map((l) => l.text)).toEqual(lines.map((l) => l.text));
			const [made] = await w2.db.select().from(document).where(eq(document.id, w2.s.id));
			expect(made!.version).toBe(1);
		} finally {
			await w2.opened.close();
		}
	});
});

describe('TSK-F61FD0 time', () => {
	it('a check of a 50-step change by the practice checker finishes well under 30 seconds', async () => {
		const w2 = await world();
		try {
			const steps = (n: number, minutes: number) =>
				Array.from(
					{ length: n },
					(_, i) => `${i + 1}. Check zone ${i + 1} every ${minutes} minutes\n`
				).join('');
			const made = await w2.db.update(document).set({ version: 1 }).where(eq(document.id, w2.s.id));
			expect(made).toBeDefined();
			// A fresh 50-step document.
			const { createDocument } = await import('#lib/server/editor/index.ts');
			const big = await createDocument(
				w2.db,
				w2.s.owner,
				{ title: 'Fifty', text: steps(50, 5), departmentIds: [] },
				w2.at(-90)
			);
			if (!big.ok) throw new Error(big.problem);
			const doc = { ...w2.s, id: big.id };
			const done = await w2.submit(doc, w2.ben, steps(50, 6), 'All of them.', w2.at(1));
			expect(done.ok).toBe(true);
			const started = performance.now();
			expect(await drain(w2.db, w2.at(1), practiceDeps())).toMatchObject({ taken: 1, done: 1 });
			const took = performance.now() - started;
			expect(took).toBeLessThan(30_000);
			const [entry] = await w2.db
				.select()
				.from(checkEntry)
				.where(eq(checkEntry.documentId, doc.id));
			expect(entry).toMatchObject({ status: 'done', checker: 'practice' });
			expect(await w2.db.$count(finding, eq(finding.documentId, doc.id))).toBeGreaterThan(0);
		} finally {
			await w2.opened.close();
		}
	});
});

describe('who the check may read', () => {
	it('is given the official text and waiting changes of its own document only', async () => {
		const w2 = await world();
		try {
			// Another document of the same team, with a waiting change and a draft of its own.
			const { createDocument, saveDraft } = await import('#lib/server/editor/index.ts');
			const other = await createDocument(
				w2.db,
				w2.s.owner,
				{ title: 'Other', text: '1. The secret of the other document\n', departmentIds: [] },
				w2.at(-80)
			);
			if (!other.ok) throw new Error(other.problem);
			await w2.submit(
				{ ...w2.s, id: other.id },
				w2.cat,
				'1. The changed secret of the other document\n',
				'Other.',
				w2.at(1)
			);
			// Ben's draft on this document, never submitted.
			await saveDraft(
				w2.db,
				w2.ben,
				w2.s.id,
				{ text: 'A DRAFT NOBODY SENT\n', baseVersion: 1 },
				w2.at(1)
			);
			await w2.submit(w2.s, w2.cat, DAY_3, 'Mine.', w2.at(2));
			const { asked, deps } = spy();
			await drain(w2.db, w2.at(3), { ...deps, batch: 5 });
			const text = JSON.stringify(asked.filter((a) => a.document.title === 'Onboarding'));
			expect(text).not.toContain('other document');
			expect(text).not.toContain('NOBODY SENT');
			expect(asked.length).toBeGreaterThan(0);
			expect(
				asked.some((a) => a.document.sections.some((s) => s.text.includes('Hand over the laptop')))
			).toBe(true);
			void inArray;
			void and;
			void submission;
		} finally {
			await w2.opened.close();
		}
	});
});

describe('a direct change is checked too', () => {
	it("opens a clash whose change side is an official line, and asks both lines' last editors", async () => {
		const w2 = await world();
		try {
			const [one, two] = await w2.lines();
			const was = two!.text;
			const now = '2. Hand over the laptop on day 3\n';
			// Ben edited step 2 directly: it is official already, and his edit is the newest on it.
			await w2.db.update(section).set({ text: now }).where(eq(section.id, two!.id));
			await w2.db.insert(event).values({
				documentId: w2.s.id,
				organizationId: w2.s.orgId,
				sectionId: two!.id,
				type: 'section.edited',
				actorLabel: await w2.labelOf(w2.ben),
				viaAgent: false,
				at: w2.at(0),
				before: was,
				after: now
			});
			await w2.db.transaction(async (tx) => {
				await enqueueCheck(tx, {
					documentId: w2.s.id,
					organizationId: w2.s.orgId,
					submissionId: null,
					revision: 2,
					changes: [
						{
							id: 'c1',
							type: 'edit',
							sectionId: two!.id,
							before: was,
							after: now,
							reason: 'Direct.'
						}
					],
					now: w2.at(1)
				});
			});
			expect(await drain(w2.db, w2.at(1), practiceDeps())).toMatchObject({ taken: 1, done: 1 });
			const [entry] = await w2.entries();
			expect(entry).toMatchObject({ status: 'done', changes: null, checker: 'practice' });
			const [clash, ...more] = await w2.db
				.select()
				.from(foundClash)
				.where(eq(foundClash.documentId, w2.s.id));
			expect(more).toEqual([]);
			// Nothing waits, so nothing is held: the change side is the official line itself.
			expect(clash).toMatchObject({
				submissionId: null,
				revision: null,
				sectionId: two!.id,
				text: now,
				otherSubmissionId: null,
				otherSectionId: one!.id,
				status: 'open'
			});
			const sides = await sidesOf(clash!.id, w2);
			expect(sides.map((x) => [x.role, x.accountId]).sort()).toEqual(
				[
					['change', w2.ben],
					['other', w2.s.owner]
				].sort()
			);
			const asked = (await w2.events()).filter((e) => e.type === 'clash.asked');
			expect(asked.map((e) => [e.submissionId, e.sectionId, e.reason])).toEqual([
				[null, two!.id, null],
				[null, one!.id, 'Direct.']
			]);
			expect(asked[0]).toMatchObject({ before: clash!.otherText, after: clash!.why });
			const [found] = await w2.db.select().from(finding);
			expect(found).toMatchObject({
				submissionId: null,
				sectionId: two!.id,
				label: 'contradiction'
			});
			expect(await w2.db.$count(submission)).toBe(0);
		} finally {
			await w2.opened.close();
		}
	});

	it('names an added step by its own new section, never by the step it comes after', async () => {
		const w2 = await world();
		try {
			const [one] = await w2.lines();
			const now = '4. Hand over the laptop on day 3\n';
			const [made] = await w2.db
				.insert(section)
				.values({ documentId: w2.s.id, position: 3, kind: 'step', text: now })
				.returning();
			await w2.db.insert(event).values({
				documentId: w2.s.id,
				organizationId: w2.s.orgId,
				sectionId: made!.id,
				type: 'section.added',
				actorLabel: await w2.labelOf(w2.ben),
				viaAgent: false,
				at: w2.at(1),
				after: now,
				place: one!.id
			});
			await w2.db.transaction(async (tx) => {
				await enqueueCheck(tx, {
					documentId: w2.s.id,
					organizationId: w2.s.orgId,
					submissionId: null,
					revision: 2,
					// An added step's sectionId is the step it comes after.
					changes: [
						{ id: 'c1', type: 'add', sectionId: one!.id, before: null, after: now, reason: 'New.' }
					],
					now: w2.at(1)
				});
			});
			await drain(w2.db, w2.at(1), practiceDeps());
			const [clash] = await w2.db.select().from(foundClash);
			expect(clash).toMatchObject({ sectionId: made!.id, otherSectionId: one!.id });
			expect(clash!.sectionId).not.toBe(one!.id);
		} finally {
			await w2.opened.close();
		}
	});

	it('drops a wording suggestion that is not one block of the step’s own kind', async () => {
		const w2 = await world();
		try {
			await w2.submit(
				w2.s,
				w2.ben,
				DAY_3.replace('Count the till', 'count the till'),
				'Why.',
				w2.at(1)
			);
			const { deps } = spy(async (input) => ({
				...(await practiceMediator().check(input)),
				contradictions: [],
				labels: { c1: 'wording', c2: 'wording' }
			}));
			const two: Deps = {
				...deps,
				suggester: () => ({
					name: 'x',
					practice: true,
					usage: () => ({ tokensIn: 0, tokensOut: 0 }),
					wording: () => Promise.resolve('3. Count the till.\n\n# And a heading\n'),
					combine: () => Promise.resolve(''),
					pass: () => Promise.resolve([])
				})
			};
			await drain(w2.db, w2.at(1), two);
			expect(await w2.db.$count(suggestion)).toBe(0);
			expect(await w2.db.$count(finding)).toBeGreaterThan(0);
		} finally {
			await w2.opened.close();
		}
	});
});
