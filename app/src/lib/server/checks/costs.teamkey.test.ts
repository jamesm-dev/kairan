/**
 * TSK-BF6306 the limits when a team's key is in use (ADR-0040 rules 8 and 9): the cap may pass Kairan's team ceiling
 * only while the checks run on the team's own key, and a keyless team held by a ceiling does not wake the worker.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkEntry, organization, teamKey } from '#lib/server/db/schema.ts';
import { setTeamKey } from '#lib/server/team/key.ts';
import { keyFailed } from '#lib/server/team/key-health.ts';
import { hasDueNotHeld, limitOn, ownKeys, setCheckCap } from './costs.ts';
import { costsPage } from './costs-page.ts';
import { checkerFor } from './in-use.ts';
import { enqueueJob } from './line.ts';
import { LOCK, world, type World } from './world.fixture.ts';

const offered = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('#lib/server/mediator/scores.ts', async (original) => {
	const actual = await original<typeof import('#lib/server/mediator/scores.ts')>();
	return { ...actual, offeredModels: () => offered.list as never };
});

const PASSED = {
	company: 'anthropic',
	model: 'claude-sonnet-5-5',
	caught: 0.97,
	correct: 0.93,
	failed: 0,
	cases: 60,
	date: '2027-01-05'
};
const CEILINGS = { teamCents: 2000, siteCents: 10000 };
const KEY = ['sk', 'ant', 'api03', 'T'.repeat(40)].join('-');
const D = (iso: string) => new Date(iso);
const day = D('2026-12-20T12:00:00Z');

let w: World;
beforeAll(async () => {
	w = await world();
});
afterAll(() => w.opened.close());

describe('TSK-BF6306 the cap and the team’s own key', () => {
	it('keeps the ceiling while no model is offered, even with a key saved', async () => {
		offered.list = [];
		const shop = await w.shop(['Editor']);
		await setTeamKey(w.db, shop.owner, { provider: 'anthropic', key: KEY }, LOCK, day);
		expect(await setCheckCap(w.db, shop.owner, 5000, day, CEILINGS)).toMatchObject({ ok: false });
		expect(await ownKeys(w.db, [shop.orgId])).toEqual(new Map());
	});

	it('lets the cap pass the ceiling on a key that is used or failing, up to the most, and not with no key or where team keys do not run', async () => {
		offered.list = [PASSED];
		const keyless = await w.shop(['Editor']);
		expect(await setCheckCap(w.db, keyless.owner, 5000, day, CEILINGS)).toMatchObject({
			ok: false
		});

		const shop = await w.shop(['Editor']);
		await setTeamKey(w.db, shop.owner, { provider: 'anthropic', key: KEY }, LOCK, day);
		expect((await ownKeys(w.db, [shop.orgId])).get(shop.orgId)).toMatchObject({
			model: 'claude-sonnet-5-5',
			failing: false
		});
		expect(await setCheckCap(w.db, shop.owner, 5000, day, CEILINGS)).toEqual({ ok: true });
		const [row] = await w.db.select().from(organization).where(eq(organization.id, shop.orgId));
		expect(row!.checkCapCents).toBe(5000);
		// Never past the most the database allows.
		expect(await setCheckCap(w.db, shop.owner, 10_000_001, day, CEILINGS)).toMatchObject({
			ok: false
		});

		// A failing key is counted as the team's own, as its checks wait for it.
		await keyFailed(w.db, shop.orgId, 'refused', day);
		expect((await ownKeys(w.db, [shop.orgId])).get(shop.orgId)).toMatchObject({ failing: true });
		// A failing key is still the key that runs the checks (they wait for it): the cap may stand past the ceiling.
		expect(await setCheckCap(w.db, shop.owner, 6000, day, CEILINGS)).toEqual({ ok: true });
		// With the settings not letting a team key run, it is Kairan's key that pays.
		const refused = await setCheckCap(w.db, shop.owner, 7000, day, CEILINGS, false);
		expect(refused).toMatchObject({ ok: false });
	});

	it('names no key of a company with no offered model', async () => {
		offered.list = [PASSED];
		const shop = await w.shop(['Editor']);
		await setTeamKey(
			w.db,
			shop.owner,
			{ provider: 'openai', key: 'sk-proj-' + 'A'.repeat(30) },
			LOCK,
			day
		);
		expect(await ownKeys(w.db, [shop.orgId])).toEqual(new Map());
		expect(await w.db.$count(teamKey, eq(teamKey.organizationId, shop.orgId))).toBe(1);
	});
});

describe('TSK-BF6306 who the limits count a team’s entries for', () => {
	const spendOver = async (orgId: string, documentId: string, usd: number) => {
		// Opus 5.5 is $20 a million output tokens: this many tokens cost `usd` on Kairan's key.
		await w.db.insert(checkEntry).values({
			kind: 'pass',
			documentId,
			organizationId: orgId,
			status: 'done',
			notBefore: day,
			enqueuedAt: day,
			finishedAt: day,
			model: 'claude-opus-5-5',
			tokensIn: 0,
			tokensOut: Math.round((usd / 20) * 1_000_000),
			paidBy: null,
			checker: 'claude'
		});
	};

	it('holds a keyless team by Kairan’s ceiling, and a team on its own key only by its cap', async () => {
		offered.list = [PASSED];
		const keyless = await w.shop(['Editor']);
		const own = await w.shop(['Editor']);
		await setTeamKey(w.db, own.owner, { provider: 'anthropic', key: KEY }, LOCK, day);
		for (const s of [keyless, own]) {
			await w.db
				.update(organization)
				.set({ checkCapCents: 5000 })
				.where(eq(organization.id, s.orgId));
			// $25 spent this month: over Kairan's $20 team ceiling, under the team's $50 cap.
			await spendOver(s.orgId, s.id, 25);
		}
		expect(await limitOn(w.db, keyless.orgId, day, CEILINGS)).toBe('team');
		expect(await limitOn(w.db, own.orgId, day, CEILINGS)).toBeNull();
		// With the settings not letting a team key run (MEDIATOR=practice, or a laptop), Kairan's ceiling holds.
		expect(await limitOn(w.db, own.orgId, day, CEILINGS, false)).toBe('team');
	});

	it('does not wake the worker every minute for a keyless team a ceiling holds', async () => {
		offered.list = [PASSED];
		await w.db.delete(checkEntry);
		const keyless = await w.shop(['Editor']);
		await spendOver(keyless.orgId, keyless.id, 25);
		await w.db
			.update(organization)
			.set({ checkCapCents: 5000 })
			.where(eq(organization.id, keyless.orgId));
		await enqueueJob(w.db, {
			kind: 'pass',
			documentId: keyless.id,
			organizationId: keyless.orgId,
			now: day
		});
		expect(await hasDueNotHeld(w.db, day, CEILINGS)).toBe(false);
		// The same entry on a team whose own key pays is not held by the ceiling: it wakes the worker.
		const own = await w.shop(['Editor']);
		await setTeamKey(w.db, own.owner, { provider: 'anthropic', key: KEY }, LOCK, day);
		await enqueueJob(w.db, {
			kind: 'pass',
			documentId: own.id,
			organizationId: own.orgId,
			now: day
		});
		expect(await hasDueNotHeld(w.db, day, CEILINGS)).toBe(true);
	});
});

describe('TSK-BF6306 which checker a team is on, for the words on its pages', () => {
	it('is Claude for a team whose own key runs its checks, even when Kairan has no key of its own', async () => {
		offered.list = [PASSED];
		const own = await w.shop(['Editor']);
		await setTeamKey(w.db, own.owner, { provider: 'anthropic', key: KEY }, LOCK, day);
		const keyless = await w.shop(['Editor']);
		const hosted = { setting: undefined, hosted: true, ownerKey: undefined, teamKeys: true };
		expect(await checkerFor(w.db, own.id, hosted)).toBe('claude');
		expect(await checkerFor(w.db, keyless.id, hosted)).toBe('off');
		// The settings do not let a team key run (MEDIATOR=practice): the setting's own checker.
		expect(
			await checkerFor(w.db, own.id, { ...hosted, setting: 'practice', teamKeys: false })
		).toBe('practice');
		expect(await checkerFor(w.db, own.id, { ...hosted, teamKeys: false })).toBe('off');
		// Kairan's own key runs Claude for everyone else.
		expect(await checkerFor(w.db, keyless.id, { ...hosted, ownerKey: 'k' })).toBe('claude');
		// No model offered: the saved key is not used, and the page says what is true.
		offered.list = [];
		expect(await checkerFor(w.db, own.id, hosted)).toBe('off');
		// An address that is not a document id: the setting's checker, with no lookup to fail.
		offered.list = [PASSED];
		expect(await checkerFor(w.db, 'abc', hosted)).toBe('off');
		expect(await checkerFor(w.db, own.id.toUpperCase(), hosted)).toBe('claude');
	});
});

describe('TSK-BF6306 the Costs page says whose key runs the checks', () => {
	it('says the team’s own key runs them, and Kairan’s ceiling no longer applies, only for a team whose key is in use', async () => {
		offered.list = [PASSED];
		const own = await w.shop(['Editor']);
		await setTeamKey(w.db, own.owner, { provider: 'anthropic', key: KEY }, LOCK, day);
		const keyless = await w.shop(['Editor']);
		const limits = { ceilings: CEILINGS, now: day };
		expect(await costsPage(w.db, own.orgId, limits)).toMatchObject({
			ownKey: true,
			ceilingHolds: false
		});
		expect(await costsPage(w.db, keyless.orgId, limits)).toMatchObject({ ownKey: false });
		// The settings do not let a team key run here: the page tells the Kairan story.
		expect(await costsPage(w.db, own.orgId, { ...limits, teamKeys: false })).toMatchObject({
			ownKey: false
		});
		// Past Kairan's ceiling but under its own cap: held on Kairan's key, free on its own.
		await w.db
			.update(organization)
			.set({ checkCapCents: 5000 })
			.where(eq(organization.id, own.orgId));
		await w.db.insert(checkEntry).values({
			kind: 'pass',
			documentId: own.id,
			organizationId: own.orgId,
			status: 'done',
			notBefore: day,
			enqueuedAt: day,
			finishedAt: day,
			model: 'claude-opus-5-5',
			tokensIn: 0,
			tokensOut: 1_250_000,
			paidBy: null,
			checker: 'claude'
		});
		expect((await costsPage(w.db, own.orgId, limits)).limit).toBeNull();
		expect((await costsPage(w.db, own.orgId, { ...limits, teamKeys: false })).limit).toBe('team');
	});
});
