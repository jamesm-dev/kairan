import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { draft, event, section } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { noticesFor } from '#lib/server/notices/read.ts';
import { at, shops, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { reopenView, requestReopen } from '#lib/server/rounds/reopen.ts';
import { memberOf } from '#lib/server/team/index.ts';
import {
	draftSince,
	openEditor,
	rebaseDraft,
	reviewDraft,
	saveDraft,
	useDraftOnNew
} from './index.ts';
import { baseSteps, touchedSteps } from './since.ts';

/** TSK-D7EB30, TSK-CAC64D: a draft keeps the text it started from, and knows what moved under it. */
describe('drafts that know the ground moved', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, versionOf } = shops(db);

	const stepIds = async (documentId: string) =>
		(
			await db()
				.select({ id: section.id })
				.from(section)
				.where(eq(section.documentId, documentId))
				.orderBy(section.position)
		).map((r) => r.id);
	const stored = async (documentId: string, accountId: string) =>
		(
			await db()
				.select()
				.from(draft)
				.where(and(eq(draft.documentId, documentId), eq(draft.accountId, accountId)))
		)[0]!;
	const keep = async (documentId: string, who: string, text: string, now = at(1)) => {
		const done = await saveDraft(
			db(),
			who,
			documentId,
			{ text, baseVersion: await versionOf(documentId) },
			now
		);
		expect(done.ok).toBe(true);
	};
	const FIRST = '1. Open the shop early\n2. Count the till\n3. Lock the door\n';
	const SECOND = '1. Open the shop\n2. Count the till twice\n3. Lock the door\n';

	it('stores the base on the first save and the steps it changes on every save', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		const [one, two] = await stepIds(s.id);
		await keep(s.id, who, FIRST);
		const first = await stored(s.id, who);
		expect(first.baseText).toBe(TEXT);
		expect(first.touched).toBe(one);
		// Saved again: the base stays, the steps follow the words.
		await keep(s.id, who, SECOND.replace('3. Lock the door', '3. Lock up'), at(2));
		const again = await stored(s.id, who);
		expect(again.baseText).toBe(TEXT);
		expect(again.touched!.split(' ').sort()).toEqual([two, (await stepIds(s.id))[2]].sort());
		// Nothing changed, a list renumbered, and blank space are no change.
		await keep(s.id, who, TEXT + '\n\n', at(3));
		expect((await stored(s.id, who)).touched).toBe('');
		await keep(s.id, who, '2. Open the shop\n3. Count the till\n4. Lock the door\n', at(4));
		expect((await stored(s.id, who)).touched).toBe('');
	});

	it('resets the base on a rebase, and leaves a draft saved before this with no base', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		await keep(s.id, ana, FIRST);
		expect((await submit(s, ben, SECOND, 'Twice.', at(2))).ok).toBe(true);
		const old = await stored(s.id, ana);
		expect(old.baseVersion).toBe(1);
		expect((await openEditor(db(), ana, s.id))!.stale).toBe(true);
		// Saved again on the old version, it still has its own base.
		await saveDraft(db(), ana, s.id, { text: FIRST + 'More.\n', baseVersion: 1 }, at(3));
		expect((await stored(s.id, ana)).baseText).toBe(TEXT);
		const rebased = await saveDraft(
			db(),
			ana,
			s.id,
			{ text: FIRST, baseVersion: 1, rebase: true },
			at(4)
		);
		expect(rebased.ok).toBe(true);
		const now = await stored(s.id, ana);
		expect(now.baseText).toBe(SECOND);
		expect(now.baseVersion).toBe(2);
		// A draft saved before drafts kept their base: no base, no list, today's warning.
		await db()
			.update(draft)
			.set({ baseText: null, touched: null, baseVersion: 1 })
			.where(and(eq(draft.documentId, s.id), eq(draft.accountId, ana)));
		expect(await draftSince(db(), ana, s.id)).toBeNull();
		await saveDraft(db(), ana, s.id, { text: FIRST, baseVersion: 2 }, at(5));
		expect((await stored(s.id, ana)).baseText).toBeNull();
		expect((await stored(s.id, ana)).touched).toBeNull();
		expect((await openEditor(db(), ana, s.id))!.stale).toBe(true);
	});

	it('lists what became official since the base: who, when, why, the old words and the new', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		await keep(s.id, ana, FIRST);
		expect(await draftSince(db(), ana, s.id)).toBeNull();
		expect((await submit(s, ben, SECOND, 'Twice is safer.', at(2))).ok).toBe(true);
		const view = (await draftSince(db(), ana, s.id))!;
		expect(view.clashes).toEqual([]);
		expect(view.cannot).toBe(false);
		expect(view.since.more).toBe(0);
		const labels = (await memberOf(db(), ben))!.label;
		expect(view.since.steps).toHaveLength(1);
		expect(view.since.steps[0]).toMatchObject({
			before: '2. Count the till\n',
			after: '2. Count the till twice\n',
			official: { who: labels, at: at(2), why: 'Twice is safer.' }
		});
		// Someone else sees nothing of it.
		expect(await draftSince(db(), ben, s.id)).toBeNull();
	});

	it('uses the draft on the new version: newer words stay in every step the draft did not change', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		const [one] = await stepIds(s.id);
		await keep(s.id, ana, FIRST);
		await submit(s, ben, SECOND, 'Twice.', at(2));
		const saved = (await stored(s.id, ana)).savedAt.toISOString();
		const done = await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: {} }, at(3));
		expect(done).toEqual({ ok: true });
		const now = await stored(s.id, ana);
		expect(now.text).toBe('1. Open the shop early\n2. Count the till twice\n3. Lock the door\n');
		expect(now.baseVersion).toBe(2);
		expect(now.baseText).toBe(SECOND);
		expect(now.touched).toBe(one);
		expect((await openEditor(db(), ana, s.id))!.stale).toBe(false);
		expect(await draftSince(db(), ana, s.id)).toBeNull();
		// Nothing was written to the record by it.
		const review = (await reviewDraft(db(), ana, s.id))!;
		expect(review.changes).toHaveLength(1);
		expect(review.replaces).toEqual([null]);
	});

	it('shows a step both changed side by side, refuses until it is chosen, and says what it replaces', async () => {
		for (const choice of ['mine', 'theirs'] as const) {
			const s = await shop(['Editor', 'Editor'], { gated: false });
			const [ana, ben] = s.people as [string, string];
			const two = (await stepIds(s.id))[1]!;
			await keep(
				s.id,
				ana,
				'1. Open the shop\n2. Count the till and the float\n3. Lock the door\n'
			);
			await submit(s, ben, SECOND, 'Twice.', at(2));
			const view = (await draftSince(db(), ana, s.id))!;
			expect(view.clashes).toEqual([
				{
					id: two,
					base: '2. Count the till\n',
					mine: '2. Count the till and the float\n',
					theirs: '2. Count the till twice\n'
				}
			]);
			const saved = (await stored(s.id, ana)).savedAt.toISOString();
			// No choice: refused in words, and the draft is as it was.
			const before = await stored(s.id, ana);
			const refused = await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: {} }, at(3));
			expect(refused).toMatchObject({ ok: false });
			expect((refused as { problem: string }).problem).toMatch(/Choose whose words/);
			// A choice for something that is not a clash, or not a choice, is no choice.
			expect(
				(
					await useDraftOnNew(
						db(),
						ana,
						s.id,
						{ savedAt: saved, choices: { [two]: 'both', [s.id]: 'mine' } },
						at(3)
					)
				).ok
			).toBe(false);
			expect(await stored(s.id, ana)).toEqual(before);

			expect(
				await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: { [two]: choice } }, at(3))
			).toEqual({ ok: true });
			const now = await stored(s.id, ana);
			const review = (await reviewDraft(db(), ana, s.id))!;
			if (choice === 'theirs') {
				expect(now.text).toBe(SECOND);
				expect(review.changes).toEqual([]);
			} else {
				expect(now.text).toBe(
					'1. Open the shop\n2. Count the till and the float\n3. Lock the door\n'
				);
				expect(now.touched).toBe(two);
				expect(now.kept).toBe(two);
				expect(review.changes).toHaveLength(1);
				expect(review.replaces[0]).toMatchObject({
					who: (await memberOf(db(), ben))!.label,
					at: at(2)
				});
				// The mark stays through another save.
				await keep(s.id, ana, now.text + '\n', at(4));
				expect((await reviewDraft(db(), ana, s.id))!.replaces[0]).not.toBeNull();
			}
		}
	});

	it('puts a step back that the draft changed and someone else took out, only when asked', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		await keep(s.id, ana, '1. Open the shop\n2. Count the till\n3. Lock the door and the gate\n');
		await submit(s, ben, '1. Open the shop\n2. Count the till\n', 'No need.', at(2));
		const view = (await draftSince(db(), ana, s.id))!;
		expect(view.clashes).toMatchObject([{ id: 'gone:2', theirs: null }]);
		expect(view.since.steps[0]).toMatchObject({ id: null, after: null });
		expect(view.since.steps[0]!.official).toMatchObject({ why: 'No need.' });
		const saved = (await stored(s.id, ana)).savedAt.toISOString();
		const gone = await useDraftOnNew(
			db(),
			ana,
			s.id,
			{ savedAt: saved, choices: { 'gone:2': 'theirs' } },
			at(3)
		);
		expect(gone.ok).toBe(true);
		expect((await stored(s.id, ana)).text).toBe('1. Open the shop\n2. Count the till\n');
	});

	it('keeps the draft’s step when its author says so, though someone took it out', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		await keep(s.id, ana, '1. Open the shop\n2. Count the till\n3. Lock the door and the gate\n');
		await submit(s, ben, '1. Open the shop\n2. Count the till\n', 'No need.', at(2));
		const saved = (await stored(s.id, ana)).savedAt.toISOString();
		const done = await useDraftOnNew(
			db(),
			ana,
			s.id,
			{ savedAt: saved, choices: { 'gone:2': 'mine' } },
			at(3)
		);
		expect(done.ok).toBe(true);
		expect((await stored(s.id, ana)).text).toBe(
			'1. Open the shop\n2. Count the till\n3. Lock the door and the gate\n'
		);
	});

	const reopen = async (documentId: string, who: string, sectionId: string, words: string) =>
		requestReopen(
			db(),
			who,
			{
				documentId,
				sectionId,
				seen: (await reopenView(db(), who, documentId, sectionId))!.seen,
				words,
				reason: 'Reworded.'
			},
			at(2)
		);
	const REWORD = '2. Two people count the cash together\n';
	const MINE = '1. Open the shop\n2. Count the till and the float\n3. Lock the door\n';

	it('finds a step again that was reopened and reworded: the clash is on that step, and "mine" gives one step, not two', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		const two = (await stepIds(s.id))[1]!;
		await keep(s.id, ana, MINE);
		expect(await reopen(s.id, ben, two, '2. Two people count the cash together')).toMatchObject({
			ok: true
		});
		expect(await stepIds(s.id)).toHaveLength(3);
		const view = (await draftSince(db(), ana, s.id))!;
		expect(view.clashes).toEqual([
			{
				id: two,
				base: '2. Count the till\n',
				mine: '2. Count the till and the float\n',
				theirs: REWORD
			}
		]);
		expect(view.since.steps[0]).toMatchObject({ id: two, after: REWORD });
		const saved = (await stored(s.id, ana)).savedAt.toISOString();
		expect(
			await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: { [two]: 'mine' } }, at(3))
		).toEqual({ ok: true });
		const now = await stored(s.id, ana);
		expect(now.text).toBe(MINE);
		expect(now.touched).toBe(two);
		expect(now.kept).toBe(two);
		const review = (await reviewDraft(db(), ana, s.id))!;
		// Too different to pair: the step taken out and the new one put in, the first saying whose it replaces.
		expect(review.changes.map((c) => c.type)).toEqual(['remove', 'add']);
		expect(review.replaces[0]).toMatchObject({
			who: (await memberOf(db(), ben))!.label,
			at: at(2),
			undoes: false
		});
		// The record says nothing for a step (a section with no entry): it is still marked, without a name.
		const id = '3f1d2b64-0000-4000-8000-0000000000bb';
		await db()
			.insert(section)
			.values({
				id,
				documentId: s.id,
				position: 3,
				kind: 'step',
				text: '4. Sweep up\n',
				reviewedAt: at(2)
			});
		await db()
			.update(draft)
			.set({ text: now.text + '4. Sweep up the floor\n', touched: id, kept: id })
			.where(and(eq(draft.documentId, s.id), eq(draft.accountId, ana)));
		const marked = (await reviewDraft(db(), ana, s.id))!;
		const at4 = marked.changes.findIndex((c) => c.type === 'edit' && c.id === id);
		expect(marked.replaces[at4]).toEqual({ who: null, at: null, undoes: false });
	});

	it('shows a step the draft fully reworded as its words, never as taking it out, and the newer words never drop unseen ones', async () => {
		for (const choice of ['mine', 'theirs'] as const) {
			const s = await shop(['Editor', 'Editor'], { gated: false });
			const [ana, ben] = s.people as [string, string];
			const two = (await stepIds(s.id))[1]!;
			await keep(s.id, ana, '1. Open the shop\n' + REWORD + '3. Lock the door\n');
			await submit(s, ben, SECOND, 'Twice.', at(2));
			const view = (await draftSince(db(), ana, s.id))!;
			expect(view.clashes).toMatchObject([{ id: two, mine: REWORD }]);
			const saved = (await stored(s.id, ana)).savedAt.toISOString();
			expect(
				await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: { [two]: choice } }, at(3))
			).toEqual({ ok: true });
			const text = (await stored(s.id, ana)).text;
			expect(text).toBe(
				choice === 'mine' ? '1. Open the shop\n' + REWORD + '3. Lock the door\n' : SECOND
			);
			expect(text.split('\n').filter((l) => l.startsWith('2.'))).toHaveLength(1);
		}
	});

	it('says a step put back undoes the removal of the person who took it out', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		await keep(s.id, ana, '1. Open the shop\n2. Count the till\n3. Lock the door and the gate\n');
		await submit(s, ben, '1. Open the shop\n2. Count the till\n', 'No need.', at(2));
		const saved = (await stored(s.id, ana)).savedAt.toISOString();
		expect(
			await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: { 'gone:2': 'mine' } }, at(3))
		).toEqual({ ok: true });
		const review = (await reviewDraft(db(), ana, s.id))!;
		expect(review.changes).toHaveLength(1);
		expect(review.replaces[0]).toMatchObject({
			who: (await memberOf(db(), ben))!.label,
			at: at(2),
			undoes: true
		});
	});

	it('does not offer a step as a clash again once it was chosen, when the document moves on another step', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		const [, two] = await stepIds(s.id);
		await keep(s.id, ana, MINE);
		await submit(s, ben, SECOND, 'Twice.', at(2));
		let saved = (await stored(s.id, ana)).savedAt.toISOString();
		await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: { [two!]: 'mine' } }, at(3));
		await submit(
			s,
			ben,
			SECOND.replace('3. Lock the door', '3. Lock the door and window'),
			'More.',
			at(4)
		);
		expect((await draftSince(db(), ana, s.id))!.clashes).toEqual([]);
		saved = (await stored(s.id, ana)).savedAt.toISOString();
		expect(await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: {} }, at(5))).toEqual({
			ok: true
		});
		expect((await stored(s.id, ana)).text).toBe(
			MINE.replace('3. Lock the door', '3. Lock the door and window')
		);
	});

	it('refuses to put a draft on a newer version when it is not behind', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		await keep(s.id, who, FIRST);
		const saved = (await stored(s.id, who)).savedAt.toISOString();
		const done = await useDraftOnNew(db(), who, s.id, { savedAt: saved, choices: {} }, at(3));
		expect(done).toMatchObject({ ok: false });
		expect((await stored(s.id, who)).savedAt.toISOString()).toBe(saved);
	});

	it('keeps where the base starts: after the newest entry then, moved on by a rebase', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		await keep(s.id, ana, FIRST);
		const first = await stored(s.id, ana);
		const newest = async () =>
			Number(
				(
					await db()
						.select({ id: sql<number>`max(${event.id})` })
						.from(event)
						.where(eq(event.documentId, s.id))
				)[0]!.id
			);
		expect(first.baseEventId).toBe(await newest());
		await submit(s, ben, SECOND, 'Twice.', at(2));
		await keep(s.id, ana, FIRST + 'More.\n', at(3));
		expect((await stored(s.id, ana)).baseEventId).toBe(first.baseEventId);
		const saved = (await stored(s.id, ana)).savedAt.toISOString();
		await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: {} }, at(4));
		expect((await stored(s.id, ana)).baseEventId).toBe(await newest());
	});

	it('sending the same page to "use my draft" twice puts the newer words back over nothing', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		await keep(s.id, ana, FIRST);
		await submit(s, ben, SECOND, 'Twice.', at(2));
		const sent = { text: FIRST, baseVersion: 1, choices: {} };
		expect(await rebaseDraft(db(), ana, s.id, sent, at(3))).toEqual({ ok: true });
		const merged = (await stored(s.id, ana)).text;
		expect(merged).toBe('1. Open the shop early\n2. Count the till twice\n3. Lock the door\n');
		const again = await rebaseDraft(db(), ana, s.id, sent, at(4));
		expect(again).toMatchObject({ ok: false });
		expect(await stored(s.id, ana)).toMatchObject({ text: merged, savedAt: at(3) });
		// A draft with no base keeps being moved as it always was.
		await db()
			.update(draft)
			.set({ baseText: null, touched: null, baseEventId: null, baseVersion: 1 })
			.where(and(eq(draft.documentId, s.id), eq(draft.accountId, ana)));
		expect(await rebaseDraft(db(), ana, s.id, sent, at(5))).toEqual({ ok: true });
		expect((await stored(s.id, ana)).baseVersion).toBe(2);
	});

	it('marks a put-back step only while an added step resembles the removed one', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		const three = (await stepIds(s.id))[2]!;
		const BACK = '1. Open the shop\n2. Count the till\n3. Lock the door and the gate\n';
		await keep(s.id, ana, BACK);
		await submit(s, ben, '1. Open the shop\n2. Count the till\n', 'No need.', at(2));
		const saved = (await stored(s.id, ana)).savedAt.toISOString();
		await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: { 'gone:2': 'mine' } }, at(3));
		// The removed section's id is what is kept, and touched holds ids of steps only.
		expect((await stored(s.id, ana)).kept).toBe(three);
		expect((await stored(s.id, ana)).touched).toBe('');
		const undoes = async () =>
			(await reviewDraft(db(), ana, s.id))!.replaces.filter((r) => r?.undoes).length;
		expect(await undoes()).toBe(1);
		// An unrelated new step after it gets no mark of its own.
		await keep(s.id, ana, BACK + '4. Sweep up the floor\n', at(4));
		const review = (await reviewDraft(db(), ana, s.id))!;
		expect(review.changes.map((c) => c.type)).toEqual(['add', 'add']);
		expect(review.replaces.map((r) => r?.undoes ?? null)).toEqual([true, null]);
		// Without the put-back step the mark is gone.
		await keep(s.id, ana, '1. Open the shop\n2. Count the till\n4. Sweep up the floor\n', at(5));
		expect(await undoes()).toBe(0);
	});

	it('refuses words from a page older than the saved draft, and stores nothing', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		await keep(s.id, ana, FIRST);
		await submit(s, ben, SECOND, 'Twice.', at(2));
		const older = (await stored(s.id, ana)).savedAt.toISOString();
		const sent = { text: FIRST, baseVersion: 1, choices: {}, seen: older };
		expect(await rebaseDraft(db(), ana, s.id, sent, at(3))).toEqual({ ok: true });
		const merged = await stored(s.id, ana);
		// The same page again, and a save from it: both refused in plain words, the stored draft untouched.
		for (const done of [
			await rebaseDraft(db(), ana, s.id, sent, at(4)),
			await saveDraft(db(), ana, s.id, { text: FIRST, baseVersion: 2, seen: older }, at(4)),
			await saveDraft(db(), ana, s.id, { text: FIRST, baseVersion: 2, seen: '' }, at(4))
		]) {
			expect(done).toMatchObject({ ok: false });
			expect((done as { problem: string }).problem).toMatch(/older than your saved draft/);
		}
		expect(await stored(s.id, ana)).toEqual(merged);
		// A save from the page that saw the stored draft goes through.
		expect(
			(
				await saveDraft(
					db(),
					ana,
					s.id,
					{ text: merged.text + '\n', baseVersion: 2, seen: merged.savedAt.toISOString() },
					at(5)
				)
			).ok
		).toBe(true);
	});

	it('tells a step put back that someone took out even when it was renumbered before it was removed', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		const three = (await stepIds(s.id))[2]!;
		await keep(s.id, ana, '1. Open the shop\n2. Count the till\n3. Lock the door and the gate\n');
		// A step above renumbers the one below, then the one below is taken out.
		await submit(
			s,
			ben,
			'1. Early\n2. Open the shop\n3. Count the till\n4. Lock the door\n',
			'Early.',
			at(2)
		);
		await submit(s, ben, '1. Early\n2. Open the shop\n3. Count the till\n', 'No need.', at(3));
		const saved = (await stored(s.id, ana)).savedAt.toISOString();
		const view = (await draftSince(db(), ana, s.id))!;
		expect(view.since.steps.find((x) => x.id === null)?.official).toMatchObject({
			why: 'No need.'
		});
		expect(
			await useDraftOnNew(db(), ana, s.id, { savedAt: saved, choices: { 'gone:2': 'mine' } }, at(4))
		).toEqual({ ok: true });
		expect((await stored(s.id, ana)).kept).toBe(three);
	});

	it('refuses a draft that was saved again since the page was shown, and anyone else’s', async () => {
		const s = await shop(['Editor', 'Editor', 'Viewer'], { gated: false });
		const [ana, ben, vi] = s.people as [string, string, string];
		await keep(s.id, ana, FIRST);
		await submit(s, ben, SECOND, 'Twice.', at(2));
		const shown = (await stored(s.id, ana)).savedAt.toISOString();
		await saveDraft(db(), ana, s.id, { text: FIRST + 'More.\n', baseVersion: 1 }, at(3));
		expect((await useDraftOnNew(db(), ana, s.id, { savedAt: shown, choices: {} }, at(4))).ok).toBe(
			false
		);
		for (const who of [vi, s.owner]) {
			const done = await useDraftOnNew(db(), who, s.id, { savedAt: shown, choices: {} }, at(4));
			expect(done.ok).toBe(false);
		}
	});

	it('tells the author of a draft when a change touches a step in it, never the person who made it', async () => {
		const s = await shop(['Editor', 'Editor', 'Editor'], { gated: false });
		const [ana, ben, cat] = s.people as [string, string, string];
		await keep(s.id, ana, FIRST); // step 1
		await keep(s.id, cat, TEXT.replace('3. Lock the door', '3. Lock the door twice')); // step 3
		await keep(s.id, ben, SECOND); // step 2, the one who changes it
		expect((await submit(s, ben, SECOND, 'Twice.', at(2))).ok).toBe(true);
		const kinds = async (who: string) =>
			(await noticesFor(db(), who, { limit: 20, now: at(3) })).items
				.filter((i) => i.documentId === s.id)
				.map((i) => i.kind);
		// Ana's draft changes step 1 only and Cat's step 3: neither is touched. They hear the plain news.
		expect(await kinds(ana)).not.toContain('draft_overtaken');
		expect(await kinds(cat)).not.toContain('draft_overtaken');
		expect(await kinds(ben)).not.toContain('official');
		// A change to step 1 now overtakes Ana's draft, and not Cat's.
		expect(
			(
				await submit(
					s,
					ben,
					SECOND.replace('1. Open the shop', '1. Unlock the shop'),
					'Wording.',
					at(4)
				)
			).ok
		).toBe(true);
		const told = async (who: string) =>
			(await noticesFor(db(), who, { limit: 20, now: at(5) })).items
				.filter((i) => i.documentId === s.id)
				.map((i) => i.kind);
		expect(await told(ana)).toContain('draft_overtaken');
		expect(await told(cat)).not.toContain('draft_overtaken');
		expect(await told(ben)).not.toContain('draft_overtaken');
	});

	it('works out the steps a draft changes in time that grows with the text, not its square', async () => {
		const base = [
			{ id: '3f1d2b64-0000-4000-8000-000000000001', kind: 'paragraph' as const, text: 'a b\n' }
		];
		const long = `a${' '.repeat(100_000)}b\n`;
		const started = performance.now();
		expect(touchedSteps(base, long)).toEqual([base[0]!.id]);
		expect(
			await baseSteps(
				db(),
				'3f1d2b64-0000-4000-8000-0000000000aa',
				base.map((b) => ({ ...b, position: 0 })),
				long
			)
		).toHaveLength(1);
		expect(performance.now() - started).toBeLessThan(10_000);
	});
});
