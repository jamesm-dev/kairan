/**
 * TSK-1E2A52 what checks cost and the monthly limits (ADR-0040 rules 1 to 8): the month's usage by payer, the
 * team's cap and Kairan's ceilings, and a worker that leaves what a limit holds waiting until it lifts.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { STATUS } from '#lib/clashes.ts';
import { checkEntry, event, notice, organization } from '#lib/server/db/schema.ts';
import { checksShown } from '#lib/server/findings/shown.ts';
import { PRACTICE_SUGGESTER, practiceSuggester, type Suggester } from '../mediator/suggest.ts';
import { PRACTICE_MODEL, practiceMediator } from '../mediator/practice.ts';
import type { Mediator } from '../mediator/mediator.ts';
import { check } from '../jobs/check.ts';
import { tick } from '../jobs/jobs.ts';
import {
	finite,
	heldFor,
	hasDueNotHeld,
	limitOn,
	limitState,
	merge,
	monthUsage,
	setCheckCap,
	siteUsage,
	stoppedBy
} from './costs.ts';
import { enqueueJob } from './line.ts';
import { estimateUsd } from './prices.ts';
import { practiceDeps, world, type World } from './world.fixture.ts';
import { drain } from './worker.ts';
import { Lost, writeSuggestions } from './write.ts';

const CEILINGS = { teamCents: 2000, siteCents: 10000 };
const D = (iso: string) => new Date(iso);

let w: World;
beforeAll(async () => {
	w = await world();
});
afterAll(() => w.opened.close());

/** A finished entry with what it used: the line as the worker leaves it. */
async function spent(
	orgId: string,
	documentId: string,
	use: {
		model: string | null;
		tokensIn: number;
		tokensOut: number;
		finishedAt: Date;
		paidBy?: string | null;
		checker?: 'practice' | 'claude' | null;
	}
) {
	await w.db.insert(checkEntry).values({
		kind: 'pass',
		documentId,
		organizationId: orgId,
		status: 'done',
		notBefore: use.finishedAt,
		enqueuedAt: use.finishedAt,
		finishedAt: use.finishedAt,
		model: use.model,
		tokensIn: use.tokensIn,
		tokensOut: use.tokensOut,
		paidBy: use.paidBy ?? null,
		checker: use.checker === undefined ? 'claude' : use.checker
	});
}
const clear = (orgIds: string[]) =>
	Promise.all(
		orgIds.map((id) =>
			w.db
				.delete(checkEntry)
				.where(and(eq(checkEntry.organizationId, id), eq(checkEntry.status, 'done')))
		)
	);

describe('TSK-1E2A52 stoppedBy: which limit holds', () => {
	const base = { capCents: 1000, teamUsd: 0, teamKairanUsd: 0, siteUsd: 0 };
	it('lets an entry through under every limit', () => {
		expect(stoppedBy(base, CEILINGS, 'kairan')).toBeNull();
		expect(stoppedBy(base, CEILINGS, 'team')).toBeNull();
	});
	it('stops at the team cap for every payer', () => {
		const n = { ...base, teamUsd: 10 };
		expect(stoppedBy(n, CEILINGS, 'kairan')).toBe('team');
		expect(stoppedBy(n, CEILINGS, 'team')).toBe('team');
	});
	it("counts the team ceiling and the site ceiling only for Kairan's key", () => {
		const high = { ...base, capCents: 100000 };
		const team = { ...high, teamUsd: 20, teamKairanUsd: 20 };
		expect(stoppedBy(team, CEILINGS, 'kairan')).toBe('team');
		expect(stoppedBy(team, CEILINGS, 'team')).toBeNull();
		const site = { ...high, siteUsd: 100 };
		expect(stoppedBy(site, CEILINGS, 'kairan')).toBe('site');
		expect(stoppedBy(site, CEILINGS, 'team')).toBeNull();
	});
	it('treats a sum that is not a number as reached, never as no limit', () => {
		expect(stoppedBy({ ...base, teamUsd: NaN }, CEILINGS, 'team')).toBe('team');
		expect(stoppedBy({ ...base, siteUsd: NaN }, CEILINGS, 'kairan')).toBe('site');
		expect(stoppedBy({ ...base, capCents: NaN }, CEILINGS, 'team')).toBe('team');
	});
});

describe('TSK-1E2A52 monthUsage: by month and payer, on the UTC turn', () => {
	it('adds this month and last month apart, by payer and model, with an unknown model at the top price', async () => {
		await clear([w.s.orgId]);
		const now = D('2026-12-20T12:00:00Z');
		const doc = w.s.id;
		const org = w.s.orgId;
		// Last month: the last second of November, Kairan's key.
		await spent(org, doc, {
			model: 'claude-opus-5-5',
			tokensIn: 1_000_000,
			tokensOut: 1_000_000,
			finishedAt: D('2026-11-30T23:59:59Z')
		});
		// This month: the first moment of December counts as December.
		await spent(org, doc, {
			model: 'claude-sonnet-5-5',
			tokensIn: 1_000_000,
			tokensOut: 1_000_000,
			finishedAt: D('2026-12-01T00:00:00Z'),
			paidBy: org
		});
		await spent(org, doc, {
			model: 'some-new-model',
			tokensIn: 1_000_000,
			tokensOut: 0,
			finishedAt: D('2026-12-05T00:00:00Z')
		});
		await spent(org, doc, {
			model: PRACTICE_MODEL,
			tokensIn: 500_000,
			tokensOut: 0,
			finishedAt: D('2026-12-06T00:00:00Z'),
			checker: 'practice'
		});
		// The next month does not count yet.
		await spent(org, doc, {
			model: 'claude-opus-5-5',
			tokensIn: 9_000_000,
			tokensOut: 0,
			finishedAt: D('2027-01-01T00:00:00Z')
		});
		const { thisMonth, lastMonth } = await monthUsage(w.db, org, now);
		expect(thisMonth.start).toEqual(D('2026-12-01T00:00:00Z'));
		expect(lastMonth.start).toEqual(D('2026-11-01T00:00:00Z'));
		expect(lastMonth.usd).toBeCloseTo(24, 6);
		expect(lastMonth.rows).toHaveLength(1);
		const [team, unknown, practice] = [
			thisMonth.rows.find((r) => r.payer === 'team'),
			thisMonth.rows.find((r) => r.model === 'some-new-model'),
			thisMonth.rows.find((r) => r.practice)
		];
		expect(team).toMatchObject({ model: 'claude-sonnet-5-5', entries: 1, tokensIn: 1_000_000 });
		expect(team!.usd).toBeCloseTo(12, 6);
		// Highest price on the list: $4 in per million.
		expect(unknown!.usd).toBeCloseTo(4, 6);
		// The practice checker is counted at what Claude would have cost, and is marked.
		expect(practice).toMatchObject({ payer: 'kairan', practice: true });
		expect(practice!.usd).toBeCloseTo(
			estimateUsd({ model: PRACTICE_MODEL, tokensIn: 500_000, tokensOut: 0 }),
			9
		);
		expect(thisMonth.usd).toBeCloseTo(12 + 4 + 2, 6);
		// Rule 8: the team's cap counts every payer; the ceilings only Kairan's key.
		expect(thisMonth.kairanUsd).toBeCloseTo(4 + 2, 6);
		expect(thisMonth.entries).toBe(4 - 1);
		expect(Number.isFinite(thisMonth.tokensIn + thisMonth.tokensOut)).toBe(true);
		expect(await siteUsage(w.db, now)).toBeCloseTo(6, 6);
		// The month turns: December is last month and January is this one.
		const next = await monthUsage(w.db, org, D('2027-01-01T00:00:00Z'));
		expect(next.lastMonth.usd).toBeCloseTo(18, 6);
		expect(next.thisMonth.usd).toBeCloseTo(36, 6);
	});

	it("leaves another team's entries out of a team's usage, and counts them in the site's", async () => {
		const other = await w.shop(['Editor']);
		await spent(other.orgId, other.id, {
			model: 'claude-opus-5-5',
			tokensIn: 1_000_000,
			tokensOut: 0,
			finishedAt: D('2026-12-07T00:00:00Z')
		});
		const now = D('2026-12-20T12:00:00Z');
		expect((await monthUsage(w.db, w.s.orgId, now)).thisMonth.usd).toBeCloseTo(18, 6);
		expect((await monthUsage(w.db, other.orgId, now)).thisMonth.usd).toBeCloseTo(4, 6);
		expect(await siteUsage(w.db, now)).toBeCloseTo(10, 6);
		await clear([other.orgId]);
	});
});

describe('TSK-1E2A52 setCheckCap', () => {
	const now = D('2026-12-20T12:00:00Z');
	it('is for the team owner only, and writes one entry that tells nobody', async () => {
		const refused = await setCheckCap(w.db, w.ben, 500, now, CEILINGS);
		expect(refused).toMatchObject({ ok: false });
		expect(
			(await w.db.select().from(organization).where(eq(organization.id, w.s.orgId)))[0]!
				.checkCapCents
		).toBe(2000);

		const noticesBefore = await w.db.$count(notice);
		expect(await setCheckCap(w.db, w.s.owner, 1500, now, CEILINGS)).toEqual({ ok: true });
		const [row] = await w.db.select().from(organization).where(eq(organization.id, w.s.orgId));
		expect(row!.checkCapCents).toBe(1500);
		const entries = await w.db
			.select()
			.from(event)
			.where(
				and(
					eq(event.type, 'team.cap_set'),
					eq(event.organizationId, w.s.orgId),
					isNull(event.documentId)
				)
			);
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ before: '2000', after: '1500', at: now });
		expect(await w.db.$count(notice)).toBe(noticesBefore);
	});

	it("refuses a cap above Kairan's team ceiling, saying why, and writes nothing", async () => {
		const before = await w.db.$count(event, eq(event.type, 'team.cap_set'));
		const result = await setCheckCap(w.db, w.s.owner, 2001, now, CEILINGS);
		expect(result).toMatchObject({ ok: false });
		expect(JSON.stringify(result)).toContain('$20.00');
		expect(JSON.stringify(result)).toContain('whoever runs Kairan');
		expect(await w.db.$count(event, eq(event.type, 'team.cap_set'))).toBe(before);
		// The ceiling itself is allowed.
		expect(await setCheckCap(w.db, w.s.owner, 2000, now, CEILINGS)).toEqual({ ok: true });
	});

	it('refuses an amount that is not whole cents in range', async () => {
		for (const bad of [-1, 1.5, NaN, Infinity, 10_000_001])
			expect(
				await setCheckCap(w.db, w.s.owner, bad, now, { teamCents: 99_999_999, siteCents: 1 })
			).toMatchObject({
				ok: false
			});
	});
});

describe('TSK-1E2A52 the worker and the limits', () => {
	const day = D('2026-12-20T12:00:00Z');
	const submitChange = async (
		shop: Awaited<ReturnType<World['shop']>>,
		who: string,
		text: string,
		now: Date
	) => {
		const done = await w.submit(shop, who, text, 'A reason that is long enough.', now);
		if (!done.ok) throw new Error(done.problem);
		return await w.only(shop);
	};
	const waitingOf = (documentId: string) =>
		w.db
			.select()
			.from(checkEntry)
			.where(and(eq(checkEntry.documentId, documentId), eq(checkEntry.status, 'waiting')));
	const heavySuggester = (): Suggester => ({
		name: PRACTICE_SUGGESTER,
		practice: true,
		usage: () => ({ tokensIn: 1_000_000, tokensOut: 0 }),
		wording: () => Promise.resolve(null),
		combine: () => Promise.resolve(''),
		pass: () => Promise.resolve([])
	});

	it("leaves a capped team's entry waiting and untouched, says so, and runs it once the cap is raised", async () => {
		const shop = await w.shop(['Editor']);
		await w.db
			.update(organization)
			.set({ checkCapCents: 0 })
			.where(eq(organization.id, shop.orgId));
		const [who] = shop.people as [string];
		const change = await submitChange(
			shop,
			who,
			'1. Open the shop late\n2. Count the till\n3. Lock the door\n',
			day
		);
		const before = (await waitingOf(shop.id))[0]!;
		const result = await drain(w.db, day, practiceDeps({ ceilings: CEILINGS }));
		expect(result.taken).toBe(0);
		const after = (await waitingOf(shop.id))[0]!;
		expect(after).toEqual(before);
		expect(after).toMatchObject({
			status: 'waiting',
			tries: 0,
			takenUntil: null,
			checker: null,
			error: null
		});
		// The words, on the change's page.
		const shown = await checksShown(w.db, who, shop.id, 'practice', {
			ceilings: CEILINGS,
			now: day
		});
		expect(shown.ok && shown.changes[0]!.status).toBe(STATUS.teamLimit);
		expect(STATUS.teamLimit).toBe(
			"Not checked yet: this team's monthly limit for checks is reached"
		);
		expect(await limitOn(w.db, shop.orgId, day, CEILINGS)).toBe('team');
		// Raised: it runs.
		expect(await setCheckCap(w.db, shop.owner, 2000, day, CEILINGS)).toEqual({ ok: true });
		expect(await drain(w.db, day, practiceDeps({ ceilings: CEILINGS }))).toMatchObject({
			taken: 1,
			done: 1
		});
		const checked = await checksShown(w.db, who, shop.id, 'practice', {
			ceilings: CEILINGS,
			now: day
		});
		expect(checked.ok && checked.changes[0]!.status).toBe(STATUS.practice);
		expect(change.id).toBeTruthy();
	});

	it('takes the waiting entries after the month turns, oldest first', async () => {
		const shop = await w.shop(['Editor']);
		const [who] = shop.people as [string];
		// A dollar already spent against a cap of a dollar.
		await w.db
			.update(organization)
			.set({ checkCapCents: 100 })
			.where(eq(organization.id, shop.orgId));
		await spent(shop.orgId, shop.id, {
			model: 'claude-opus-5-5',
			tokensIn: 250_000,
			tokensOut: 0,
			finishedAt: D('2026-12-10T00:00:00Z')
		});
		await submitChange(
			shop,
			who,
			'1. Open the shop at nine\n2. Count the till\n3. Lock the door\n',
			day
		);
		const first = (await waitingOf(shop.id))[0]!;
		const dec = await drain(w.db, D('2026-12-31T23:59:59Z'), practiceDeps({ ceilings: CEILINGS }));
		expect(dec.taken).toBe(0);
		// Still December: the entry waits. In January the month's spending starts from nothing.
		const jan = await drain(w.db, D('2027-01-01T00:00:00Z'), practiceDeps({ ceilings: CEILINGS }));
		expect(jan).toMatchObject({ taken: 1, done: 1 });
		const [done] = await w.db.select().from(checkEntry).where(eq(checkEntry.id, first.id));
		expect(done).toMatchObject({ status: 'done', checker: 'practice' });

		// Several waiting: they run in the order they were added.
		await w.db
			.update(organization)
			.set({ checkCapCents: 0 })
			.where(eq(organization.id, shop.orgId));
		const ids: string[] = [];
		for (let i = 0; i < 3; i++)
			ids.push(
				await enqueueJob(w.db, {
					kind: 'pass',
					documentId: shop.id,
					organizationId: shop.orgId,
					now: D(`2027-01-02T0${i}:00:00Z`)
				})
			);
		expect(
			(await drain(w.db, D('2027-01-03T00:00:00Z'), practiceDeps({ ceilings: CEILINGS, batch: 3 })))
				.taken
		).toBe(0);
		await w.db
			.update(organization)
			.set({ checkCapCents: 2000 })
			.where(eq(organization.id, shop.orgId));
		const order: string[] = [];
		const stub = practiceDeps({
			ceilings: CEILINGS,
			batch: 1,
			suggester: () => {
				const s = heavySuggester();
				return { ...s, usage: () => ({ tokensIn: 0, tokensOut: 0 }) };
			}
		});
		for (let i = 0; i < 3; i++) {
			await drain(w.db, D('2027-01-03T00:00:00Z'), stub);
			const left = new Set((await waitingOf(shop.id)).map((e) => e.id));
			order.push(ids.find((id) => !left.has(id) && !order.includes(id))!);
		}
		expect(order).toEqual(ids);
	});

	it("stops other teams' entries on Kairan's key at the site ceiling, with Kairan's own words", async () => {
		const a = await w.shop(['Editor']);
		const b = await w.shop(['Editor']);
		const [who] = b.people as [string];
		await spent(a.orgId, a.id, {
			model: 'claude-opus-5-5',
			tokensIn: 1_000_000,
			tokensOut: 0,
			finishedAt: D('2026-12-12T00:00:00Z')
		});
		const ceilings = { teamCents: 2000, siteCents: 400 };
		await submitChange(
			b,
			who,
			'1. Open the shop early\n2. Count the till\n3. Lock the door\n',
			day
		);
		expect(await limitOn(w.db, b.orgId, day, ceilings)).toBe('site');
		expect((await drain(w.db, day, practiceDeps({ ceilings }))).taken).toBe(0);
		expect(await waitingOf(b.id)).toHaveLength(1);
		const shown = await checksShown(w.db, who, b.id, 'practice', { ceilings, now: day });
		expect(shown.ok && shown.changes[0]!.status).toBe(STATUS.siteLimit);
		expect(STATUS.siteLimit).toBe("Not checked yet: Kairan's monthly limit for checks is reached");
		// Raised by whoever runs Kairan: it runs.
		expect(
			(
				await drain(
					w.db,
					day,
					practiceDeps({ ceilings: { teamCents: 2000, siteCents: 1_000_000 } })
				)
			).done
		).toBe(1);
	});

	it('lets a team that pays for itself go on past the site ceiling, and counts only its own cap', () => {
		const n = { capCents: 100000, teamUsd: 50, teamKairanUsd: 0, siteUsd: 100 };
		expect(stoppedBy(n, CEILINGS, 'team')).toBeNull();
		expect(stoppedBy(n, CEILINGS, 'kairan')).toBe('site');
	});

	it("does not let a capped team's many old entries keep another team's from being taken", async () => {
		const a = await w.shop(['Editor']);
		const b = await w.shop(['Editor']);
		await w.db.update(organization).set({ checkCapCents: 0 }).where(eq(organization.id, a.orgId));
		// More than a take reads at all (50 windows of 12): without leaving the held team out, b is never reached.
		const many = 650;
		await w.db.insert(checkEntry).values(
			Array.from({ length: many }, (_, i) => ({
				kind: 'pass' as const,
				documentId: a.id,
				organizationId: a.orgId,
				status: 'waiting' as const,
				notBefore: D('2026-12-19T00:00:00Z'),
				enqueuedAt: new Date(D('2026-12-19T00:00:00Z').getTime() + i * 1000)
			}))
		);
		const mine = await enqueueJob(w.db, {
			kind: 'pass',
			documentId: b.id,
			organizationId: b.orgId,
			now: D('2026-12-20T01:00:00Z')
		});
		const result = await drain(w.db, day, practiceDeps({ ceilings: CEILINGS }));
		expect(result.taken).toBe(1);
		const [row] = await w.db.select().from(checkEntry).where(eq(checkEntry.id, mine));
		expect(row!.status).not.toBe('waiting');
		expect(await waitingOf(a.id)).toHaveLength(many);
		await w.db.delete(checkEntry).where(eq(checkEntry.documentId, a.id));
	});

	it("takes nothing, and reads no further, once Kairan's own ceiling holds every entry its key would pay", async () => {
		const a = await w.shop(['Editor']);
		const b = await w.shop(['Editor']);
		for (const s of [a, b])
			await enqueueJob(w.db, {
				kind: 'pass',
				documentId: s.id,
				organizationId: s.orgId,
				now: D('2026-12-20T00:00:00Z')
			});
		const ceilings = { teamCents: 2000, siteCents: 0 };
		expect(await drain(w.db, day, practiceDeps({ ceilings }))).toMatchObject({ taken: 0 });
		expect(await waitingOf(a.id)).toHaveLength(1);
		expect(await waitingOf(b.id)).toHaveLength(1);
		await w.db.delete(checkEntry).where(eq(checkEntry.documentId, a.id));
		await w.db.delete(checkEntry).where(eq(checkEntry.documentId, b.id));
	});

	it('cannot pass the cap by more than one batch when two workers take at once', async () => {
		const shop = await w.shop(['Editor']);
		// $4 an entry; a cap of $10 allows three to finish (the third takes it past the cap).
		await w.db
			.update(organization)
			.set({ checkCapCents: 1000 })
			.where(eq(organization.id, shop.orgId));
		for (let i = 0; i < 12; i++)
			await enqueueJob(w.db, {
				kind: 'pass',
				documentId: shop.id,
				organizationId: shop.orgId,
				now: D(`2026-12-20T00:${10 + i}:00Z`)
			});
		const deps = practiceDeps({ ceilings: CEILINGS, batch: 2, suggester: heavySuggester });
		let ran = 0;
		const [one, two] = await Promise.all([drain(w.db, day, deps), drain(w.db, day, deps)]);
		ran += one.done + two.done;
		// The line keeps being drained, as the schedule does: without the limit check all twelve would run.
		for (let i = 0; i < 12; i++) ran += (await drain(w.db, day, deps)).done;
		// Three entries reach the cap ($12 against $10); only what was already running may go past it.
		expect(ran).toBeGreaterThanOrEqual(3);
		expect(ran).toBeLessThanOrEqual(3 + 2);
		const spentNow = (await monthUsage(w.db, shop.orgId, day)).thisMonth.usd;
		expect(spentNow).toBeLessThanOrEqual(10 + 4 * 2);
		expect((await waitingOf(shop.id)).length).toBe(12 - ran);
		expect((await drain(w.db, day, deps)).taken).toBe(0);
	});

	it('counts a call that answered and then failed, so a check that keeps failing reaches the cap', async () => {
		const shop = await w.shop(['Editor']);
		const [who] = shop.people as [string];
		// $4 a call: a cap of $4 is reached by one failed call.
		await w.db
			.update(organization)
			.set({ checkCapCents: 400 })
			.where(eq(organization.id, shop.orgId));
		await submitChange(
			shop,
			who,
			'1. Open the shop at six\n2. Count the till\n3. Lock the door\n',
			day
		);
		const spendsThenThrows = (): Mediator => ({
			usage: () => ({ tokensIn: 1_000_000, tokensOut: 0 }),
			check: () => Promise.reject(new Error('The mediator gave no usable answer (max_tokens).'))
		});
		const deps = practiceDeps({ ceilings: CEILINGS, mediator: spendsThenThrows });
		const first = await drain(w.db, day, deps);
		expect(first).toMatchObject({ taken: 1, retried: 1 });
		const [entry] = await waitingOf(shop.id);
		// Still waiting for another try, but what the failed call cost is kept on it, with a fixed code.
		expect(entry).toMatchObject({
			status: 'waiting',
			tries: 1,
			tokensIn: 1_000_000,
			error: 'checker_failed'
		});
		const month = (await monthUsage(w.db, shop.orgId, day)).thisMonth;
		expect(month.tokensIn).toBe(1_000_000);
		expect(month.usd).toBeCloseTo(4, 6);
		expect(await limitOn(w.db, shop.orgId, day, CEILINGS)).toBe('team');
		// The retry is due, and the cap holds it: no second paid call.
		const later = new Date(day.getTime() + 10 * 60 * 1000);
		expect((await drain(w.db, later, deps)).taken).toBe(0);
		expect((await waitingOf(shop.id))[0]).toMatchObject({ tries: 1, tokensIn: 1_000_000 });
		// Raised: it runs again, and the next call is added to the first.
		expect(await setCheckCap(w.db, shop.owner, 2000, later, CEILINGS)).toEqual({ ok: true });
		expect(await drain(w.db, later, deps)).toMatchObject({ taken: 1, retried: 1 });
		expect((await waitingOf(shop.id))[0]).toMatchObject({ tries: 2, tokensIn: 2_000_000 });
		// Next month the spending starts from nothing again, in the month it was spent.
		const next = await monthUsage(w.db, shop.orgId, D('2027-01-05T00:00:00Z'));
		expect(next.thisMonth.usd).toBe(0);
		expect(next.lastMonth.usd).toBeCloseTo(8, 6);
	});

	it('counts a call whose entry was taken over by another worker meanwhile', async () => {
		const shop = await w.shop(['Editor']);
		const [who] = shop.people as [string];
		await submitChange(
			shop,
			who,
			'1. Open the shop at five\n2. Count the till\n3. Lock the door\n',
			day
		);
		const stolen = (): Mediator => ({
			usage: () => ({ tokensIn: 1000, tokensOut: 500 }),
			check: async (input) => {
				// Another worker has the entry by the time this call answers.
				await w.db
					.update(checkEntry)
					.set({ takenUntil: new Date(day.getTime() + 60 * 60 * 1000) })
					.where(eq(checkEntry.documentId, shop.id));
				return practiceMediator().check(input);
			}
		});
		await drain(w.db, day, practiceDeps({ ceilings: CEILINGS, mediator: stolen }));
		const [row] = await w.db.select().from(checkEntry).where(eq(checkEntry.documentId, shop.id));
		expect(row).toMatchObject({ status: 'taken', tokensIn: 1000, tokensOut: 500 });
	});

	it("does not start the worker for entries a limit holds, and does for any team's that nothing holds", async () => {
		const held = await w.shop(['Editor']);
		const free = await w.shop(['Editor']);
		await w.db
			.update(organization)
			.set({ checkCapCents: 0 })
			.where(eq(organization.id, held.orgId));
		await enqueueJob(w.db, {
			kind: 'pass',
			documentId: held.id,
			organizationId: held.orgId,
			now: D('2026-12-20T00:00:00Z')
		});
		expect(await hasDueNotHeld(w.db, day, CEILINGS)).toBe(false);
		// The schedule's own question: held entries stay due all month, and must not start the job every minute.
		let started = 0;
		const start = () => {
			started += 1;
			return Promise.resolve();
		};
		// The daily start is already done, so only an entry nothing holds can start the worker.
		await check(w.db, () => day);
		await tick(w.db, start, () => day, { ceilings: CEILINGS });
		await tick(w.db, start, () => new Date(day.getTime() + 60_000), { ceilings: CEILINGS });
		expect(started).toBe(0);
		await enqueueJob(w.db, {
			kind: 'pass',
			documentId: free.id,
			organizationId: free.orgId,
			now: D('2026-12-20T00:00:00Z')
		});
		expect(await hasDueNotHeld(w.db, day, CEILINGS)).toBe(true);
		await tick(w.db, start, () => new Date(day.getTime() + 120_000), { ceilings: CEILINGS });
		expect(started).toBe(1);
		// Raised, the first team's entry counts again.
		await w.db.delete(checkEntry).where(eq(checkEntry.documentId, free.id));
		expect(await hasDueNotHeld(w.db, day, CEILINGS)).toBe(false);
		await w.db
			.update(organization)
			.set({ checkCapCents: 2000 })
			.where(eq(organization.id, held.orgId));
		expect(await hasDueNotHeld(w.db, day, CEILINGS)).toBe(true);
		await w.db.delete(checkEntry).where(eq(checkEntry.documentId, held.id));
	});

	it("words a taken entry whose worker's time ran out as waiting, not as checking", async () => {
		const shop = await w.shop(['Editor']);
		const [who] = shop.people as [string];
		await w.db
			.update(organization)
			.set({ checkCapCents: 0 })
			.where(eq(organization.id, shop.orgId));
		await submitChange(
			shop,
			who,
			'1. Open the shop at four\n2. Count the till\n3. Lock the door\n',
			day
		);
		await w.db
			.update(checkEntry)
			.set({ status: 'taken', takenUntil: new Date(day.getTime() - 1000) })
			.where(eq(checkEntry.documentId, shop.id));
		const shown = await checksShown(w.db, who, shop.id, 'practice', {
			ceilings: CEILINGS,
			now: day
		});
		expect(shown.ok && shown.changes[0]!.status).toBe(STATUS.teamLimit);
		// Still in time: it is being checked.
		await w.db
			.update(checkEntry)
			.set({ takenUntil: new Date(day.getTime() + 60_000) })
			.where(eq(checkEntry.documentId, shop.id));
		const going = await checksShown(w.db, who, shop.id, 'practice', {
			ceilings: CEILINGS,
			now: day
		});
		expect(going.ok && going.changes[0]!.status).toBe(STATUS.checking);
	});

	it("works the limit out once for a team's load, and skips the site's month when the team's own decides", async () => {
		const shop = await w.shop(['Editor']);
		await w.db
			.update(organization)
			.set({ checkCapCents: 0 })
			.where(eq(organization.id, shop.orgId));
		const reads = vi.spyOn(w.db, 'select');
		await limitOn(w.db, shop.orgId, day, CEILINGS);
		const decidedByTeam = reads.mock.calls.length;
		reads.mockClear();
		await w.db
			.update(organization)
			.set({ checkCapCents: 2000 })
			.where(eq(organization.id, shop.orgId));
		reads.mockClear();
		await limitOn(w.db, shop.orgId, day, CEILINGS);
		// The team's cap and month, and then the site's month too.
		expect(reads.mock.calls.length).toBe(decidedByTeam + 1);
		reads.mockClear();
		const limits = { ceilings: CEILINGS, now: day, memo: new Map() };
		const [x, y] = [
			await heldFor(w.db, shop.orgId, limits),
			await heldFor(w.db, shop.orgId, limits)
		];
		expect(x).toBe(y);
		expect(reads.mock.calls.length).toBe(decidedByTeam + 1);
		reads.mockRestore();
	});

	it('reads a team whose cap cannot be read as having none to spend', async () => {
		expect(
			(await limitState(w.db, '00000000-0000-4000-8000-000000000000', day, CEILINGS)).onKairan
		).toBe('team');
	});
});

describe('TSK-1E2A52 a sum that is not a number counts as the limit reached', () => {
	it('makes a non-number sum NaN, never nothing spent, and a NaN amount reaches any cap', () => {
		expect(finite(Number.NaN)).toBeNaN();
		expect(finite('not a number')).toBeNaN();
		expect(finite(undefined)).toBeNaN();
		expect(finite(Number.POSITIVE_INFINITY)).toBeNaN();
		expect(finite('12')).toBe(12);
		const rows = merge([
			{
				paidBy: null,
				model: 'claude-opus-5-5',
				checker: 'claude',
				entries: 1,
				tokensIn: 'oops',
				tokensOut: 5
			},
			{
				paidBy: null,
				model: 'claude-opus-5-5',
				checker: 'claude',
				entries: 1,
				tokensIn: 10,
				tokensOut: 5
			}
		]);
		expect(rows).toHaveLength(1);
		expect(rows[0]!.usd).toBeNaN();
		expect(
			stoppedBy(
				{ capCents: 100000, teamUsd: rows[0]!.usd, teamKairanUsd: 0, siteUsd: 0 },
				CEILINGS,
				'team'
			)
		).toBe('team');
		expect(
			merge([
				{ paidBy: null, model: null, checker: 'practice', entries: 1, tokensIn: 40, tokensOut: 100 }
			])[0]!.usd
		).toBeGreaterThan(0);
	});
});

describe('TSK-1E2A52 many held teams, and a lost entry that was paid for', () => {
	const day = D('2026-12-20T12:00:00Z');
	it('is not starved by 601 held teams with one entry each, and the schedule sees only the free team', async () => {
		const free = await w.shop(['Editor']);
		const hold = await w.shop(['Editor']);
		const held = [hold.orgId];
		// Teams are made as rows: only an organisation and one old waiting entry each matter here.
		const [template] = await w.db
			.select()
			.from(organization)
			.where(eq(organization.id, hold.orgId));
		for (let i = 0; i < 600; i++) {
			const [row] = await w.db
				.insert(organization)
				.values({ ...template!, id: crypto.randomUUID(), name: `Held ${i}`, checkCapCents: 0 })
				.returning({ id: organization.id });
			held.push(row!.id);
		}
		await w.db
			.update(organization)
			.set({ checkCapCents: 0 })
			.where(eq(organization.id, hold.orgId));
		await w.db.insert(checkEntry).values(
			held.map((id, i) => ({
				kind: 'pass' as const,
				documentId: hold.id,
				organizationId: id,
				status: 'waiting' as const,
				notBefore: D('2026-12-19T00:00:00Z'),
				enqueuedAt: new Date(D('2026-12-19T00:00:00Z').getTime() + i * 1000)
			}))
		);
		expect(await hasDueNotHeld(w.db, day, CEILINGS)).toBe(false);
		const mine = await enqueueJob(w.db, {
			kind: 'pass',
			documentId: free.id,
			organizationId: free.orgId,
			now: D('2026-12-20T01:00:00Z')
		});
		expect(await hasDueNotHeld(w.db, day, CEILINGS)).toBe(true);
		expect((await drain(w.db, day, practiceDeps({ ceilings: CEILINGS }))).taken).toBe(1);
		const [row] = await w.db.select().from(checkEntry).where(eq(checkEntry.id, mine));
		expect(row!.status).not.toBe('waiting');
		expect(await w.db.$count(checkEntry, eq(checkEntry.status, 'waiting'))).toBeGreaterThanOrEqual(
			601
		);
	}, 60_000);

	it("keeps a lost entry's spend when the new holder finishes it", async () => {
		const shop = await w.shop(['Editor']);
		await enqueueJob(w.db, {
			kind: 'pass',
			documentId: shop.id,
			organizationId: shop.orgId,
			now: D('2026-12-20T00:00:00Z')
		});
		let theirs: Date | null = null;
		const slow = (): Suggester => ({
			...practiceSuggester(),
			usage: () => ({ tokensIn: 1000, tokensOut: 500 }),
			pass: async (steps) => {
				// Another worker takes the entry over and finishes it while this call is out.
				theirs = new Date(day.getTime() + 3_600_000);
				await w.db
					.update(checkEntry)
					.set({
						takenUntil: theirs,
						status: 'done',
						finishedAt: day,
						checker: 'practice',
						tokensIn: 40,
						tokensOut: 30
					})
					.where(eq(checkEntry.documentId, shop.id));
				return steps;
			}
		});
		await drain(w.db, day, practiceDeps({ ceilings: CEILINGS, suggester: slow }));
		const [row] = await w.db.select().from(checkEntry).where(eq(checkEntry.documentId, shop.id));
		// Theirs (40, 30) and this worker's call (1000, 500) both count.
		expect(row).toMatchObject({ status: 'done', tokensIn: 1040, tokensOut: 530 });
	});
});

describe('TSK-1E2A52 pages of teams, and a lost entry with nothing to offer', () => {
	const day = D('2026-12-20T12:00:00Z');
	it('passes over whole pages of held teams, in the take and in the schedule, and takes a free team on a later page', async () => {
		const held: Awaited<ReturnType<World['shop']>>[] = [];
		for (let i = 0; i < 5; i++) {
			const s = await w.shop(['Editor']);
			await w.db.update(organization).set({ checkCapCents: 0 }).where(eq(organization.id, s.orgId));
			await enqueueJob(w.db, {
				kind: 'pass',
				documentId: s.id,
				organizationId: s.orgId,
				now: new Date(D('2026-12-18T00:00:00Z').getTime() + i * 1000)
			});
			held.push(s);
		}
		const free = await w.shop(['Editor']);
		const mine = await enqueueJob(w.db, {
			kind: 'pass',
			documentId: free.id,
			organizationId: free.orgId,
			now: D('2026-12-19T00:00:00Z')
		});
		// Pages of two teams: the free team is on the third page, behind two whole pages of held ones.
		expect(await hasDueNotHeld(w.db, day, CEILINGS, 2)).toBe(true);
		const result = await drain(w.db, day, practiceDeps({ ceilings: CEILINGS, teamPage: 2 }));
		expect(result.taken).toBe(1);
		const [row] = await w.db.select().from(checkEntry).where(eq(checkEntry.id, mine));
		expect(row!.status).not.toBe('waiting');
		for (const s of held)
			expect(
				await w.db.$count(
					checkEntry,
					and(eq(checkEntry.documentId, s.id), eq(checkEntry.status, 'waiting'))
				)
			).toBe(1);
		// Nothing but held teams: both say so, whatever the page size.
		expect(await hasDueNotHeld(w.db, day, CEILINGS, 2)).toBe(false);
		expect((await drain(w.db, day, practiceDeps({ ceilings: CEILINGS, teamPage: 2 }))).taken).toBe(
			0
		);
		for (const s of held) await w.db.delete(checkEntry).where(eq(checkEntry.documentId, s.id));
	});

	it('lets a lost entry be known when a pass has no suggestion to write', async () => {
		const shop = await w.shop(['Editor']);
		await enqueueJob(w.db, {
			kind: 'pass',
			documentId: shop.id,
			organizationId: shop.orgId,
			now: day
		});
		const [entry] = await w.db.select().from(checkEntry).where(eq(checkEntry.documentId, shop.id));
		await expect(
			writeSuggestions(
				w.db,
				{ entry: entry!, lease: new Date(0) },
				{
					ctx: {
						documentId: shop.id,
						organizationId: shop.orgId,
						now: day,
						checker: 'practice',
						practice: true
					},
					outcome: {
						checker: 'practice',
						model: PRACTICE_MODEL,
						tokensIn: 1,
						tokensOut: 1,
						ms: 1,
						misquoted: null,
						now: day
					},
					suggestions: []
				}
			)
		).rejects.toBeInstanceOf(Lost);
	});
});
