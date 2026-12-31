/** TSK-C70989 a clash the checker found is open while everything it read still holds. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import {
	checkEntry,
	event,
	foundClash,
	foundClashSide,
	section,
	submission,
	submissionStep,
	suggestion
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { removeMember } from '#lib/server/team/index.ts';
import { clashesOn } from './clash.ts';
import { heldByFound } from './held.ts';
import { openFoundClashes } from './found-open.ts';
import {
	advanceDocument,
	answerChange,
	openAsDraft,
	setRounds,
	takeBack,
	waitingOn
} from './index.ts';
import { at, shops, T0, TEXT, type Shop } from './shop.fixture.ts';

const TWICE = TEXT.replace('Count the till', 'Count the till twice');
const AT_5 = TEXT.replace('Count the till', 'Count the till at 5');
const OPEN_9 = TEXT.replace('Open the shop', 'Open the shop at 9');
const NO_LOCK = '1. Open the shop\n2. Count the till\n';

describe('open found clashes, and the change they hold', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes } = shops(db);

	const quick = async (roles: string[]) => {
		const s = await shop(roles);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		return s;
	};
	const waitingOf = async (s: Shop, accountId: string) =>
		(await changes(s)).find((c) => c.accountId === accountId && c.status === 'waiting')!;
	const stepOf = async (submissionId: string) =>
		(
			await db().select().from(submissionStep).where(eq(submissionStep.submissionId, submissionId))
		)[0]!;
	const open = async (s: Shop) => {
		const waiting = await waitingOn(db(), s.id);
		return openFoundClashes(db(), s.id, waiting, await clashesOn(db(), s.id, waiting));
	};
	const ids = async (s: Shop) => (await open(s)).map((c) => c.id);
	const held = async (s: Shop) => {
		const waiting = await waitingOn(db(), s.id);
		return heldByFound(db(), s.id, waiting, await clashesOn(db(), s.id, waiting));
	};
	/** The check that "read" the change: a clash row needs one. */
	const checked = async (s: Shop, changeId: string | null) =>
		(
			await db()
				.insert(checkEntry)
				.values({
					kind: 'check',
					documentId: s.id,
					organizationId: s.orgId,
					submissionId: changeId,
					status: 'done',
					notBefore: T0,
					enqueuedAt: T0
				})
				.returning({ id: checkEntry.id })
		)[0]!.id;
	type Side = { submissionId: string | null; sectionId: string; text: string };
	/** A found clash row, written as the worker writes it. */
	const found = async (
		s: Shop,
		change: Side & { revision?: number },
		other: Side,
		quote: string,
		otherQuote: string
	) => {
		const [made] = await db()
			.insert(foundClash)
			.values({
				documentId: s.id,
				organizationId: s.orgId,
				checkId: await checked(s, change.submissionId),
				submissionId: change.submissionId,
				revision: change.submissionId ? (change.revision ?? 1) : null,
				sectionId: change.sectionId,
				text: change.text,
				quote,
				otherSubmissionId: other.submissionId,
				otherSectionId: other.sectionId,
				otherText: other.text,
				otherQuote,
				why: 'They disagree.',
				status: 'open'
			})
			.returning();
		return made!;
	};
	/** A waiting change's own step, as a side. */
	const stepSide = async (changeId: string): Promise<Side> => {
		const step = await stepOf(changeId);
		return { submissionId: changeId, sectionId: step.sectionId, text: step.after ?? step.before! };
	};
	/** An official line as a side, found by what it says. */
	const lineSide = async (s: Shop, words: string): Promise<Side> => {
		const line = (await sectionsOf(db(), s.id)).find((x) => x.text.includes(words))!;
		return { submissionId: null, sectionId: line.id, text: line.text };
	};
	const lockLine = (s: Shop) => lineSide(s, 'Lock the door');
	const openLine = (s: Shop) => lineSide(s, 'Open the shop');
	const setStatus = (id: string, status: 'open' | 'settled' | 'dismissed') =>
		db().update(foundClash).set({ status }).where(eq(foundClash.id, id));
	const passes = async (s: Shop) =>
		(await db().select().from(checkEntry).where(eq(checkEntry.documentId, s.id))).filter(
			(e) => e.kind === 'pass'
		);

	it('is open while the change waits, and both quotes stand, with both current texts and its sides', async () => {
		const s = await quick(['Editor', 'Viewer']);
		const who = s.people[0]!;
		await submit(s, who, TWICE, 'Why.', T0);
		const change = await waitingOf(s, who);
		const f = await found(
			s,
			await stepSide(change.id),
			await lockLine(s),
			'twice',
			'Lock the door'
		);
		await db()
			.insert(foundClashSide)
			.values([
				{ clashId: f.id, accountId: who, role: 'change' },
				{ clashId: f.id, accountId: null, role: 'other' }
			]);
		const [one, ...more] = await open(s);
		expect(more).toEqual([]);
		expect(one).toMatchObject({
			id: f.id,
			submissionId: change.id,
			revision: change.revision,
			changeOfficial: false,
			changeText: '2. Count the till twice\n',
			otherText: '3. Lock the door\n',
			otherSubmissionId: null,
			otherOfficial: true,
			why: 'They disagree.',
			practice: false
		});
		expect(
			one!.sides
				.map((x) => [x.accountId, x.role, x.answer])
				.sort((a, b) => (a[1]! < b[1]! ? -1 : 1))
		).toEqual([
			[who, 'change', null],
			[null, 'other', null]
		]);
	});

	it('is not open once it is settled or dismissed', async () => {
		const s = await quick(['Editor', 'Viewer']);
		await submit(s, s.people[0]!, TWICE, 'Why.', T0);
		const mine = await stepSide((await waitingOf(s, s.people[0]!)).id);
		const f = await found(s, mine, await lockLine(s), 'twice', 'Lock');
		await setStatus(f.id, 'settled');
		expect(await ids(s)).toEqual([]);
		await setStatus(f.id, 'dismissed');
		expect(await ids(s)).toEqual([]);
	});

	it('is over when the change was revised or taken back', async () => {
		const s = await quick(['Editor', 'Editor']);
		const [one, two] = s.people as [string, string];
		await submit(s, one, TWICE, 'One.', T0);
		await submit(s, two, OPEN_9, 'Two.', T0);
		const mine = await waitingOf(s, one);
		const theirs = await waitingOf(s, two);
		await found(s, await stepSide(mine.id), await lockLine(s), 'twice', 'Lock');
		await found(s, await stepSide(theirs.id), await lockLine(s), 'at 9', 'Lock');
		expect(await ids(s)).toHaveLength(2);
		await openAsDraft(db(), one, s.id, mine.id, at(1));
		await submit(s, one, AT_5.replace('at 5', 'twice, at 5'), 'One again.', at(2));
		expect((await open(s)).map((c) => c.submissionId)).toEqual([theirs.id]);
		await takeBack(db(), two, s.id, theirs.id, at(3));
		expect(await ids(s)).toEqual([]);
	});

	it('is over when the change side quote no longer stands in its step', async () => {
		const s = await quick(['Editor', 'Viewer']);
		await submit(s, s.people[0]!, TWICE, 'Why.', T0);
		const f = await found(
			s,
			await stepSide((await waitingOf(s, s.people[0]!)).id),
			await lockLine(s),
			'twice',
			'Lock'
		);
		expect(await ids(s)).toEqual([f.id]);
		await db().update(foundClash).set({ quote: 'three times' }).where(eq(foundClash.id, f.id));
		expect(await ids(s)).toEqual([]);
		await db().update(foundClash).set({ quote: '  ' }).where(eq(foundClash.id, f.id));
		expect(await ids(s)).toEqual([]);
	});

	it('is over when the official line it was against changes or goes', async () => {
		const s = await quick(['Editor', 'Viewer']);
		await submit(s, s.people[0]!, TWICE, 'Why.', T0);
		const line = await lockLine(s);
		const f = await found(
			s,
			await stepSide((await waitingOf(s, s.people[0]!)).id),
			line,
			'twice',
			'Lock the door'
		);
		expect(await ids(s)).toEqual([f.id]);
		await db().update(section).set({ text: '3. Lock up\n' }).where(eq(section.id, line.sectionId));
		expect(await ids(s)).toEqual([]);
		await db().update(section).set({ text: line.text }).where(eq(section.id, line.sectionId));
		expect(await ids(s)).toEqual([f.id]);
		await db()
			.update(foundClash)
			.set({ otherSectionId: crypto.randomUUID() })
			.where(eq(foundClash.id, f.id));
		expect(await ids(s)).toEqual([]);
	});

	describe('a removal on either side', () => {
		it('on the change side stands on the words it takes out', async () => {
			const s = await quick(['Editor', 'Viewer']);
			await submit(s, s.people[0]!, NO_LOCK, 'Not needed.', T0);
			const mine = await stepSide((await waitingOf(s, s.people[0]!)).id);
			expect(await stepOf((await waitingOf(s, s.people[0]!)).id)).toMatchObject({
				kind: 'removed',
				after: null
			});
			const f = await found(s, mine, await openLine(s), 'Lock the door', 'Open the shop');
			const [one] = await open(s);
			expect(one).toMatchObject({ id: f.id, changeText: '3. Lock the door\n' });
		});

		it('on the other side stands too', async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			await submit(s, one, OPEN_9, 'One.', T0);
			await submit(s, two, NO_LOCK, 'Two.', T0);
			const f = await found(
				s,
				await stepSide((await waitingOf(s, one)).id),
				await stepSide((await waitingOf(s, two)).id),
				'at 9',
				'Lock the door'
			);
			expect(await ids(s)).toEqual([f.id]);
			expect((await open(s))[0]).toMatchObject({ otherText: '3. Lock the door\n' });
		});
	});

	describe('against another change', () => {
		const pair = async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			await submit(s, one, TWICE, 'One.', T0);
			await submit(s, two, OPEN_9, 'Two.', T0);
			const mine = await waitingOf(s, one);
			const theirs = await waitingOf(s, two);
			const f = await found(s, await stepSide(mine.id), await stepSide(theirs.id), 'twice', 'at 9');
			return { s, one, two, mine, theirs, f };
		};

		it('is open while the other change words the step so, and over when it is revised', async () => {
			const { s, two, theirs, f } = await pair();
			expect((await open(s))[0]).toMatchObject({
				id: f.id,
				otherSubmissionId: theirs.id,
				otherOfficial: false,
				otherText: '1. Open the shop at 9\n'
			});
			await openAsDraft(db(), two, s.id, theirs.id, at(1));
			await submit(s, two, TEXT.replace('Open the shop', 'Open the shop at 10'), 'Again.', at(2));
			expect(await ids(s)).toEqual([]);
		});

		it('is over when the other change was taken back or sent back', async () => {
			const a = await pair();
			await takeBack(db(), a.two, a.s.id, a.theirs.id, at(1));
			expect(await ids(a.s)).toEqual([]);
			const b = await pair();
			expect(await ids(b.s)).toEqual([b.f.id]);
			await db()
				.update(submission)
				.set({ status: 'back', backWhy: 'objected' })
				.where(eq(submission.id, b.theirs.id));
			expect(await ids(b.s)).toEqual([]);
		});

		it('judges the other quote against the official line once the other change is official', async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			await submit(s, two, OPEN_9, 'Two.', T0);
			await submit(s, one, TWICE, 'One.', at(1));
			const mine = await waitingOf(s, one);
			const theirs = await waitingOf(s, two);
			// Theirs is official at its deadline; mine still waits.
			await advanceDocument(db(), s.id, at(48.5));
			expect((await changes(s)).map((c) => c.status)).toEqual(['agreed', 'waiting']);
			const f = await found(
				s,
				await stepSide(mine.id),
				{ ...(await openLine(s)), submissionId: theirs.id },
				'twice',
				'at 9'
			);
			const [one_] = await open(s);
			expect(one_).toMatchObject({
				id: f.id,
				otherSubmissionId: theirs.id,
				otherOfficial: true,
				otherText: '1. Open the shop at 9\n'
			});
			await db().update(foundClash).set({ otherQuote: 'at 10' }).where(eq(foundClash.id, f.id));
			expect(await ids(s)).toEqual([]);
		});

		it('holds the other waiting change too, and lets both go once it is over', async () => {
			const { s, mine, theirs, f } = await pair();
			expect(await held(s)).toEqual(new Set([mine.id, theirs.id]));
			await advanceDocument(db(), s.id, at(60));
			expect((await changes(s)).map((c) => [c.status, c.heldAt])).toEqual([
				['waiting', at(48)],
				['waiting', at(48)]
			]);
			await setStatus(f.id, 'dismissed');
			await advanceDocument(db(), s.id, at(61));
			expect((await changes(s)).map((c) => [c.status, c.settledAt])).toEqual([
				['agreed', at(61)],
				['agreed', at(61)]
			]);
		});
	});

	describe('a same-step clash', () => {
		it('covers a found clash between the two versions of the very step', async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			await submit(s, one, TWICE, 'One.', T0);
			await submit(s, two, AT_5, 'Two.', at(1));
			const mine = await stepSide((await waitingOf(s, one)).id);
			const theirs = await stepSide((await waitingOf(s, two)).id);
			const f = await found(s, mine, theirs, 'twice', 'at 5');
			expect(await ids(s)).toEqual([]);
			expect(f.id).toBeTruthy();
		});

		it('does not cover a found clash against an official line', async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			await submit(s, one, TWICE, 'One.', T0);
			await submit(s, two, AT_5, 'Two.', at(1));
			const f = await found(
				s,
				await stepSide((await waitingOf(s, one)).id),
				await lockLine(s),
				'twice',
				'Lock the door'
			);
			// Silence cannot settle this contradiction because another clash exists on the step.
			expect(await ids(s)).toEqual([f.id]);
		});

		it('does not cover a clash whose other step is in a same-step clash with a third change', async () => {
			const s = await quick(['Editor', 'Editor', 'Editor']);
			const [a, b, c] = s.people as [string, string, string];
			await submit(s, a, OPEN_9, 'A.', T0);
			await submit(s, b, TWICE, 'B.', T0);
			await submit(s, c, AT_5, 'C.', T0);
			const f = await found(
				s,
				await stepSide((await waitingOf(s, a)).id),
				await stepSide((await waitingOf(s, b)).id),
				'at 9',
				'twice'
			);
			expect(await ids(s)).toEqual([f.id]);
			expect(await held(s)).toContain((await waitingOf(s, a)).id);
		});
	});

	describe('a change that is official already', () => {
		it('a direct change (no submission) stands while its quote stands in its line', async () => {
			const s = await quick(['Editor', 'Viewer']);
			const f = await found(
				s,
				await lockLine(s),
				await openLine(s),
				'Lock the door',
				'Open the shop'
			);
			const [one] = await open(s);
			expect(one).toMatchObject({
				id: f.id,
				submissionId: null,
				revision: null,
				changeOfficial: true,
				otherOfficial: true,
				changeText: '3. Lock the door\n',
				otherText: '1. Open the shop\n'
			});
			expect(await held(s)).toEqual(new Set());
			await db().update(foundClash).set({ quote: 'Lock up' }).where(eq(foundClash.id, f.id));
			expect(await ids(s)).toEqual([]);
		});

		it('one that became official stands on its line and holds nothing', async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			await submit(s, one, TWICE, 'Why.', T0);
			const change = await waitingOf(s, one);
			await advanceDocument(db(), s.id, at(49));
			expect((await changes(s))[0]!.status).toBe('agreed');
			const till = await lineSide(s, 'Count the till');
			const f = await found(
				s,
				{ ...till, submissionId: change.id },
				await lockLine(s),
				'twice',
				'Lock the door'
			);
			expect((await open(s))[0]).toMatchObject({
				id: f.id,
				changeOfficial: true,
				sectionId: till.sectionId,
				changeText: '2. Count the till twice\n'
			});
			// Another change waits and is not touched by it: two official sides hold nothing.
			await submit(s, two, OPEN_9, 'Two.', at(50));
			expect(await held(s)).toEqual(new Set());
			expect(await ids(s)).toEqual([f.id]);
		});

		it('a step it added is found again by the section it became', async () => {
			const s = await quick(['Editor', 'Viewer']);
			await submit(s, s.people[0]!, `${TEXT}4. Go home\n`, 'More.', T0);
			const change = await waitingOf(s, s.people[0]!);
			const step = await stepSide(change.id);
			const f = await found(s, step, await openLine(s), 'Go home', 'Open the shop');
			expect((await open(s))[0]).toMatchObject({
				changeOfficial: false,
				sectionId: step.sectionId
			});
			// A wording suggestion for the step, made while it waited.
			const [offer] = await db()
				.insert(suggestion)
				.values({
					kind: 'wording',
					documentId: s.id,
					submissionId: change.id,
					sectionId: step.sectionId,
					seen: '4. Go home\n',
					text: '4. Go home at 5\n',
					state: 'offered',
					at: T0
				})
				.returning();
			await setStatus(f.id, 'dismissed');
			await advanceDocument(db(), s.id, at(60));
			expect((await changes(s))[0]!.status).toBe('agreed');
			await setStatus(f.id, 'open');
			const [one] = await open(s);
			expect(one).toMatchObject({ id: f.id, changeOfficial: true, changeText: '4. Go home\n' });
			const real = (await sectionsOf(db(), s.id)).find((x) => x.text === '4. Go home\n')!;
			expect(one!.sectionId).toBe(real.id);
			expect(one!.sectionId).not.toBe(step.sectionId);
			// Settling wrote the real id into the clash, so nothing is matched by words.
			const [stored] = await db().select().from(foundClash).where(eq(foundClash.id, f.id));
			expect(stored!.sectionId).toBe(real.id);
			// So was the suggestion: it follows its step to the official line, for that line's last editor.
			const [moved] = await db().select().from(suggestion).where(eq(suggestion.id, offer!.id));
			expect(moved!.sectionId).toBe(real.id);
			expect(await held(s)).toEqual(new Set());
			// The event of the added step names that section.
			expect(
				await db()
					.select({ id: event.sectionId })
					.from(event)
					.where(and(eq(event.submissionId, change.id), eq(event.type, 'section.added')))
			).toEqual([{ id: real.id }]);
		});
	});

	describe('two added steps with the same words', () => {
		it('each clash follows its own step to the section it became', async () => {
			const s = await quick(['Editor', 'Viewer']);
			await submit(s, s.people[0]!, `${TEXT}\nSign here\n\nSign here\n`, 'Sign.', T0);
			const change = await waitingOf(s, s.people[0]!);
			const steps = await db()
				.select()
				.from(submissionStep)
				.where(eq(submissionStep.submissionId, change.id))
				.orderBy(submissionStep.place);
			expect(steps.map((x) => x.kind)).toEqual(['added', 'added']);
			const [first, second] = steps as [(typeof steps)[0], (typeof steps)[0]];
			const line = await openLine(s);
			const one = await found(
				s,
				{ submissionId: change.id, sectionId: first.sectionId, text: first.after! },
				line,
				'Sign here',
				'Open'
			);
			const two = await found(
				s,
				{ submissionId: change.id, sectionId: second.sectionId, text: second.after! },
				line,
				'Sign here',
				'Open'
			);
			await db().update(foundClash).set({ status: 'dismissed' }).where(eq(foundClash.id, one.id));
			await db().update(foundClash).set({ status: 'dismissed' }).where(eq(foundClash.id, two.id));
			await advanceDocument(db(), s.id, at(60));
			const made = await db()
				.select({ id: event.sectionId })
				.from(event)
				.where(and(eq(event.submissionId, change.id), eq(event.type, 'section.added')))
				.orderBy(event.id);
			expect(made).toHaveLength(2);
			const stored = await db().select().from(foundClash).where(eq(foundClash.documentId, s.id));
			const byId = new Map(stored.map((r) => [r.id, r.sectionId]));
			expect([byId.get(one.id), byId.get(two.id)]).toEqual(made.map((m) => m.id));
		});
	});

	describe('an official removal', () => {
		it('a direct removal stands while its line stays gone, and is over when its words are not quoted', async () => {
			const s = await shop(['Editor'], { gated: false });
			const lock = await lockLine(s);
			const open1 = await openLine(s);
			await submit(s, s.people[0]!, NO_LOCK, 'Not needed.', T0);
			const [entry] = await db().select().from(checkEntry).where(eq(checkEntry.documentId, s.id));
			const [f] = await db()
				.insert(foundClash)
				.values({
					documentId: s.id,
					organizationId: s.orgId,
					checkId: entry!.id,
					submissionId: null,
					revision: null,
					sectionId: lock.sectionId,
					text: lock.text,
					quote: 'Lock the door',
					otherSubmissionId: null,
					otherSectionId: open1.sectionId,
					otherText: open1.text,
					otherQuote: 'Open the shop',
					why: 'Who locks up?',
					status: 'open'
				})
				.returning();
			expect(await ids(s)).toEqual([f!.id]);
			expect((await open(s))[0]).toMatchObject({
				changeOfficial: true,
				changeText: '3. Lock the door\n'
			});
			await db().update(foundClash).set({ quote: 'Lock up' }).where(eq(foundClash.id, f!.id));
			expect(await ids(s)).toEqual([]);
		});

		it('a removal that is official before its check, on either side', async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			const lock = await lockLine(s);
			await submit(s, one, NO_LOCK, 'Not needed.', T0);
			const removal = await waitingOf(s, one);
			await advanceDocument(db(), s.id, at(49));
			expect((await changes(s))[0]!.status).toBe('agreed');
			expect((await sectionsOf(db(), s.id)).some((x) => x.id === lock.sectionId)).toBe(false);
			const gone = { ...lock, submissionId: removal.id };
			const a = await found(s, gone, await openLine(s), 'Lock the door', 'Open the shop');
			expect((await open(s))[0]).toMatchObject({ id: a.id, changeOfficial: true });
			// As the other side of a change that waits.
			await submit(s, two, OPEN_9, 'Two.', at(50));
			const theirs = await waitingOf(s, two);
			const b = await found(s, await stepSide(theirs.id), gone, 'at 9', 'Lock the door');
			expect((await ids(s)).sort()).toEqual([a.id, b.id].sort());
			expect((await open(s)).find((c) => c.id === b.id)).toMatchObject({
				otherOfficial: true,
				otherText: '3. Lock the door\n'
			});
			// Held: only the waiting change, and its clash with an official line holds it.
			expect(await held(s)).toEqual(new Set([theirs.id]));
			// A line that is gone for another reason, or a quote not in the words taken out: over.
			await db().update(foundClash).set({ otherQuote: 'Lock up' }).where(eq(foundClash.id, b.id));
			expect(await ids(s)).toEqual([a.id]);
			const other = await found(
				s,
				await stepSide(theirs.id),
				{ submissionId: null, sectionId: lock.sectionId, text: lock.text },
				'at 9',
				'Lock the door'
			);
			expect(await ids(s)).not.toContain(other.id);
		});
	});

	describe('a change revised after the checker read it', () => {
		it('stays over when the new revision becomes official', async () => {
			const s = await quick(['Editor', 'Viewer']);
			const who = s.people[0]!;
			await submit(s, who, TWICE, 'One.', T0);
			const change = await waitingOf(s, who);
			const f = await found(s, await stepSide(change.id), await lockLine(s), 'twice', 'Lock');
			expect(await ids(s)).toEqual([f.id]);
			await openAsDraft(db(), who, s.id, change.id, at(1));
			await submit(s, who, TWICE.replace('twice', 'twice, at 5'), 'Two.', at(2));
			expect(await ids(s)).toEqual([]);
			await advanceDocument(db(), s.id, at(200));
			expect((await changes(s))[0]).toMatchObject({ status: 'agreed', revision: 2 });
			expect(await ids(s)).toEqual([]);
		});
	});

	describe('at the deadline', () => {
		it('holds a change in an open found clash like a same-step one, and makes it official once it is over', async () => {
			const s = await quick(['Editor', 'Viewer']);
			await submit(s, s.people[0]!, TWICE, 'Why.', T0);
			const change = await waitingOf(s, s.people[0]!);
			const f = await found(s, await stepSide(change.id), await lockLine(s), 'twice', 'Lock');
			await advanceDocument(db(), s.id, at(60));
			expect(await waitingOf(s, s.people[0]!)).toMatchObject({ heldAt: at(48) });
			expect(
				await db()
					.select({ type: event.type })
					.from(event)
					.where(and(eq(event.submissionId, change.id), eq(event.type, 'change.held')))
			).toHaveLength(1);
			expect((await sectionsOf(db(), s.id)).map((x) => x.text).join('')).toBe(TEXT);
			await advanceDocument(db(), s.id, at(70));
			expect(await waitingOf(s, s.people[0]!)).toMatchObject({ heldAt: at(48) });
			expect(await passes(s)).toEqual([]);

			await setStatus(f.id, 'dismissed');
			await advanceDocument(db(), s.id, at(80));
			expect((await changes(s))[0]).toMatchObject({ status: 'agreed', settledAt: at(80) });
			expect((await sectionsOf(db(), s.id)).map((x) => x.text).join('')).toBe(TWICE);
		});

		it('lets one through that the clash is over for, because the change was revised', async () => {
			const s = await quick(['Editor', 'Viewer']);
			await submit(s, s.people[0]!, TWICE, 'Why.', T0);
			const change = await waitingOf(s, s.people[0]!);
			await found(s, await stepSide(change.id), await lockLine(s), 'twice', 'Lock');
			await advanceDocument(db(), s.id, at(50));
			expect(await waitingOf(s, s.people[0]!)).toMatchObject({ heldAt: at(48) });
			await openAsDraft(db(), s.people[0]!, s.id, change.id, at(51));
			await submit(s, s.people[0]!, AT_5, 'Again.', at(52));
			expect(await waitingOf(s, s.people[0]!)).toMatchObject({ heldAt: null, revision: 2 });
			await advanceDocument(db(), s.id, at(52 + 49));
			expect((await changes(s))[0]).toMatchObject({ status: 'agreed' });
		});

		it('a change that is objected to goes back, clash or not', async () => {
			const s = await quick(['Editor', 'Approver']);
			await submit(s, s.people[0]!, TWICE, 'Why.', T0);
			const c = await waitingOf(s, s.people[0]!);
			await found(s, await stepSide(c.id), await lockLine(s), 'twice', 'Lock');
			for (const who of [s.people[1]!, s.owner])
				await answerChange(
					db(),
					who,
					s.id,
					{ submissionId: c.id, revision: c.revision, answer: 'object', reason: 'No.' },
					at(1)
				);
			await advanceDocument(db(), s.id, at(60));
			expect((await changes(s))[0]).toMatchObject({ status: 'back', backWhy: 'objected' });
		});
	});

	describe('the pass offered when a round is finished', () => {
		it('one entry for the new version, however often the document is advanced', async () => {
			const s = await quick(['Editor', 'Viewer']);
			await submit(s, s.people[0]!, TWICE, 'Why.', T0);
			expect(await passes(s)).toEqual([]);
			await advanceDocument(db(), s.id, at(49));
			await advanceDocument(db(), s.id, at(50));
			const [pass, ...more] = await passes(s);
			expect(more).toEqual([]);
			expect(pass).toMatchObject({
				status: 'waiting',
				documentId: s.id,
				organizationId: s.orgId,
				revision: 2,
				paidBy: null,
				submissionId: null
			});
		});

		it('waits for the last change of the send-out, then queues one for its version', async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			await submit(s, one, TWICE, 'One.', T0);
			await submit(s, two, OPEN_9, 'Two.', T0);
			expect((await changes(s)).map((c) => c.outAt)).toEqual([T0, T0]);
			const f = await found(
				s,
				await stepSide((await waitingOf(s, one)).id),
				await lockLine(s),
				'twice',
				'Lock'
			);
			await advanceDocument(db(), s.id, at(60));
			expect((await changes(s)).map((c) => c.status).sort()).toEqual(['agreed', 'waiting']);
			expect(await passes(s)).toEqual([]);
			await setStatus(f.id, 'settled');
			await advanceDocument(db(), s.id, at(61));
			const done = await passes(s);
			expect(done).toHaveLength(1);
			expect(done[0]!.revision).toBe(3);
		});

		it('is queued when the last change of the send-out is taken back', async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			await submit(s, one, TWICE, 'One.', T0);
			await submit(s, two, OPEN_9, 'Two.', T0);
			await found(
				s,
				await stepSide((await waitingOf(s, two)).id),
				await lockLine(s),
				'at 9',
				'Lock'
			);
			await advanceDocument(db(), s.id, at(60));
			expect(await passes(s)).toEqual([]);
			await takeBack(db(), two, s.id, (await waitingOf(s, two)).id, at(61));
			expect(await passes(s)).toHaveLength(1);
		});

		it('is queued when the last change of the send-out goes back because its author leaves', async () => {
			const s = await quick(['Editor', 'Editor']);
			const [one, two] = s.people as [string, string];
			await submit(s, one, TWICE, 'One.', T0);
			await submit(s, two, OPEN_9, 'Two.', T0);
			await found(
				s,
				await stepSide((await waitingOf(s, two)).id),
				await lockLine(s),
				'at 9',
				'Lock'
			);
			await advanceDocument(db(), s.id, at(60));
			expect(await passes(s)).toEqual([]);
			expect(await removeMember(db(), s.owner, two, at(61))).toMatchObject({ ok: true });
			expect(await passes(s)).toHaveLength(1);
		});

		it('is not offered when nothing of the send-out became official', async () => {
			const s = await quick(['Editor', 'Approver']);
			await submit(s, s.people[0]!, TWICE, 'Why.', T0);
			const c = await waitingOf(s, s.people[0]!);
			for (const who of [s.people[1]!, s.owner])
				await answerChange(
					db(),
					who,
					s.id,
					{ submissionId: c.id, revision: c.revision, answer: 'object', reason: 'No.' },
					at(1)
				);
			await advanceDocument(db(), s.id, at(60));
			expect((await changes(s))[0]!.status).toBe('back');
			expect(await passes(s)).toEqual([]);
		});
	});
});
