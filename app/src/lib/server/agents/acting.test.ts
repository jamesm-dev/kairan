import { and, eq, gte } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { record } from '#lib/server/db/record.ts';
import { event, membership } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { kick, setKicker } from '#lib/server/checks/kick.ts';
import { advanceDocument } from '#lib/server/rounds/index.ts';
import { at, shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { actingThrough, currentActing, markedFor, withEvidence, type Acting } from './acting.ts';

describe('an agent acting for a person (TSK-6A5C61)', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit } = shops(db);

	const labelOf = async (accountId: string) =>
		(await db().select().from(membership).where(eq(membership.accountId, accountId)))[0]!.label;
	const acting = (label: string, organizationId = 'team'): Acting => ({
		accountId: 'x',
		organizationId,
		label,
		tokenId: 'token',
		tokenName: 'My helper'
	});
	const entry = (s: { id: string; orgId: string }, actorLabel: string, type = 'note') => ({
		documentId: s.id,
		organizationId: s.orgId,
		type,
		actorLabel,
		at: T0
	});
	const last = async (n: number) => (await db().select().from(event).orderBy(event.id)).slice(-n);

	it('knows nothing of an agent outside actingThrough, and keeps it across awaits inside', async () => {
		expect(currentActing()).toBeNull();
		await actingThrough(acting('A'), async () => {
			await new Promise((r) => setTimeout(r, 1));
			expect(currentActing()?.acting.label).toBe('A');
			expect(currentActing()?.evidence).toBeNull();
			await withEvidence('  Yes, send it.  ', async () => {
				await Promise.resolve();
				expect(currentActing()?.evidence).toBe('Yes, send it.');
			});
			expect(currentActing()?.evidence).toBeNull();
		});
		expect(currentActing()).toBeNull();
		// Words with nobody acting go nowhere.
		expect(withEvidence('hello', () => currentActing())).toBeNull();
	});

	it('marks only the entries of the person acting', () => {
		const frame = { acting: acting('Member 2'), evidence: 'Yes.' };
		const out = markedFor(
			[
				{ actorLabel: 'Member 2', organizationId: 'team', viaAgent: false },
				{ actorLabel: 'Kairan', organizationId: 'team', viaAgent: false },
				{ actorLabel: 'Member 3', organizationId: 'team', viaAgent: false },
				// The same label in another team is somebody else.
				{ actorLabel: 'Member 2', organizationId: 'other', viaAgent: false }
			],
			frame
		);
		expect(out.map((e) => e.viaAgent)).toEqual([true, false, false, false]);
		expect(out[0]).toMatchObject({ agentName: 'My helper', evidence: 'Yes.' });
		expect(out[1]).not.toHaveProperty('agentName');
	});

	it('marks what record() writes for the person, with evidence only inside withEvidence', async () => {
		const s = await shop(['Editor', 'Viewer'], { gated: false });
		const mine = await labelOf(s.people[0]!);
		const other = await labelOf(s.people[1]!);
		await actingThrough(acting(mine, s.orgId), async () => {
			await record(
				db(),
				[
					entry(s, mine, 'a'),
					entry(s, 'Kairan', 'b'),
					entry(s, 'Practice checker', 'c'),
					entry(s, other, 'd')
				],
				() => Promise.resolve()
			);
			await withEvidence('Yes, do it.', () =>
				record(
					db(),
					() => [entry(s, mine, 'e'), entry(s, 'Kairan', 'f')],
					() => Promise.resolve()
				)
			);
		});
		await record(db(), [entry(s, mine, 'g')], () => Promise.resolve());
		const rows = await last(7);
		const shown = rows.map((r) => [r.type, r.viaAgent, r.agentName, r.evidence]);
		expect(shown).toEqual([
			['a', true, 'My helper', null],
			['b', false, null, null],
			['c', false, null, null],
			['d', false, null, null],
			['e', true, 'My helper', 'Yes, do it.'],
			['f', false, null, null],
			['g', false, null, null]
		]);
	});

	it("never marks what Kairan writes, even under the person's own label inside the context", async () => {
		const s = await shop(['Editor'], { gated: false });
		const mine = await labelOf(s.people[0]!);
		setKicker(() => record(db(), [entry(s, mine, 'checked')], () => Promise.resolve()));
		try {
			await actingThrough(acting(mine, s.orgId), async () => {
				await kick();
			});
		} finally {
			setKicker(null);
		}
		// kick() runs in the same context, and still the checker's entry is not the person's.
		expect((await last(1))[0]).toMatchObject({ type: 'checked', viaAgent: false, agentName: null });
	});

	it("does not mark the round that closes inside the person's request", async () => {
		const s = await shop(['Editor', 'Approver']);
		const [ben] = s.people as [string, string];
		const mine = await labelOf(ben);
		await submit(s, ben, TEXT.replace('Count', 'Counted'), 'Because.', T0);
		// The round closes while Ben's agent is asking for something else.
		await actingThrough(acting(mine, s.orgId), async () => {
			await withEvidence('Yes, close it.', () => advanceDocument(db(), s.id, at(48)));
		});
		const rows = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), gte(event.at, at(40))));
		expect(rows.map((r) => r.type)).toContain('change.agreed');
		expect(rows.filter((r) => r.actorLabel === mine).length).toBeGreaterThan(0);
		for (const r of rows)
			expect([r.type, r.viaAgent, r.agentName, r.evidence]).toEqual([r.type, false, null, null]);
	});

	it('refuses an entry that is marked half way, in the database itself', async () => {
		const s = await shop(['Editor'], { gated: false });
		const base = { ...entry(s, 'A'), at: at(0) };
		for (const bad of [
			{ viaAgent: true },
			{ viaAgent: false, agentName: 'Name' },
			{ viaAgent: false, evidence: 'Words' },
			{ viaAgent: true, agentName: null, evidence: 'Words' }
		])
			await expect(
				db()
					.insert(event)
					.values({ ...base, ...bad })
			).rejects.toThrow();
		await expect(
			db()
				.insert(event)
				.values({ ...base, viaAgent: true, agentName: 'Name', evidence: 'Words' })
		).resolves.toBeDefined();
	});
});
