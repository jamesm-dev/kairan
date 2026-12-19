/**
 * TSK-813902 what the checker found is shown, TSK-FD6E81 where a change stands with it, TSK-DD3D4E and
 * TSK-E37F0A suggestions taken, edited or ignored. Each person's own answer is recorded as them.
 */
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import {
	checkEntry,
	document,
	draft,
	event,
	finding,
	foundClash,
	membership,
	section,
	submissionStep,
	submission,
	suggestion
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { advanceDocument, labelsOf, stepsKept } from '#lib/server/rounds/index.ts';
import { versionOf } from '#lib/server/rounds/merge.ts';
import { at, shops, TEXT, type Shop } from '#lib/server/rounds/shop.fixture.ts';
import { NOT_FOUND } from '#lib/server/team/index.ts';
import { setKicker } from '#lib/server/checks/kick.ts';
import { checksShown } from './shown.ts';
import { editSuggestion, ignoreSuggestion, takeSuggestion } from './suggestions.ts';

const SAID = TEXT.replace('Count the till', 'Count the till twice');

describe('the checker, its findings and its suggestions', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, only, textOf } = shops(db);

	/** A gated shop: two editors and a viewer, and a change of the first editor's on step 2. */
	const waiting = async () => {
		const s = await shop(['Editor', 'Editor', 'Viewer']);
		const [ana, ben, vera] = s.people as [string, string, string];
		const done = await submit(s, ana, SAID, 'It is clearer.', at(0));
		expect(done).toMatchObject({ ok: true, waiting: true });
		const change = await only(s);
		// Submitting queues its own check; these tests put in the entries they want, so start without it.
		await db().delete(checkEntry).where(eq(checkEntry.documentId, s.id));
		const steps = await stepsKept(db(), change.id);
		const step = steps[0]!;
		return { s, ana, ben, vera, change, step, seen: versionOf(steps, step.sectionId)! };
	};
	type World = Awaited<ReturnType<typeof waiting>>;

	const entryFor = (w: World, over: Partial<typeof checkEntry.$inferInsert> = {}) =>
		db()
			.insert(checkEntry)
			.values({
				kind: 'check',
				documentId: w.s.id,
				organizationId: w.s.orgId,
				submissionId: w.change.id,
				revision: w.change.revision,
				status: 'waiting',
				notBefore: at(0),
				enqueuedAt: at(0),
				...over
			})
			.returning()
			.then((r) => r[0]!);
	const offer = (w: World, over: Partial<typeof suggestion.$inferInsert> = {}) =>
		db()
			.insert(suggestion)
			.values({
				kind: 'wording',
				documentId: w.s.id,
				submissionId: w.change.id,
				sectionId: w.step.sectionId,
				seen: w.seen,
				text: '2. Count the till twice.\n',
				state: 'offered',
				at: at(0),
				...over
			})
			.returning()
			.then((r) => r[0]!);
	/** What the worker writes for a pass: one row per step it tidies (1 and 3 here), none for the rest. */
	const passRows = async (w: World, over: Partial<typeof suggestion.$inferInsert> = {}) => {
		const version = (
			await db().select({ v: document.version }).from(document).where(eq(document.id, w.s.id))
		)[0]!.v;
		const sections = await sectionsOf(db(), w.s.id);
		const rows: (typeof suggestion.$inferSelect)[] = [];
		for (const i of [0, 2]) {
			const sec = sections[i]!;
			rows.push(
				await offer(w, {
					kind: 'pass',
					submissionId: null,
					sectionId: sec.id,
					seen: sec.text,
					baseVersion: version,
					text: sec.text.replace('\n', '.\n'),
					at: at(i),
					...over
				})
			);
		}
		return rows;
	};
	const shown = async (
		w: World,
		who: string,
		checker: 'off' | 'practice' | 'claude' = 'claude'
	) => {
		const r = await checksShown(db(), who, w.s.id, checker);
		if (!r.ok) throw new Error(r.problem);
		return r;
	};
	const label = async (s: Shop, who: string) => (await labelsOf(db(), s.orgId, [who])).get(who)!;
	const log = (s: Shop) =>
		db()
			.select({ type: event.type, who: event.actorLabel, after: event.after, before: event.before })
			.from(event)
			.where(eq(event.documentId, s.id))
			.orderBy(asc(event.id));
	const stateOf = async (id: string) =>
		(await db().select().from(suggestion).where(eq(suggestion.id, id)))[0]!.state;

	describe('what is shown (TSK-FD6E81, TSK-813902)', () => {
		it('says "not checked" with no entry, and that the checker is off when it is', async () => {
			const w = await waiting();
			const [c] = (await shown(w, w.ben)).changes;
			expect(c).toMatchObject({
				status: 'Not checked for clashes yet',
				entry: 'unchecked',
				checker: null,
				practice: false
			});
			expect(c!.steps).toHaveLength(1);
			expect(c!.steps[0]!.status).toBe('Not checked for clashes yet');
			expect((await shown(w, w.ben, 'off')).changes[0]!.status).toBe('The clash checker is off');
		});

		it('maps the newest entry of this revision: waiting and failed are unchecked, taken is checking', async () => {
			const w = await waiting();
			const first = await entryFor(w, { status: 'waiting', enqueuedAt: at(0) });
			expect((await shown(w, w.ana)).changes[0]!.status).toBe('Not checked for clashes yet');
			await db().update(checkEntry).set({ status: 'taken' }).where(eq(checkEntry.id, first.id));
			expect((await shown(w, w.ana)).changes[0]!.status).toBe('Checking');
			await db()
				.update(checkEntry)
				.set({ status: 'failed', error: 'The checker is busy.' })
				.where(eq(checkEntry.id, first.id));
			expect((await shown(w, w.ana)).changes[0]!.status).toBe('Not checked for clashes yet');
		});

		it('says which checker looked, and marks the practice one', async () => {
			const w = await waiting();
			const e = await entryFor(w, { status: 'done', checker: 'practice', finishedAt: at(0) });
			await db()
				.insert(finding)
				.values({
					checkId: e.id,
					documentId: w.s.id,
					submissionId: w.change.id,
					sectionId: w.step.sectionId,
					label: 'contradiction',
					practice: true,
					at: at(0)
				});
			const [c] = (await shown(w, w.ben, 'practice')).changes;
			expect(c).toMatchObject({
				status: 'Checked by the practice checker',
				entry: 'checked',
				checker: 'practice',
				checkerName: 'Kairan practice checker',
				practice: true
			});
			expect(c!.steps[0]!.findings).toEqual([{ label: 'contradiction', practice: true }]);

			await db().update(checkEntry).set({ checker: 'claude' }).where(eq(checkEntry.id, e.id));
			await db().update(finding).set({ practice: false }).where(eq(finding.checkId, e.id));
			const [again] = (await shown(w, w.ben)).changes;
			expect(again).toMatchObject({
				status: 'Checked for clashes',
				checker: 'claude',
				checkerName: 'Kairan clash checker',
				practice: false
			});
		});

		it('shows a checked change as checked even once the checker is switched off', async () => {
			const w = await waiting();
			await entryFor(w, { status: 'done', checker: 'claude', finishedAt: at(0) });
			expect((await shown(w, w.ben, 'off')).changes[0]!.status).toBe('Checked for clashes');
		});

		it('reads only the newest entry, and only at the revision the change is at', async () => {
			const w = await waiting();
			await entryFor(w, { status: 'done', checker: 'claude', enqueuedAt: at(0) });
			await entryFor(w, { status: 'waiting', enqueuedAt: at(1) });
			expect((await shown(w, w.ben)).changes[0]!.status).toBe('Not checked for clashes yet');
			// A check of an older revision says nothing about this one.
			await db()
				.update(checkEntry)
				.set({ revision: w.change.revision + 7 })
				.where(eq(checkEntry.documentId, w.s.id));
			expect((await shown(w, w.ben)).changes[0]!.status).toBe('Not checked for clashes yet');
		});

		it('never reads a quiet finish (done, no checker) as checked, whichever is newest', async () => {
			const w = await waiting();
			await entryFor(w, { status: 'done', checker: null, finishedAt: at(0), enqueuedAt: at(0) });
			expect((await shown(w, w.ben)).changes[0]!.status).toBe('Not checked for clashes yet');
			// A real check after it is shown as checked; a newer waiting entry hides it again.
			await entryFor(w, {
				status: 'done',
				checker: 'claude',
				finishedAt: at(1),
				enqueuedAt: at(1)
			});
			expect((await shown(w, w.ben)).changes[0]!.status).toBe('Checked for clashes');
			await entryFor(w, { status: 'done', checker: null, finishedAt: at(2), enqueuedAt: at(2) });
			expect((await shown(w, w.ben)).changes[0]!.status).toBe('Not checked for clashes yet');
			await entryFor(w, { status: 'waiting', enqueuedAt: at(3) });
			expect((await shown(w, w.ben)).changes[0]!.status).toBe('Not checked for clashes yet');
		});

		it('quotes both sides of a clash it found, with its reading and the practice mark', async () => {
			const w = await waiting();
			const e = await entryFor(w, { status: 'done', checker: 'practice', finishedAt: at(0) });
			await db().insert(foundClash).values({
				documentId: w.s.id,
				organizationId: w.s.orgId,
				checkId: e.id,
				submissionId: w.change.id,
				revision: w.change.revision,
				sectionId: w.step.sectionId,
				text: SAID,
				quote: 'Count the till twice',
				otherSectionId: w.step.sectionId,
				otherText: TEXT,
				otherQuote: 'Count the till',
				why: 'The two steps say different things.',
				practice: true,
				status: 'open'
			});
			// Every reader sees it, the viewer too (ADR-0032 rule 8).
			for (const who of [w.ana, w.ben, w.vera]) {
				const [clash] = (await shown(w, who, 'practice')).changes[0]!.steps[0]!.clashes;
				expect(clash).toMatchObject({
					words: 'Count the till twice',
					otherWords: 'Count the till',
					why: 'The two steps say different things.',
					practice: true
				});
			}
		});

		it('is NOT_FOUND for someone who cannot read the document, as for one that does not exist', async () => {
			const w = await waiting();
			const other = await shop(['Editor']);
			const stranger = other.people[0]!;
			expect(await checksShown(db(), stranger, w.s.id, 'claude')).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
			expect(await checksShown(db(), w.ben, crypto.randomUUID(), 'claude')).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
			expect(await checksShown(db(), w.ben, 'not-an-id', 'claude')).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
		});

		it('shows a wording suggestion to its change author only, and only while it matches the step', async () => {
			const w = await waiting();
			const o = await offer(w);
			const mine = (await shown(w, w.ana)).changes[0]!.steps[0]!.wording;
			expect(mine).toEqual({ id: o.id, seen: w.seen, text: o.text, practice: false });
			for (const who of [w.ben, w.vera, w.s.owner])
				expect((await shown(w, who)).changes[0]!.steps[0]!.wording).toBeNull();
			// Out of date: the step changed, so it is not offered.
			await db()
				.update(suggestion)
				.set({ seen: `${w.seen}x` })
				.where(eq(suggestion.id, o.id));
			expect((await shown(w, w.ana)).changes[0]!.steps[0]!.wording).toBeNull();
		});

		it('offers the rows of one pass as ONE offer to people who can edit, not to a reader', async () => {
			const w = await waiting();
			const rows = await passRows(w);
			expect((await shown(w, w.ben)).pass).toMatchObject({
				id: rows[1]!.id,
				steps: 2,
				practice: false
			});
			expect((await shown(w, w.ana)).pass?.steps).toBe(2);
			expect((await shown(w, w.vera)).pass).toBeNull();
			// For another version of the document it is not offered.
			await db()
				.update(suggestion)
				.set({ baseVersion: rows[0]!.baseVersion! + 1 })
				.where(eq(suggestion.documentId, w.s.id));
			expect((await shown(w, w.ben)).pass).toBeNull();
		});

		it('offers nothing on an archived document, and wording only to an author who can edit', async () => {
			const w = await waiting();
			await passRows(w);
			await offer(w);
			await db()
				.update(document)
				.set({ archivedAt: at(1) })
				.where(eq(document.id, w.s.id));
			expect((await shown(w, w.ben)).pass).toBeNull();
			await db().update(document).set({ archivedAt: null }).where(eq(document.id, w.s.id));
			expect((await shown(w, w.ben)).pass).not.toBeNull();
			expect((await shown(w, w.ana)).changes[0]!.steps[0]!.wording).not.toBeNull();
		});
	});

	describe('a wording suggestion (TSK-DD3D4E, TSK-E37F0A)', () => {
		it("taking it revises the author's step, as the author, and asks again", async () => {
			const w = await waiting();
			const o = await offer(w);
			expect(await takeSuggestion(db(), w.ana, w.s.id, o.id, at(1))).toEqual({ ok: true });
			const [changed] = await db().select().from(submission).where(eq(submission.id, w.change.id));
			expect(changed!.revision).toBe(w.change.revision + 1);
			expect(changed!.status).toBe('waiting');
			expect(changed!.text).toContain('2. Count the till twice.');
			const steps = await stepsKept(db(), w.change.id);
			expect(versionOf(steps, w.step.sectionId)).toBe('2. Count the till twice.\n');
			expect(await stateOf(o.id)).toBe('taken');
			// Nothing official changed: it still waits for agreement.
			expect(await textOf(w.s)).toBe(TEXT);

			const mine = await label(w.s, w.ana);
			const events = (await log(w.s)).filter((e) =>
				['change.revised', 'suggestion.taken'].includes(e.type)
			);
			expect(events.map((e) => e.type)).toEqual(['change.revised', 'suggestion.taken']);
			expect(events.every((e) => e.who === mine)).toBe(true);
			expect(events.at(-1)).toMatchObject({ before: w.seen, after: '2. Count the till twice.\n' });
			// The suggestion is not offered again.
			expect((await shown(w, w.ana)).changes[0]!.steps[0]!.wording).toBeNull();
		});

		it('asks people again: the time to answer starts over once it had gone out', async () => {
			const w = await waiting();
			await advanceDocument(db(), w.s.id, at(30));
			const [out] = await db().select().from(submission).where(eq(submission.id, w.change.id));
			expect(out!.outAt).not.toBeNull();
			const o = await offer(w);
			expect(await takeSuggestion(db(), w.ana, w.s.id, o.id, at(31))).toEqual({ ok: true });
			const [again] = await db().select().from(submission).where(eq(submission.id, w.change.id));
			expect(again!.deadline!.getTime()).toBeGreaterThan(out!.deadline!.getTime());
			expect(again!.revision).toBe(out!.revision + 1);
		});

		it('is refused when the step changed since it was suggested, and nothing changes', async () => {
			const w = await waiting();
			const o = await offer(w, { seen: `${w.seen}but not now` });
			const before = await log(w.s);
			const refused = await takeSuggestion(db(), w.ana, w.s.id, o.id, at(1));
			expect(refused.ok).toBe(false);
			expect(await stateOf(o.id)).toBe('offered');
			expect(await log(w.s)).toEqual(before);
			expect(await editSuggestion(db(), w.ana, w.s.id, o.id, at(1))).toMatchObject({ ok: false });
			expect(await stateOf(o.id)).toBe('offered');
		});

		it('is refused once the change no longer waits', async () => {
			const w = await waiting();
			const o = await offer(w);
			await db()
				.update(submission)
				.set({ status: 'back', backWhy: 'taken', settledAt: at(1) })
				.where(eq(submission.id, w.change.id));
			expect(await takeSuggestion(db(), w.ana, w.s.id, o.id, at(2))).toMatchObject({ ok: false });
			expect(await stateOf(o.id)).toBe('offered');
		});

		it('is answered once: taking it twice, or ignoring a taken one, is refused', async () => {
			const w = await waiting();
			const o = await offer(w);
			expect((await takeSuggestion(db(), w.ana, w.s.id, o.id, at(1))).ok).toBe(true);
			expect((await takeSuggestion(db(), w.ana, w.s.id, o.id, at(2))).ok).toBe(false);
			expect((await ignoreSuggestion(db(), w.ana, w.s.id, o.id, at(2))).ok).toBe(false);
			expect(await stateOf(o.id)).toBe('taken');
		});

		it('is NOT_FOUND for anyone but the author, a reader and a stranger, and changes nothing', async () => {
			const w = await waiting();
			const o = await offer(w);
			const stranger = (await shop(['Editor'])).people[0]!;
			const before = await log(w.s);
			for (const who of [w.ben, w.vera, w.s.owner, stranger]) {
				for (const act of [takeSuggestion, editSuggestion, ignoreSuggestion])
					expect(await act(db(), who, w.s.id, o.id, at(1))).toEqual({
						ok: false,
						problem: NOT_FOUND
					});
			}
			expect(await stateOf(o.id)).toBe('offered');
			expect(await log(w.s)).toEqual(before);
			expect(await takeSuggestion(db(), w.ana, w.s.id, 'not-an-id', at(1))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
		});

		it('is NOT_FOUND through another document of the same team', async () => {
			const w = await waiting();
			const o = await offer(w);
			expect(await takeSuggestion(db(), w.ana, crypto.randomUUID(), o.id, at(1))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
		});

		it("editing opens the suggested words as the author's draft, which revises the change", async () => {
			const w = await waiting();
			const o = await offer(w);
			const before = await log(w.s);
			expect(await editSuggestion(db(), w.ana, w.s.id, o.id, at(1))).toEqual({ ok: true });
			const [mine] = await db()
				.select()
				.from(draft)
				.where(and(eq(draft.documentId, w.s.id), eq(draft.accountId, w.ana)));
			expect(mine).toMatchObject({ submissionId: w.change.id });
			expect(mine!.text).toContain('2. Count the till twice.');
			// A draft is private workspace: no entry, the change is as it was, the suggestion still offered.
			expect(await log(w.s)).toEqual(before);
			expect((await stepsKept(db(), w.change.id)).length).toBe(1);
			expect(await stateOf(o.id)).toBe('offered');
			// A second draft is refused.
			expect(await editSuggestion(db(), w.ana, w.s.id, o.id, at(2))).toMatchObject({ ok: false });
			expect(await takeSuggestion(db(), w.ana, w.s.id, o.id, at(2))).toMatchObject({ ok: true });
		});

		it('queues a check of the new version at the next revision', async () => {
			const w = await waiting();
			const o = await offer(w);
			expect((await takeSuggestion(db(), w.ana, w.s.id, o.id, at(1))).ok).toBe(true);
			const queued = await db()
				.select()
				.from(checkEntry)
				.where(and(eq(checkEntry.submissionId, w.change.id), eq(checkEntry.status, 'waiting')));
			expect(queued.map((e) => [e.kind, e.revision])).toEqual([['check', w.change.revision + 1]]);
		});

		it('refuses an answer that is no longer one step of the same kind', async () => {
			const w = await waiting();
			const before = await log(w.s);
			for (const text of [
				'2. Count the till twice.\n\n3. And the safe.\n',
				'Count the till twice.\n'
			]) {
				const o = await offer(w, { text });
				expect(await takeSuggestion(db(), w.ana, w.s.id, o.id, at(1))).toMatchObject({ ok: false });
				expect(await editSuggestion(db(), w.ana, w.s.id, o.id, at(1))).toMatchObject({ ok: false });
				expect(await stateOf(o.id)).toBe('offered');
			}
			expect(await log(w.s)).toEqual(before);
		});

		it('closes every offer for the step: ignoring the newest does not bring back an older one', async () => {
			const w = await waiting();
			const older = await offer(w, { at: at(0), text: '2. Count the till twice!\n' });
			const newest = await offer(w, { at: at(1) });
			expect((await shown(w, w.ana)).changes[0]!.steps[0]!.wording?.id).toBe(newest.id);
			expect(await ignoreSuggestion(db(), w.ana, w.s.id, newest.id, at(2))).toEqual({ ok: true });
			expect(await stateOf(older.id)).toBe('ignored');
			expect((await shown(w, w.ana)).changes[0]!.steps[0]!.wording).toBeNull();
		});

		it('ignoring puts it aside, as the author, and it is not offered again', async () => {
			const w = await waiting();
			const o = await offer(w);
			expect(await ignoreSuggestion(db(), w.ana, w.s.id, o.id, at(1))).toEqual({ ok: true });
			expect(await stateOf(o.id)).toBe('ignored');
			const ignored = (await log(w.s)).filter((e) => e.type === 'suggestion.ignored');
			expect(ignored).toHaveLength(1);
			expect(ignored[0]!.who).toBe(await label(w.s, w.ana));
			expect((await shown(w, w.ana)).changes[0]!.steps[0]!.wording).toBeNull();
			expect((await takeSuggestion(db(), w.ana, w.s.id, o.id, at(2))).ok).toBe(false);
			// The change is untouched.
			const [same] = await db().select().from(submission).where(eq(submission.id, w.change.id));
			expect(same!.revision).toBe(w.change.revision);
		});

		it("never writes an entry under the checker's name", async () => {
			const w = await waiting();
			const o = await offer(w);
			await takeSuggestion(db(), w.ana, w.s.id, o.id, at(1));
			const who = new Set((await log(w.s)).map((e) => e.who));
			expect([...who].some((n) => n.startsWith('Kairan '))).toBe(false);
		});
	});

	describe('the wording pass (TSK-E37F0A)', () => {
		const draftOf = (w: World, who: string) =>
			db()
				.select()
				.from(draft)
				.where(and(eq(draft.documentId, w.s.id), eq(draft.accountId, who)));
		const states = async (w: World) =>
			(await db().select().from(suggestion).where(eq(suggestion.documentId, w.s.id))).map(
				(r) => r.state
			);

		it("taking it builds the editor's own draft from the official text and never changes the document", async () => {
			const w = await waiting();
			const rows = await passRows(w);
			expect(await takeSuggestion(db(), w.ben, w.s.id, rows[0]!.id, at(1))).toEqual({ ok: true });
			const [mine] = await draftOf(w, w.ben);
			expect(mine!.text).toBe('1. Open the shop.\n2. Count the till\n3. Lock the door.\n');
			expect(mine!.submissionId).toBeNull();
			expect(mine!.baseVersion).toBe(1);
			expect(await textOf(w.s)).toBe(TEXT);
			// Every row of the pass is closed at once.
			expect(await states(w)).toEqual(['taken', 'taken']);
			const taken = (await log(w.s)).filter((e) => e.type === 'suggestion.taken');
			expect(taken.map((e) => e.who)).toEqual([await label(w.s, w.ben)]);
			expect(await draftOf(w, w.ana)).toHaveLength(0);
			expect((await shown(w, w.ben)).pass).toBeNull();
		});

		it('skips a step that no longer says what the checker read, and is refused when none fits', async () => {
			const w = await waiting();
			const rows = await passRows(w);
			const sections = await sectionsOf(db(), w.s.id);
			await db()
				.update(suggestion)
				.set({ seen: 'something else\n' })
				.where(eq(suggestion.id, rows[0]!.id));
			expect(await takeSuggestion(db(), w.ben, w.s.id, rows[1]!.id, at(1))).toEqual({ ok: true });
			expect((await draftOf(w, w.ben))[0]!.text).toBe(
				`${sections[0]!.text}2. Count the till\n3. Lock the door.\n`
			);

			const v = await waiting();
			const more = await passRows(v);
			await db()
				.update(suggestion)
				.set({ seen: 'gone\n' })
				.where(eq(suggestion.documentId, v.s.id));
			expect(await takeSuggestion(db(), v.ben, v.s.id, more[0]!.id, at(1))).toMatchObject({
				ok: false
			});
			expect(await draftOf(v, v.ben)).toHaveLength(0);
			expect(await states(v)).toEqual(['offered', 'offered']);
		});

		it('uses a row only when it is one step of the same kind, and keeps the blank space after it', async () => {
			const w = await waiting();
			const rows = await passRows(w);
			// Missing its final line break: it would join the next step. Fitted, it does not.
			await db()
				.update(suggestion)
				.set({ text: '1. Open the shop.' })
				.where(eq(suggestion.id, rows[0]!.id));
			// Two blocks, where there was one step: left out.
			await db()
				.update(suggestion)
				.set({ text: '3. Lock the door.\n\n4. And the window.\n' })
				.where(eq(suggestion.id, rows[1]!.id));
			expect(await takeSuggestion(db(), w.ben, w.s.id, rows[0]!.id, at(1))).toEqual({ ok: true });
			expect((await draftOf(w, w.ben))[0]!.text).toBe(TEXT.replace('shop', 'shop.'));
			// Only the row used is taken; the one left out is put aside.
			expect(await states(w)).toEqual(['taken', 'ignored']);
		});

		it('is refused when no row is one step of the same kind', async () => {
			const w = await waiting();
			const rows = await passRows(w);
			await db()
				.update(suggestion)
				.set({ text: 'Open the shop.\n' })
				.where(eq(suggestion.id, rows[0]!.id));
			await db()
				.update(suggestion)
				.set({ text: '3. Lock.\n\n4. Window.\n' })
				.where(eq(suggestion.id, rows[1]!.id));
			expect(await takeSuggestion(db(), w.ben, w.s.id, rows[0]!.id, at(1))).toMatchObject({
				ok: false
			});
			expect(await draftOf(w, w.ben)).toHaveLength(0);
			expect(await states(w)).toEqual(['offered', 'offered']);
		});

		it('is refused when the actor has a draft already, and nothing changes', async () => {
			const w = await waiting();
			const rows = await passRows(w);
			await db()
				.insert(draft)
				.values({
					documentId: w.s.id,
					accountId: w.ben,
					text: TEXT,
					baseVersion: 1,
					savedAt: at(0)
				});
			expect(await takeSuggestion(db(), w.ben, w.s.id, rows[0]!.id, at(1))).toMatchObject({
				ok: false
			});
			expect(await states(w)).toEqual(['offered', 'offered']);
			expect((await draftOf(w, w.ben))[0]!.text).toBe(TEXT);
		});

		it('is refused once the document is another version', async () => {
			const w = await waiting();
			const rows = await passRows(w, { baseVersion: 999 });
			expect(await takeSuggestion(db(), w.ben, w.s.id, rows[0]!.id, at(1))).toMatchObject({
				ok: false
			});
			expect(await states(w)).toEqual(['offered', 'offered']);
		});

		it('is refused, taken or ignored, on an archived document', async () => {
			const w = await waiting();
			const rows = await passRows(w);
			await db()
				.update(document)
				.set({ archivedAt: at(1) })
				.where(eq(document.id, w.s.id));
			for (const act of [takeSuggestion, ignoreSuggestion])
				expect(await act(db(), w.ben, w.s.id, rows[0]!.id, at(2))).toMatchObject({ ok: false });
			expect(await states(w)).toEqual(['offered', 'offered']);
			expect(await draftOf(w, w.ben)).toHaveLength(0);
		});

		it('is NOT_FOUND for a reader who cannot edit and for a stranger', async () => {
			const w = await waiting();
			const rows = await passRows(w);
			const stranger = (await shop(['Editor'])).people[0]!;
			for (const who of [w.vera, stranger])
				for (const act of [takeSuggestion, ignoreSuggestion])
					expect(await act(db(), who, w.s.id, rows[0]!.id, at(1))).toEqual({
						ok: false,
						problem: NOT_FOUND
					});
			expect(await states(w)).toEqual(['offered', 'offered']);
		});

		it('ignoring closes every row of the pass, recorded as the editor', async () => {
			const w = await waiting();
			const rows = await passRows(w);
			expect(await ignoreSuggestion(db(), w.ben, w.s.id, rows[1]!.id, at(1))).toEqual({ ok: true });
			expect(await states(w)).toEqual(['ignored', 'ignored']);
			const ignored = (await log(w.s)).filter((e) => e.type === 'suggestion.ignored');
			expect(ignored.map((e) => e.who)).toEqual([await label(w.s, w.ben)]);
			expect((await shown(w, w.ben)).pass).toBeNull();
		});
	});

	it('starts the worker once after taking a wording suggestion, and not for the pass', async () => {
		let kicks = 0;
		setKicker(() => void kicks++);
		try {
			const w = await waiting();
			const o = await offer(w);
			// Submitting the change kicked already; count from here.
			const base = kicks;
			expect((await takeSuggestion(db(), w.ana, w.s.id, o.id, at(1))).ok).toBe(true);
			expect(kicks - base).toBe(1);
			// Refused: no kick.
			expect((await takeSuggestion(db(), w.ana, w.s.id, o.id, at(2))).ok).toBe(false);
			expect(kicks - base).toBe(1);
			const [pass] = await passRows(w);
			expect((await takeSuggestion(db(), w.ben, w.s.id, pass!.id, at(2))).ok).toBe(true);
			expect(kicks - base).toBe(1);
		} finally {
			setKicker(null);
		}
	});

	it('TSK-FD6E81 a combined suggestion is not answered here: it belongs to its clash', async () => {
		const w = await waiting();
		const o = await offer(w, { kind: 'combined' });
		expect(await takeSuggestion(db(), w.ana, w.s.id, o.id, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
	});

	describe('wording on an official line (TSK-DD3D4E)', () => {
		/** An ungated team: Ana's change is official at once, and the checker offers new wording for her line. */
		const official = async () => {
			const s = await shop(['Editor', 'Editor', 'Viewer'], { gated: false });
			const [ana, ben, vera] = s.people as [string, string, string];
			expect(await submit(s, ana, SAID, 'It is clearer.', at(0))).toMatchObject({ ok: true });
			const line = (await sectionsOf(db(), s.id))[1]!;
			const o = await db()
				.insert(suggestion)
				.values({
					kind: 'wording',
					documentId: s.id,
					submissionId: null,
					sectionId: line.id,
					seen: line.text,
					baseVersion: 2,
					text: '2. Count the till twice.\n',
					state: 'offered',
					at: at(1)
				})
				.returning()
				.then((r) => r[0]!);
			return { s, ana, ben, vera, line, o };
		};
		const draftOf = (s: Shop, who: string) =>
			db()
				.select()
				.from(draft)
				.where(and(eq(draft.documentId, s.id), eq(draft.accountId, who)));
		const linesFor = async (s: Shop, who: string) => {
			const r = await checksShown(db(), who, s.id, 'claude');
			if (!r.ok) throw new Error(r.problem);
			return r.lines;
		};

		it("is shown to the line's last editor only, and hidden once the line changed", async () => {
			const x = await official();
			expect(await linesFor(x.s, x.ana)).toEqual([
				{
					id: x.o.id,
					sectionId: x.line.id,
					seen: x.line.text,
					text: x.o.text,
					practice: false
				}
			]);
			for (const who of [x.ben, x.vera, x.s.owner]) expect(await linesFor(x.s, who)).toEqual([]);
			await db()
				.update(section)
				.set({ text: '2. Count the till again\n' })
				.where(eq(section.id, x.line.id));
			expect(await linesFor(x.s, x.ana)).toEqual([]);
		});

		it('taking it opens their own draft with that line reworded, and never touches the document', async () => {
			const x = await official();
			expect(await takeSuggestion(db(), x.ana, x.s.id, x.o.id, at(2))).toEqual({ ok: true });
			const [mine] = await draftOf(x.s, x.ana);
			expect(mine).toMatchObject({ submissionId: null, baseVersion: 2 });
			expect(mine!.text).toBe('1. Open the shop\n2. Count the till twice.\n3. Lock the door\n');
			expect(await textOf(x.s)).toBe(SAID);
			expect(await stateOf(x.o.id)).toBe('taken');
			const taken = (await log(x.s)).filter((e) => e.type === 'suggestion.taken');
			expect(taken.map((e) => e.who)).toEqual([await label(x.s, x.ana)]);
			// No change waits and nothing is queued by it.
			expect(await db().select().from(submission).where(eq(submission.status, 'waiting'))).toEqual(
				expect.not.arrayContaining([expect.objectContaining({ documentId: x.s.id })])
			);
		});

		it('is refused when they have a draft already, or the line changed since', async () => {
			const x = await official();
			await db()
				.insert(draft)
				.values({
					documentId: x.s.id,
					accountId: x.ana,
					text: SAID,
					baseVersion: 2,
					savedAt: at(1)
				});
			expect(await takeSuggestion(db(), x.ana, x.s.id, x.o.id, at(2))).toMatchObject({ ok: false });
			expect(await editSuggestion(db(), x.ana, x.s.id, x.o.id, at(2))).toMatchObject({ ok: false });
			await db().delete(draft).where(eq(draft.documentId, x.s.id));
			await db()
				.update(section)
				.set({ text: '2. Count the till again\n' })
				.where(eq(section.id, x.line.id));
			expect(await takeSuggestion(db(), x.ana, x.s.id, x.o.id, at(2))).toMatchObject({ ok: false });
			expect(await draftOf(x.s, x.ana)).toHaveLength(0);
			expect(await stateOf(x.o.id)).toBe('offered');
		});

		it('editing opens the same draft, and ignoring marks it ignored', async () => {
			const x = await official();
			expect(await editSuggestion(db(), x.ana, x.s.id, x.o.id, at(2))).toEqual({ ok: true });
			expect((await draftOf(x.s, x.ana))[0]!.text).toContain('2. Count the till twice.');
			expect(await stateOf(x.o.id)).toBe('offered');
			expect(await ignoreSuggestion(db(), x.ana, x.s.id, x.o.id, at(3))).toEqual({ ok: true });
			expect(await stateOf(x.o.id)).toBe('ignored');
		});

		it('is NOT_FOUND for everyone else, a reader and a stranger included', async () => {
			const x = await official();
			const stranger = (await shop(['Editor'])).people[0]!;
			for (const who of [x.ben, x.vera, x.s.owner, stranger])
				for (const act of [takeSuggestion, editSuggestion, ignoreSuggestion])
					expect(await act(db(), who, x.s.id, x.o.id, at(2))).toEqual({
						ok: false,
						problem: NOT_FOUND
					});
			expect(await stateOf(x.o.id)).toBe('offered');
			expect(await draftOf(x.s, x.ben)).toHaveLength(0);
		});
	});

	describe('rounding out the wording rules', () => {
		it('gives the author nothing once they cannot edit, and refuses every answer', async () => {
			const w = await waiting();
			const o = await offer(w);
			expect((await shown(w, w.ana)).changes[0]!.steps[0]!.wording).not.toBeNull();
			await db()
				.update(membership)
				.set({ roleId: await w.s.roleId('Viewer') })
				.where(eq(membership.accountId, w.ana));
			expect((await shown(w, w.ana)).changes[0]!.steps[0]!.wording).toBeNull();
			for (const act of [takeSuggestion, editSuggestion, ignoreSuggestion])
				expect(await act(db(), w.ana, w.s.id, o.id, at(1))).toEqual({
					ok: false,
					problem: NOT_FOUND
				});
			expect(await stateOf(o.id)).toBe('offered');
		});

		it('takes only the row answered, and puts the older offers for the step aside as ignored', async () => {
			const w = await waiting();
			const older = await offer(w, { at: at(0), text: '2. Count the till twice!\n' });
			const newest = await offer(w, { at: at(1) });
			expect((await takeSuggestion(db(), w.ana, w.s.id, newest.id, at(2))).ok).toBe(true);
			expect(await stateOf(newest.id)).toBe('taken');
			expect(await stateOf(older.id)).toBe('ignored');
		});

		it('rewrites a new step that replaces a removed one as one reworded step', async () => {
			const w = await waiting();
			const sections = await sectionsOf(db(), w.s.id);
			const target = sections[1]!;
			const added = crypto.randomUUID();
			const text = '2. Tally the till\n';
			await db().delete(submissionStep).where(eq(submissionStep.submissionId, w.change.id));
			const base = {
				submissionId: w.change.id,
				words: w.step.words,
				ownNumber: false,
				from: null
			};
			await db()
				.insert(submissionStep)
				.values([
					{
						...base,
						place: 0,
						kind: 'removed' as const,
						sectionId: target.id,
						before: target.text,
						after: null,
						makes: 'stale-fingerprint',
						replaces: null,
						afterId: null,
						to: null
					},
					{
						...base,
						words: null,
						place: 1,
						kind: 'added' as const,
						sectionId: added,
						before: null,
						after: text,
						makes: null,
						replaces: target.id,
						afterId: sections[0]!.id,
						to: 1
					}
				]);
			const o = await offer(w, { sectionId: added, seen: text, text: '2. Tally the till.\n' });
			expect(await takeSuggestion(db(), w.ana, w.s.id, o.id, at(1))).toEqual({ ok: true });
			const steps = await stepsKept(db(), w.change.id);
			expect(steps).toHaveLength(1);
			expect(steps[0]).toMatchObject({
				kind: 'edited',
				sectionId: target.id,
				after: '2. Tally the till.\n'
			});
			expect(steps[0]!.makes).not.toBe('stale-fingerprint');
			expect(steps[0]!.makes).not.toBeNull();
		});
	});
});
