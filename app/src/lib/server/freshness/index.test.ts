import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { account, document, event, freshnessAsk, section } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { at, shops, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { SECTION_CONFIRMED, SECTION_FRESHNESS_ASKED } from '#lib/server/rounds/events.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { wordsOf } from '#lib/server/editor/rewrite.ts';
import { NOT_FOUND, removeMember } from '#lib/server/team/index.ts';
import { askDue, asksFor, confirmSections, setFreshness } from './index.ts';

const DAY = 24 * 60 * 60 * 1000;
const later = (from: Date, days: number) => new Date(from.getTime() + days * DAY);

describe('TSK-82CBE9 freshness: the window, the asks and the confirmations', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const db = () => opened.db;
	const { shop, submit } = shops(db);

	const steps = (id: string) =>
		db().select().from(section).where(eq(section.documentId, id)).orderBy(asc(section.position));
	const asks = (id: string) =>
		db()
			.select()
			.from(freshnessAsk)
			.where(eq(freshnessAsk.documentId, id))
			.orderBy(asc(freshnessAsk.askedAt), asc(freshnessAsk.id));
	const entries = (id: string, type: string) =>
		db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, id), eq(event.type, type)))
			.orderBy(asc(event.id));

	it('sets the window for the right people only, with one entry, and refuses anyone else without writing', async () => {
		const s = await shop(['Editor', 'Viewer'], { gated: false });
		const [editor, viewer] = s.people as [string, string];
		const stranger = (await shop([], { gated: false })).owner;
		const before = (await entries(s.id, 'document.freshness')).length;

		for (const who of [editor, viewer, stranger]) {
			expect(await setFreshness(db(), who, s.id, 7, at(0))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
		}
		expect(await setFreshness(db(), s.owner, s.id, 2, at(0))).toMatchObject({ ok: false });
		expect((await entries(s.id, 'document.freshness')).length).toBe(before);

		expect(await setFreshness(db(), s.owner, s.id, 7, at(1))).toEqual({ ok: true });
		const [made] = await entries(s.id, 'document.freshness');
		expect(made).toMatchObject({ before: '90 days', after: '7 days', at: at(1) });
		// The same window again writes nothing.
		await setFreshness(db(), s.owner, s.id, 7, at(2));
		expect(await entries(s.id, 'document.freshness')).toHaveLength(1);

		// The document's owner, once named, may too; here named straight in the table as the plan's S2 will.
		await db().update(document).set({ ownerAccountId: editor }).where(eq(document.id, s.id));
		expect(await setFreshness(db(), editor, s.id, 30, at(3))).toEqual({ ok: true });
		expect(await setFreshness(db(), viewer, s.id, 30, at(3))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
	});

	it('asks exactly one person per lapsed section in one run, the last editor first, and nobody twice', async () => {
		const s = await shop(['Editor'], { gated: false });
		const [editor] = s.people as [string];
		// The editor reworded step 2, officially at once.
		const done = await submit(
			s,
			editor,
			TEXT.replace('Count the till', 'Count the till twice'),
			'It is counted twice.',
			at(-50)
		);
		expect(done.ok).toBe(true);
		await setFreshness(db(), s.owner, s.id, 1, at(-40));
		const [one, two, three] = await steps(s.id);

		// Before the window ends: nobody is asked.
		expect(await askDue(db(), at(-80))).toBe(0);
		// Past it: all three, in one run.
		const now = at(100);
		expect(await askDue(db(), now)).toBeGreaterThanOrEqual(3);
		const rows = await asks(s.id);
		expect(rows.map((r) => r.sectionId).sort()).toEqual([one!.id, two!.id, three!.id].sort());
		expect(rows.find((r) => r.sectionId === two!.id)!.accountId).toBe(editor);
		expect(rows.find((r) => r.sectionId === one!.id)!.accountId).toBe(s.owner);
		const quiet = await entries(s.id, SECTION_FRESHNESS_ASKED);
		expect(quiet).toHaveLength(3);
		expect(quiet.every((e) => e.actorLabel === 'Kairan' && e.at.getTime() === now.getTime())).toBe(
			true
		);
		// One record(): the three entries were inserted together.
		expect(quiet[2]!.id - quiet[0]!.id).toBe(2);

		// The same run again, and a later one, ask nobody.
		expect(await askDue(db(), now)).toBe(0);
		expect(await askDue(db(), later(now, 3))).toBe(0);
		expect(await asks(s.id)).toHaveLength(3);
	});

	it('is bounded: a run asks about at most so many sections and documents, the rest next time', async () => {
		const s = await shop([], { gated: false });
		await setFreshness(db(), s.owner, s.id, 1, at(-40));
		const now = at(100);
		expect(await askDue(db(), now, { sections: 2 })).toBe(2);
		expect(await asks(s.id)).toHaveLength(2);
		expect(await askDue(db(), now, { sections: 2 })).toBe(1);
		expect(await asks(s.id)).toHaveLength(3);

		const a = await shop([], { gated: false });
		const b = await shop([], { gated: false });
		for (const x of [a, b]) await setFreshness(db(), x.owner, x.id, 1, at(-40));
		await askDue(db(), at(200), { documents: 1, sections: 1000 });
		const counts = [(await asks(a.id)).length, (await asks(b.id)).length].sort();
		expect(counts[0]).toBe(0);
		expect(counts[1]).toBeGreaterThan(0);
		await askDue(db(), at(200), { documents: 1, sections: 1000 });
		expect((await asks(a.id)).length).toBeGreaterThan(0);
	});

	it('leaves alone a document with no team, such as the public example', async () => {
		const [made] = await db()
			.insert(document)
			.values({ title: 'Public example', createdAt: at(-9000), freshDays: 1 })
			.returning({ id: document.id });
		await db()
			.insert(section)
			.values({
				documentId: made!.id,
				position: 0,
				kind: 'step',
				text: '1. Hello',
				reviewedAt: at(-9000)
			});
		await askDue(db(), at(300));
		expect(await asks(made!.id)).toHaveLength(0);
	});

	it('lets the asked person, or anyone who can edit, confirm, closing the ask; nobody else', async () => {
		const s = await shop(['Editor', 'Editor', 'Viewer'], { gated: false });
		const [asked, other, viewer] = s.people as [string, string, string];
		await submit(
			s,
			asked,
			TEXT.replace('Lock the door', 'Lock the door and the safe'),
			'The safe too.',
			at(-50)
		);
		await setFreshness(db(), s.owner, s.id, 1, at(-40));
		const now = at(100);
		await askDue(db(), now);
		const [one, two, three] = await steps(s.id);
		expect((await asks(s.id)).find((a) => a.sectionId === three!.id)!.accountId).toBe(asked);

		// The page lists them, with who was asked.
		const page = await asksFor(db(), asked, s.id, now);
		expect(page!.sections).toHaveLength(3);
		expect(page!.sections.find((x) => x.id === three!.id)).toMatchObject({
			mayConfirm: true,
			asked: { you: true }
		});
		expect(page!.maySetWindow).toBe(false);
		const asViewer = await asksFor(db(), viewer, s.id, now);
		expect(asViewer!.sections.every((x) => !x.mayConfirm)).toBe(true);
		expect(await asksFor(db(), (await shop([], { gated: false })).owner, s.id, now)).toBeNull();

		// A viewer, and a stranger, cannot; nothing is written.
		const stray = (await shop([], { gated: false })).owner;
		for (const who of [viewer, stray])
			expect(
				await confirmSections(db(), who, s.id, { sectionIds: [three!.id] }, later(now, 1))
			).toEqual({ ok: false, problem: NOT_FOUND });
		expect(await entries(s.id, SECTION_CONFIRMED)).toHaveLength(0);
		// A section of another document, or one that is not a section.
		expect(
			await confirmSections(
				db(),
				s.owner,
				s.id,
				{ sectionIds: ['00000000-0000-4000-8000-000000000999'] },
				later(now, 1)
			)
		).toEqual({ ok: false, problem: NOT_FOUND });
		expect(await confirmSections(db(), s.owner, s.id, { sectionIds: [] }, later(now, 1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(
			await confirmSections(
				db(),
				s.owner,
				s.id,
				{ sectionIds: [one!.id], note: 'x'.repeat(501) },
				later(now, 1)
			)
		).toMatchObject({ ok: false });

		// The asked person confirms their own section only; with the same clock the ask would stay open, so a later one.
		const t1 = later(now, 1);
		expect(await confirmSections(db(), asked, s.id, { sectionIds: [one!.id] }, t1)).toEqual({
			ok: true
		});
		const isAskedOne = (await asksFor(db(), asked, s.id, t1))!.sections.find(
			(x) => x.id === one!.id
		);
		expect(isAskedOne).toBeUndefined();
		const ok = await confirmSections(
			db(),
			asked,
			s.id,
			{ sectionIds: [two!.id, three!.id], note: 'Checked on the shop floor.' },
			t1
		);
		expect(ok).toEqual({ ok: true });
		const confirmed = await entries(s.id, SECTION_CONFIRMED);
		expect(confirmed.map((e) => e.sectionId)).toEqual([one!.id, two!.id, three!.id]);
		expect(confirmed[1]!.reason).toBe('Checked on the shop floor.');
		expect((await steps(s.id)).every((x) => x.reviewedAt.getTime() === t1.getTime())).toBe(true);
		expect((await asksFor(db(), asked, s.id, t1))!.sections).toHaveLength(0);
		// Nothing is asked again until the sections lapse again.
		expect(await askDue(db(), later(t1, 0.5))).toBe(0);
		expect(await askDue(db(), later(t1, 2))).toBeGreaterThanOrEqual(3);

		// Anyone with doc:edit confirms what somebody else was asked; here the owner is asked for step 1.
		const t2 = later(t1, 3);
		const asks2 = await asks(s.id);
		const theirs = asks2.filter((a) => a.accountId !== other && a.askedAt > t1);
		expect(theirs.length).toBeGreaterThan(0);
		expect(
			await confirmSections(db(), other, s.id, { sectionIds: [theirs[0]!.sectionId] }, t2)
		).toEqual({ ok: true });
	});

	it('counts an official change to a section as a review, but not renumbering or moving', async () => {
		const s = await shop(['Editor'], { gated: false });
		const [editor] = s.people as [string];
		const [one, two, three] = await steps(s.id);
		const start = (await steps(s.id))[0]!.reviewedAt;
		// Dropping step 1 only renumbers the others: they were not looked at.
		expect(
			(await submit(s, editor, '1. Count the till\n2. Lock the door\n', 'No opening.', at(-20))).ok
		).toBe(true);
		const renumbered = await steps(s.id);
		expect(renumbered.map((x) => x.id)).toEqual([two!.id, three!.id]);
		expect(renumbered.every((x) => x.reviewedAt.getTime() === start.getTime())).toBe(true);
		void one;
		// New words, and a new step, are reviewed now.
		expect(
			(
				await submit(
					s,
					editor,
					'1. Count the till twice\n2. Lock the door\n3. Switch off the lights\n',
					'Lights.',
					at(-10)
				)
			).ok
		).toBe(true);
		const after = await steps(s.id);
		expect(after.map((x) => x.reviewedAt.getTime())).toEqual([
			at(-10).getTime(),
			start.getTime(),
			at(-10).getTime()
		]);
	});

	it('is not stalled by a team whose owner has gone, even with older lapsed sections', async () => {
		const orphan = await shop([], { gated: false });
		await setFreshness(db(), orphan.owner, orphan.id, 1, at(-40));
		await db()
			.update(section)
			.set({ reviewedAt: at(-9000) })
			.where(eq(section.documentId, orphan.id));
		await db()
			.update(account)
			.set({ deletedAt: at(-30) })
			.where(eq(account.id, orphan.owner));
		const live = await shop([], { gated: false });
		await setFreshness(db(), live.owner, live.id, 1, at(-40));
		expect(await askDue(db(), at(400), { sections: 3 })).toBe(3);
		expect(await asks(live.id)).toHaveLength(3);
		expect(await asks(orphan.id)).toHaveLength(0);
	});

	it('refuses an archived document everywhere', async () => {
		const s = await shop([], { gated: false });
		await setFreshness(db(), s.owner, s.id, 1, at(-40));
		const [one] = await steps(s.id);
		await db()
			.update(document)
			.set({ archivedAt: at(-30) })
			.where(eq(document.id, s.id));
		expect(await askDue(db(), at(400))).toBeGreaterThanOrEqual(0);
		expect(await asks(s.id)).toHaveLength(0);
		expect(await asksFor(db(), s.owner, s.id, at(400))).toBeNull();
		const gone = { ok: false, problem: NOT_FOUND };
		expect(await confirmSections(db(), s.owner, s.id, { sectionIds: [one!.id] }, at(400))).toEqual(
			gone
		);
		expect(await setFreshness(db(), s.owner, s.id, 30, at(400))).toEqual(gone);
		expect(await entries(s.id, SECTION_CONFIRMED)).toHaveLength(0);
	});

	it('lets a creator who is not the team owner set the window while they can read, and no longer after', async () => {
		const s = await shop(['Editor'], { gated: false });
		const [maker] = s.people as [string];
		const made = await createDocument(
			db(),
			maker,
			{ title: 'Maker notes', text: TEXT, departmentIds: [] },
			at(-100)
		);
		if (!made.ok) throw new Error(made.problem);
		const other = await shop([], { gated: false });
		expect(await setFreshness(db(), maker, made.id, 7, at(1))).toEqual({ ok: true });
		// A different editor is not the creator.
		const second = await s.join('Editor');
		expect(await setFreshness(db(), second, made.id, 30, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await setFreshness(db(), other.owner, made.id, 30, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await removeMember(db(), s.owner, maker, at(2))).toEqual({ ok: true });
		expect(await setFreshness(db(), maker, made.id, 30, at(3))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
	});

	it('refuses an asked person who can no longer read, and a section of another document', async () => {
		const s = await shop(['Editor'], { gated: false });
		const [asked] = s.people as [string];
		await submit(s, asked, TEXT.replace('Lock the door', 'Lock the door twice'), 'Twice.', at(-50));
		await setFreshness(db(), s.owner, s.id, 1, at(-40));
		await askDue(db(), at(100));
		const [one, , three] = await steps(s.id);
		const foreign = (await steps((await shop([], { gated: false })).id))[0]!;
		expect(
			await confirmSections(db(), s.owner, s.id, { sectionIds: [foreign.id] }, at(101))
		).toEqual({ ok: false, problem: NOT_FOUND });
		expect(await removeMember(db(), s.owner, asked, at(102))).toEqual({ ok: true });
		expect(await confirmSections(db(), asked, s.id, { sectionIds: [three!.id] }, at(103))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await entries(s.id, SECTION_CONFIRMED)).toHaveLength(0);
		void one;
	});

	it('closes an open ask when an official change reviews the section, and a move or blank space does not', async () => {
		const s = await shop(['Editor'], { gated: false });
		const [editor] = s.people as [string];
		await setFreshness(db(), s.owner, s.id, 1, at(-40));
		await askDue(db(), at(100));
		const [one, two, three] = await steps(s.id);
		const start = one!.reviewedAt.getTime();
		expect(await asks(s.id)).toHaveLength(3);
		// A pure move, and an edit that only adds blank space at the end of step 1: no review, asks stay open.
		expect(
			(
				await submit(
					s,
					editor,
					'1. Count the till\n2. Open the shop\n3. Lock the door\n',
					'Order.',
					at(101)
				)
			).ok
		).toBe(true);
		expect((await steps(s.id)).every((x) => x.reviewedAt.getTime() === start)).toBe(true);
		expect(
			(await asksFor(db(), s.owner, s.id, at(102)))!.sections.filter((x) => x.asked)
		).toHaveLength(3);
		expect(
			(
				await submit(
					s,
					editor,
					'1. Count the till  \n2. Open the shop\n3. Lock the door twice\n',
					'Twice.',
					at(103)
				)
			).ok
		).toBe(true);
		const after = await steps(s.id);
		expect(after.find((x) => x.id === two!.id)!.reviewedAt.getTime()).toBe(start);
		expect(after.find((x) => x.id === three!.id)!.reviewedAt).toEqual(at(103));
		const open = (await asksFor(db(), s.owner, s.id, at(104)))!.sections.filter((x) => x.asked);
		expect(open.map((x) => x.id).sort()).toEqual([one!.id, two!.id].sort());
	});

	it('reads a list number and blank space as Postgres does: a no-break space is a word', () => {
		expect(wordsOf('1. Open\n')).toBe(wordsOf('2. Open  '));
		expect(wordsOf('\u00a01. Open')).not.toBe(wordsOf('\u00a02. Open'));
		expect(wordsOf('Open\u00a0')).not.toBe(wordsOf('Open'));
		// A long run of blank space inside a step costs no more than its length.
		const long = `1. a${' '.repeat(100_000)}b \n`;
		const started = performance.now();
		expect(wordsOf(long)).toBe(`\n. a${' '.repeat(100_000)}b`);
		expect(performance.now() - started).toBeLessThan(1_000);
	});

	it('closes an ask even when the confirmation has the very same clock', async () => {
		const s = await shop([], { gated: false });
		await setFreshness(db(), s.owner, s.id, 1, at(-40));
		const now = at(100);
		await askDue(db(), now);
		const [one] = await steps(s.id);
		expect(await confirmSections(db(), s.owner, s.id, { sectionIds: [one!.id] }, now)).toEqual({
			ok: true
		});
		const page = await asksFor(db(), s.owner, s.id, now);
		expect(page!.sections.find((x) => x.id === one!.id)).toBeUndefined();
	});
});
