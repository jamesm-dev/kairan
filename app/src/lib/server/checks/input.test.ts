/** TSK-43A28F who is asked, and what the checker is given, for changes of every kind. */
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { event, jobRun } from '#lib/server/db/schema.ts';
import { check, CHECK_FAILED, DRAIN_WINDOW_MS } from '#lib/server/jobs/check.ts';
import { CHECK } from '#lib/server/jobs/jobs.ts';
import { checkerIsOff } from './settings.ts';
import { lastEditorOf, prepareCheck, stepsMatch } from './input.ts';
import { enqueueCheck } from './line.ts';
import { DAY_3, practiceDeps, world, type World } from './world.fixture.ts';

const entryNamed = async (w: World, id: string) => (await w.entries()).find((e) => e.id === id)!;

describe('an official line’s last editor', () => {
	it('is the person behind the newest entry of any of added, edited, removed and moved', async () => {
		const w = await world();
		try {
			const [line] = await w.lines();
			const org = w.s.orgId;
			const base = {
				documentId: w.s.id,
				organizationId: org,
				sectionId: line!.id,
				viaAgent: false
			};
			expect(await lastEditorOf(w.db, w.s.id, org, line!.id)).toBe(w.s.owner);
			const say = async (type: string, label: string, hours: number) =>
				w.db.insert(event).values({ ...base, type, actorLabel: label, at: w.at(hours) });
			await say('section.edited', await w.labelOf(w.cat), 1);
			expect(await lastEditorOf(w.db, w.s.id, org, line!.id)).toBe(w.cat);
			// A move or a removal after it is the newest entry, and its person the line's.
			await say('section.moved', await w.labelOf(w.ben), 2);
			expect(await lastEditorOf(w.db, w.s.id, org, line!.id)).toBe(w.ben);
			await say('section.removed', 'Someone Gone', 3);
			expect(await lastEditorOf(w.db, w.s.id, org, line!.id)).toBeNull();
			// Entries about other things do not count.
			await say('clash.asked', await w.labelOf(w.cat), 4);
			expect(await lastEditorOf(w.db, w.s.id, org, line!.id)).toBeNull();
		} finally {
			await w.opened.close();
		}
	});
});

describe('a direct change', () => {
	it('is by whoever its own entries name; their waiting changes are left out, other people’s are not', async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, DAY_3, 'Ben waits.', w.at(1));
			await w.submit(
				w.s,
				w.cat,
				DAY_3.replace('Count the till', 'Count the till twice'),
				'Cat waits.',
				w.at(1)
			);
			const [, two, three] = await w.lines();
			// Ben removed step 3 directly, and then Cat edited it: the change is still Ben's.
			const label = await w.labelOf(w.ben);
			await w.db.insert(event).values([
				{
					documentId: w.s.id,
					organizationId: w.s.orgId,
					sectionId: three!.id,
					type: 'section.removed',
					actorLabel: label,
					viaAgent: false,
					at: w.at(2),
					before: three!.text
				},
				{
					documentId: w.s.id,
					organizationId: w.s.orgId,
					sectionId: three!.id,
					type: 'section.edited',
					actorLabel: await w.labelOf(w.cat),
					viaAgent: false,
					at: w.at(3)
				}
			]);
			const id = await w.db.transaction((tx) =>
				enqueueCheck(tx, {
					documentId: w.s.id,
					organizationId: w.s.orgId,
					submissionId: null,
					revision: 2,
					changes: [
						{
							id: 'c1',
							type: 'remove',
							sectionId: three!.id,
							before: three!.text,
							after: null,
							reason: 'Gone.'
						}
					],
					now: w.at(2)
				})
			);
			const p = await prepareCheck(w.db, await entryNamed(w, id));
			if ('skipped' in p) throw new Error(p.skipped);
			expect(p.author).toBe(w.ben);
			expect(p.ownSections).toEqual([three!.id]);
			expect(p.submission).toBeNull();
			// Ben's own waiting change is not shown as another's; Cat's is.
			const authors = [...p.others.values()].map((o) => o.accountId);
			expect(authors.length).toBeGreaterThan(0);
			expect(new Set(authors)).toEqual(new Set([w.cat]));
			expect(two).toBeDefined();
		} finally {
			await w.opened.close();
		}
	});
});

describe('stepsMatch', () => {
	const row = (over = {}) => ({
		kind: 'edited' as const,
		sectionId: 's1',
		afterId: null,
		after: 'new',
		...over
	});
	const edit = {
		id: 'c1',
		type: 'edit' as const,
		sectionId: 's1',
		before: 'old',
		after: 'new',
		reason: 'r'
	};
	it('is true only for the same place, kind, section and words', () => {
		expect(stepsMatch([edit], [row()])).toBe(true);
		expect(stepsMatch([edit], [])).toBe(false);
		expect(stepsMatch([edit], [row({ sectionId: 's2' })])).toBe(false);
		expect(stepsMatch([edit], [row({ after: 'newer' })])).toBe(false);
		expect(stepsMatch([edit], [row({ kind: 'removed' as const })])).toBe(false);
		const add = { ...edit, type: 'add' as const, sectionId: 'after-this' };
		expect(
			stepsMatch(
				[add],
				[row({ kind: 'added' as const, sectionId: 'made-up', afterId: 'after-this' })]
			)
		).toBe(true);
		expect(
			stepsMatch([add], [row({ kind: 'added' as const, sectionId: 'made-up', afterId: 'x' })])
		).toBe(false);
	});
});

describe('the settings and the jobs', () => {
	it('the schedule counts the checker as off with MEDIATOR=off, or published with no key of Kairan’s own', () => {
		expect(checkerIsOff({ MEDIATOR: 'off', ANTHROPIC_API_KEY: 'k' })).toBe(true);
		expect(checkerIsOff({})).toBe(true);
		expect(checkerIsOff({ ANTHROPIC_API_KEY: 'k' })).toBe(false);
		expect(checkerIsOff({ MEDIATOR: 'practice' })).toBe(false);
		expect(checkerIsOff({ MEDIATOR: 'claude' })).toBe(true);
		expect(checkerIsOff({ MEDIATOR: 'claude', ANTHROPIC_API_KEY: 'k' })).toBe(false);
	});

	it('the oldest live drain wins; a crashed or finished one never blocks', async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
			const now = w.at(1);
			const WINDOW = DRAIN_WINDOW_MS;
			const run = (at: Date) => check(w.db, () => at, practiceDeps());
			// A crashed drain, started long before the window, and a finished one: neither blocks.
			await w.db.insert(jobRun).values([
				{ job: CHECK, startedAt: new Date(now.getTime() - WINDOW - 1000) },
				{ job: CHECK, startedAt: new Date(now.getTime() - 1000), finishedAt: now }
			]);
			await run(now);
			expect((await w.entries())[0]).toMatchObject({ status: 'done' });
			// An older drain that is alive: this one leaves the line alone.
			await w.submit(w.s, w.cat, DAY_3.replace('day 3', 'day 4'), 'Again.', w.at(2));
			await w.db
				.insert(jobRun)
				.values({ job: CHECK, startedAt: new Date(w.at(2).getTime() - 1000) });
			const before = (await w.entries()).filter((e) => e.status === 'waiting').length;
			await run(w.at(2));
			expect((await w.entries()).filter((e) => e.status === 'waiting').length).toBe(before);
			// Two at once: the later one never drains while the earlier is alive.
			await w.db.delete(jobRun).where(eq(jobRun.job, CHECK));
			const both = await Promise.all([run(w.at(2)), run(w.at(2))]);
			expect(both).toHaveLength(2);
			expect((await w.entries()).every((e) => e.status === 'done')).toBe(true);
		} finally {
			await w.opened.close();
		}
	});

	it('stores a fixed code, never the error, when a drain throws', async () => {
		const w = await world();
		try {
			const secret = 'the reason Ben wrote and a document line';
			const deps = practiceDeps({
				mediator: () => {
					throw new Error(secret);
				}
			});
			await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
			// The worker deals with a failing entry itself; make the drain itself throw.
			vi.spyOn(w.db, 'select').mockImplementationOnce(() => {
				throw new Error(secret);
			});
			const outcome = await check(w.db, () => w.at(1), deps).then(
				() => null,
				(e: unknown) => e
			);
			expect(outcome).not.toBeNull();
			const [row] = await w.db.select().from(jobRun).where(eq(jobRun.job, CHECK));
			expect(row!.error).toBe(CHECK_FAILED);
			expect(JSON.stringify(row)).not.toContain('Ben');
		} finally {
			vi.restoreAllMocks();
			await w.opened.close();
		}
	});

	it('the scheduled function does not bundle the worker or the AI client', () => {
		const files = [
			'../jobs/jobs.ts',
			'../checks/settings.ts',
			'../../../../netlify/functions/tick.ts'
		];
		for (const f of files) {
			const source = readFileSync(new URL(f, import.meta.url), 'utf8');
			expect(source, f).not.toMatch(
				/checks\/worker|\/worker\.ts|jobs\/check|runner\.ts|@anthropic-ai/
			);
		}
	});
});
