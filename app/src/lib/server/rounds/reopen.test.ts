import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { document, draft, event, section, submission } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { removeMember } from '#lib/server/team/index.ts';
import { REOPEN_NUMBER_ONLY, reopenView, requestReopen } from './reopen.ts';
import { advanceDocument, openAsDraft, stepsKept } from './index.ts';
import { ownerApprove } from './owner.ts';
import { at, shops, TEXT } from './shop.fixture.ts';

/** TSK-4A0F7A, TSK-95FD4C: reopening a line shows its record first, then asks, in a round or at once. */
describe('reopening a line', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop } = shops(db);

	const lineOf = async (documentId: string, n: number) =>
		(
			await db()
				.select({ id: section.id })
				.from(section)
				.where(eq(section.documentId, documentId))
				.orderBy(asc(section.position))
		)[n]!.id;
	const texts = async (documentId: string) =>
		(
			await db()
				.select({ text: section.text })
				.from(section)
				.where(eq(section.documentId, documentId))
				.orderBy(asc(section.position))
		).map((r) => r.text);
	const WORDS = '2. Count the till twice';
	const ask = async (
		s: Awaited<ReturnType<typeof shop>>,
		who: string,
		over: Partial<Parameters<typeof requestReopen>[2]> = {}
	) => {
		const sectionId = over.sectionId ?? (await lineOf(s.id, 1));
		const view = await reopenView(db(), who, s.id, sectionId);
		return requestReopen(
			db(),
			who,
			{
				documentId: s.id,
				sectionId,
				seen: view?.seen,
				words: WORDS,
				reason: 'It was wrong on Friday.',
				...over
			},
			at(1)
		);
	};

	it('shows an editor the record, the words, the count and a seen token; anyone else gets nothing', async () => {
		const s = await shop(['Editor', 'Viewer'], { gated: false });
		const [editor, viewer] = s.people as [string, string];
		const line = await lineOf(s.id, 1);
		const view = await reopenView(db(), editor, s.id, line);
		expect(view).not.toBeNull();
		expect(view!.words).toBe('2. Count the till');
		expect(view!.reopened).toBe(0);
		expect(view!.record.entries.length).toBeGreaterThan(0);
		const [added] = await db()
			.select({ id: event.id })
			.from(event)
			.where(and(eq(event.sectionId, line), eq(event.type, 'section.added')));
		expect(view!.seen).toBe(String(added!.id));
		// A reader without doc:edit, a stranger, a missing document and a missing line: all the same.
		expect(await reopenView(db(), viewer, s.id, line)).toBeNull();
		expect(await reopenView(db(), await s.join('Viewer'), s.id, line)).toBeNull();
		expect(await reopenView(db(), editor, '00000000-0000-4000-8000-0000000009ff', line)).toBeNull();
		expect(await reopenView(db(), editor, s.id, '00000000-0000-4000-8000-0000000009ff')).toBeNull();
		const refused = await ask(s, viewer);
		expect(refused.ok).toBe(false);
		expect((refused as { problem: string }).problem).toContain('could not be found');
	});

	it('refuses a missing or stale seen, an empty or long reason, no words, and text that fails the check', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		const line = await lineOf(s.id, 1);
		const problem = async (r: ReturnType<typeof ask>) => {
			const done = await r;
			expect(done.ok).toBe(false);
			return (done as { problem: string }).problem;
		};
		expect(await problem(ask(s, who, { seen: undefined }))).toMatch(/changed while you were/);
		expect(await problem(ask(s, who, { seen: '1' }))).toMatch(/changed while you were/);
		expect(await problem(ask(s, who, { reason: '   ' }))).toMatch(/Say why/);
		expect(await problem(ask(s, who, { reason: 'x'.repeat(501) }))).toMatch(/Say why/);
		expect(await problem(ask(s, who, { words: '' }))).toMatch(/new words/);
		expect(await problem(ask(s, who, { words: ' 2. Count the till \n' }))).toMatch(/already/);
		expect(await problem(ask(s, who, { words: 'x'.repeat(200_000) }))).toBeTruthy();
		// Nothing was written by any of them.
		expect(await texts(s.id)).toEqual(TEXT.split(/(?<=\n)/));
		expect(
			await db()
				.select()
				.from(event)
				.where(and(eq(event.sectionId, line), eq(event.type, 'line.reopened')))
		).toHaveLength(0);
		// A record that moved on since it was shown.
		const view = (await reopenView(db(), who, s.id, line))!;
		expect((await ask(s, who, { seen: view.seen })).ok).toBe(true);
		expect(await problem(ask(s, who, { seen: view.seen }))).toMatch(/changed while you were/);
	});

	it('goes official at once where there is no gate, with its entry pointing at the entry it questions', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		const line = await lineOf(s.id, 1);
		const view = (await reopenView(db(), who, s.id, line))!;
		const done = await ask(s, who);
		expect(done).toEqual({ ok: true, version: 2 });
		expect(await texts(s.id)).toEqual(['1. Open the shop\n', `${WORDS}\n`, '3. Lock the door\n']);
		const [reopened] = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'line.reopened')));
		expect(reopened).toMatchObject({
			sectionId: line,
			after: view.seen,
			reason: 'It was wrong on Friday.',
			submissionId: null
		});
		const [edited] = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'section.edited')));
		expect(edited!.at).toEqual(reopened!.at);
		// The count now includes it.
		expect((await reopenView(db(), who, s.id, line))!.reopened).toBe(1);
	});

	it('goes into a round where the document asks for agreement, and keeps the person’s own draft', async () => {
		const s = await shop(['Editor'], { gated: true });
		const who = s.people[0]!;
		const line = await lineOf(s.id, 1);
		const mine = TEXT + '4. Mine\n';
		expect((await saveDraft(db(), who, s.id, { text: mine, baseVersion: 1 }, at(0))).ok).toBe(true);
		const view = (await reopenView(db(), who, s.id, line))!;
		const done = await ask(s, who);
		expect(done).toEqual({ ok: true, version: 1, waiting: true });
		expect(await texts(s.id)).toEqual(TEXT.split(/(?<=\n)/));
		const [waiting] = await db().select().from(submission).where(eq(submission.documentId, s.id));
		expect(waiting!.status).toBe('waiting');
		const [reopened] = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'line.reopened')));
		expect(reopened).toMatchObject({
			sectionId: line,
			after: view.seen,
			submissionId: waiting!.id
		});
		const kept = await db().select().from(draft).where(eq(draft.documentId, s.id));
		expect(kept).toHaveLength(1);
		expect(kept[0]!.text).toBe(mine);
	});

	it('refuses words that would change more than this one line, and says what to do', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		const wrong = async (words: string) => {
			const done = await ask(s, who, { words });
			expect(done.ok).toBe(false);
			expect((done as { problem: string }).problem).toMatch(/more than this one line/);
		};
		// No number: it joins the step before as a continuation.
		await wrong('Count the till twice');
		// A blank line, or a code fence left open, makes or swallows blocks.
		await wrong('2. Count the till\n\n3. Twice');
		await wrong('2. Count the till\n```\nand lock up');
		expect(await texts(s.id)).toEqual(TEXT.split(/(?<=\n)/));
		// A small rewording that keeps the number is one edit.
		expect((await ask(s, who, { words: '2. Count the till and the float' })).ok).toBe(true);
	});

	it('takes a full rewording as one edit of the line, its id kept, and changes no other line (pinned pairing)', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		const line = await lineOf(s.id, 1);
		const before = await texts(s.id);
		const done = await ask(s, who, { words: '2. Two people count the cash together' });
		expect(done).toMatchObject({ ok: true });
		const after = await texts(s.id);
		expect(after[1]).toBe('2. Two people count the cash together\n');
		expect(after.filter((_, i) => i !== 1)).toEqual(before.filter((_, i) => i !== 1));
		expect(await lineOf(s.id, 1)).toBe(line);
		const edits = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'section.edited')));
		expect(edits).toHaveLength(1);
		expect(edits[0]!.sectionId).toBe(line);
		const others = await db()
			.select()
			.from(event)
			.where(
				and(eq(event.documentId, s.id), inArray(event.type, ['section.added', 'section.removed']))
			);
		expect(others.filter((e) => e.at.getTime() === at(1).getTime())).toEqual([]);
	});

	it('refuses the same request sent twice, where it waits for agreement too', async () => {
		for (const gated of [true, false]) {
			const s = await shop(['Editor'], { gated });
			const who = s.people[0]!;
			const line = await lineOf(s.id, 1);
			const seen = (await reopenView(db(), who, s.id, line))!.seen;
			expect((await ask(s, who, { seen })).ok).toBe(true);
			const again = await ask(s, who, { seen, words: '2. Count the till, then the float' });
			expect(again.ok).toBe(false);
			expect((again as { problem: string }).problem).toMatch(/changed while you were/);
			expect(
				await db()
					.select()
					.from(event)
					.where(and(eq(event.documentId, s.id), eq(event.type, 'line.reopened')))
			).toHaveLength(1);
		}
	});

	it('moves what was seen on a reopening, but points a later one at the line’s own entry, never at another question', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: true });
		const [first, second] = [s.people[0]!, s.people[1]!];
		const line = await lineOf(s.id, 1);
		const before = (await reopenView(db(), first, s.id, line))!;
		expect((await ask(s, first, { seen: before.seen })).ok).toBe(true);
		const reopenings = () =>
			db()
				.select()
				.from(event)
				.where(and(eq(event.documentId, s.id), eq(event.type, 'line.reopened')))
				.orderBy(asc(event.id));
		const [one] = await reopenings();
		// The reopening is in the record, so it is what a person now sees last, and it is counted.
		const now = (await reopenView(db(), second, s.id, line))!;
		expect(now.seen).toBe(String(one!.id));
		expect(now.reopened).toBe(1);
		expect(
			(await ask(s, second, { seen: now.seen, words: '2. Count the till and the float' })).ok
		).toBe(true);
		const [, two] = await reopenings();
		// Both question what the line said, not each other.
		expect(one!.after).toBe(before.seen);
		expect(two!.after).toBe(before.seen);
	});

	it('writes its entry with the team and the person’s label, and is nothing to an archived document, another team or a removed member', async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [who, leaver] = s.people as [string, string];
		const line = await lineOf(s.id, 1);
		expect((await ask(s, who)).ok).toBe(true);
		const [entry] = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'line.reopened')));
		const [edited] = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'section.edited')));
		expect(entry!.organizationId).toBe(s.orgId);
		expect(entry!.actorLabel).toBe(edited!.actorLabel);

		// Another team's editor, and one who has been removed.
		const other = await shop(['Editor'], { gated: false });
		const stranger = other.people[0]!;
		expect(await reopenView(db(), stranger, s.id, line)).toBeNull();
		const gone = async (r: ReturnType<typeof requestReopen>) => {
			const done = await r;
			expect(done.ok).toBe(false);
			expect((done as { problem: string }).problem).toContain('could not be found');
		};
		// A real `seen` of an editor of this document, so only the access check can refuse.
		const real = (await reopenView(db(), who, s.id, line))!.seen;
		const asked = (by: string, over = {}) =>
			requestReopen(
				db(),
				by,
				{ documentId: s.id, sectionId: line, seen: real, words: WORDS + '!', reason: 'x', ...over },
				at(3)
			);
		await gone(asked(stranger));
		expect(await reopenView(db(), leaver, s.id, line)).not.toBeNull();
		expect(await removeMember(db(), s.owner, leaver, at(2))).toMatchObject({ ok: true });
		expect(await reopenView(db(), leaver, s.id, line)).toBeNull();
		await gone(asked(leaver));

		// Archived: read-only, so neither the view nor the request. Set directly: archiving needs doc:read and
		// doc:delete, which the owner lacks in this scene, and the code under test only reads archivedAt.
		await db()
			.update(document)
			.set({ archivedAt: at(4) })
			.where(eq(document.id, s.id));
		expect(await reopenView(db(), who, s.id, line)).toBeNull();
		await gone(asked(who));
	});

	it('takes a short line the diff cannot pair as one edit of that line', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		const line = await lineOf(s.id, 1);
		await db().update(section).set({ text: '2. Yes\n' }).where(eq(section.id, line));
		expect(await ask(s, who, { words: '2. No' })).toMatchObject({ ok: true });
		expect((await texts(s.id))[1]).toBe('2. No\n');
		expect(await lineOf(s.id, 1)).toBe(line);
	});

	it('keeps the line’s current number when it was renumbered while the page was open', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		const line = await lineOf(s.id, 1);
		const view = (await reopenView(db(), who, s.id, line))!;
		await db().update(section).set({ text: '3. Count the till\n' }).where(eq(section.id, line));
		expect(await ask(s, who, { seen: view.seen, words: '2. Count the till twice' })).toMatchObject({
			ok: true
		});
		expect((await texts(s.id))[1]).toBe('3. Count the till twice\n');
		// Only the number differs from what it says now: reopening keeps the number, so nothing changes.
		const t = await shop(['Editor'], { gated: false });
		const tl = await lineOf(t.id, 1);
		const seen = (await reopenView(db(), t.people[0]!, t.id, tl))!.seen;
		await db().update(section).set({ text: '3. Count the till\n' }).where(eq(section.id, tl));
		const same = await ask(t, t.people[0]!, { seen, words: '2. Count the till' });
		expect(same.ok).toBe(false);
		expect(same).toMatchObject({ ok: false, problem: REOPEN_NUMBER_ONLY });
	});

	it('answers at once for a line with a long run of blank space inside it', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		const line = await lineOf(s.id, 1);
		await db()
			.update(section)
			.set({ text: `2. a${' '.repeat(150_000)}b\n` })
			.where(eq(section.id, line));
		const started = performance.now();
		await ask(s, who, { words: '2. Count the till' });
		expect(performance.now() - started).toBeLessThan(10_000);
	});

	it('leaves a renumbering out of what was seen, as the record does', async () => {
		const s = await shop(['Editor'], { gated: false });
		const who = s.people[0]!;
		const line = await lineOf(s.id, 1);
		const before = (await reopenView(db(), who, s.id, line))!.seen;
		// An edit that changes only the list number (as renumbering does) is not an entry of the record.
		await db()
			.insert(event)
			.values({
				documentId: s.id,
				organizationId: s.orgId,
				sectionId: line,
				type: 'section.edited',
				actorLabel: 'x',
				at: at(1),
				before: '2. Count the till\n',
				after: '3. Count the till\n'
			});
		expect((await reopenView(db(), who, s.id, line))!.seen).toBe(before);
	});

	describe('a reopen that waits keeps its line, whatever its new words look like (pinned pairing)', () => {
		const FULL = '2. Two people count the cash together';
		const cases = [
			['a full rewording', FULL, '2. Count the till\n'],
			['a short line the diff cannot pair', '2. No', '2. Yes\n']
		] as const;
		const sectionsOf = async (documentId: string) =>
			db()
				.select({ id: section.id, text: section.text })
				.from(section)
				.where(eq(section.documentId, documentId))
				.orderBy(asc(section.position));
		/** What a reopen of line 2 leaves: one edit on the line, its id and every other line as they were. */
		const checkSettled = async (
			s: Awaited<ReturnType<typeof shop>>,
			who: string,
			before: { id: string; text: string }[],
			words: string,
			changeId: string,
			otherEdited: number | null
		) => {
			const now = await sectionsOf(s.id);
			expect(now.map((x) => x.id)).toEqual(before.map((x) => x.id));
			expect(now[1]!.text).toBe(words + '\n');
			now.forEach((x, i) => {
				if (i !== 1 && i !== otherEdited) expect(x.text).toBe(before[i]!.text);
			});
			const entries = await db()
				.select()
				.from(event)
				.where(and(eq(event.documentId, s.id), eq(event.submissionId, changeId)));
			expect(entries.filter((e) => e.type === 'section.edited')).toHaveLength(1);
			expect(entries.find((e) => e.type === 'section.edited')!.sectionId).toBe(before[1]!.id);
			expect(entries.filter((e) => /^section\.(added|removed)$/.test(e.type))).toEqual([]);
			const view = (await reopenView(db(), who, s.id, before[1]!.id))!;
			expect(view.reopened).toBe(1);
			expect(view.record.entries.length).toBeGreaterThanOrEqual(2);
		};

		for (const [name, words, was] of cases) {
			it(`goes into a round as one edited step of the line, and is one edit when the round closes: ${name}`, async () => {
				const s = await shop(['Editor'], { gated: true });
				const who = s.people[0]!;
				const line = await lineOf(s.id, 1);
				if (was !== '2. Count the till\n')
					await db().update(section).set({ text: was }).where(eq(section.id, line));
				const before = await sectionsOf(s.id);
				expect(await ask(s, who, { words })).toMatchObject({ ok: true, waiting: true });
				const [change] = await db()
					.select()
					.from(submission)
					.where(eq(submission.documentId, s.id));
				const kept = await stepsKept(db(), change!.id);
				expect(kept).toHaveLength(1);
				expect(kept[0]).toMatchObject({ kind: 'edited', sectionId: line });
				await advanceDocument(db(), s.id, at(1000));
				expect(
					(await db().select().from(submission).where(eq(submission.id, change!.id)))[0]!.status
				).toBe('agreed');
				await checkSettled(s, who, before, words, change!.id, null);
			});

			it(`is one edit of the line when the owner approves it: ${name}`, async () => {
				const s = await shop(['Editor', 'Approver'], { gated: false });
				const [who, owner] = s.people as [string, string];
				expect(await setOwner(db(), s.owner, s.id, { ownerId: owner }, at(0))).toEqual({
					ok: true
				});
				expect(await setSignOff(db(), s.owner, s.id, { on: true }, at(0))).toEqual({ ok: true });
				const line = await lineOf(s.id, 1);
				if (was !== '2. Count the till\n')
					await db().update(section).set({ text: was }).where(eq(section.id, line));
				const before = await sectionsOf(s.id);
				expect(await ask(s, who, { words })).toMatchObject({ ok: true, waiting: true });
				const [change] = await db()
					.select()
					.from(submission)
					.where(eq(submission.documentId, s.id));
				expect((await stepsKept(db(), change!.id)).map((k) => k.kind)).toEqual(['edited']);
				const done = await ownerApprove(
					db(),
					owner,
					s.id,
					{ submissionId: change!.id, revision: change!.revision },
					at(3)
				);
				expect(done).toEqual({ ok: true });
				await checkSettled(s, who, before, words, change!.id, null);
			});
		}

		it('is still one edit when another line became official between sending it and the round closing', async () => {
			const s = await shop(['Editor'], { gated: true });
			const who = s.people[0]!;
			const before = await sectionsOf(s.id);
			expect(await ask(s, who, { words: FULL })).toMatchObject({ ok: true, waiting: true });
			const [change] = await db().select().from(submission).where(eq(submission.documentId, s.id));
			// Another change made line 3 official meanwhile: the document is a version on.
			await db()
				.update(section)
				.set({ text: '3. Lock the door and the window\n' })
				.where(eq(section.id, before[2]!.id));
			await db().update(document).set({ version: 2 }).where(eq(document.id, s.id));
			await advanceDocument(db(), s.id, at(1000));
			expect(
				(await db().select().from(submission).where(eq(submission.id, change!.id)))[0]!.status
			).toBe('agreed');
			await checkSettled(s, who, before, FULL, change!.id, 2);
			expect((await sectionsOf(s.id))[2]!.text).toBe('3. Lock the door and the window\n');
		});

		it('pairs a revision that makes more than the one line as any other change, and goes back when its line is gone', async () => {
			const s = await shop(['Editor'], { gated: true });
			const who = s.people[0]!;
			const before = await sectionsOf(s.id);
			expect(await ask(s, who, { words: '2. Count the till twice' })).toMatchObject({ ok: true });
			const [change] = await db().select().from(submission).where(eq(submission.documentId, s.id));
			// Revised: the line (L) goes out and a new step (D) comes in; the step after it (C) stays the same one.
			expect(await openAsDraft(db(), who, s.id, change!.id, at(2))).toEqual({ ok: true });
			const text = '1. Open the shop\n2. Lock the door\n3. Turn off the lights\n';
			expect((await saveDraft(db(), who, s.id, { text, baseVersion: 1 }, at(2))).ok).toBe(true);
			const mine = (await openEditor(db(), who, s.id))!.draft!;
			expect(
				await submitDraft(
					db(),
					who,
					s.id,
					{ reason: 'Different.', baseVersion: mine.baseVersion, savedAt: at(2).toISOString() },
					at(2)
				)
			).toMatchObject({ ok: true, waiting: true });
			expect(
				(await stepsKept(db(), change!.id)).some(
					(k) => k.kind === 'edited' && k.sectionId === before[1]!.id
				)
			).toBe(false);
			await advanceDocument(db(), s.id, at(5000));
			const now = await sectionsOf(s.id);
			expect(now.map((x) => x.text)).toEqual(text.split(/(?<=\n)/));
			expect(now[1]!.id).toBe(before[2]!.id);
			expect(now.some((x) => x.id === before[1]!.id)).toBe(false);
			const entries = await db()
				.select({ type: event.type })
				.from(event)
				.where(and(eq(event.documentId, s.id), eq(event.submissionId, change!.id)));
			expect(entries.map((e) => e.type)).toEqual(
				expect.arrayContaining(['section.removed', 'section.added'])
			);
		});

		it('sends a reopen back as changed, with no entry for any step, when its line was taken out meanwhile', async () => {
			const s = await shop(['Editor'], { gated: true });
			const who = s.people[0]!;
			const before = await sectionsOf(s.id);
			expect(await ask(s, who, { words: FULL })).toMatchObject({ ok: true, waiting: true });
			const [change] = await db().select().from(submission).where(eq(submission.documentId, s.id));
			await db().delete(section).where(eq(section.id, before[1]!.id));
			await db().update(document).set({ version: 2 }).where(eq(document.id, s.id));
			await advanceDocument(db(), s.id, at(1000));
			const [after] = await db().select().from(submission).where(eq(submission.id, change!.id));
			expect(after!.status).toBe('back');
			const entries = await db()
				.select({ type: event.type })
				.from(event)
				.where(and(eq(event.documentId, s.id), eq(event.submissionId, change!.id)));
			expect(entries.filter((e) => e.type.startsWith('section.'))).toEqual([]);
		});

		it('never lets the pin decide another line: a revision that pairs the line with other words keeps that pairing', async () => {
			const s = await shop(['Editor'], { gated: true });
			const who = s.people[0]!;
			const before = await sectionsOf(s.id);
			expect(await ask(s, who, { words: '2. Count the till twice' })).toMatchObject({ ok: true });
			const [change] = await db().select().from(submission).where(eq(submission.documentId, s.id));
			expect(await openAsDraft(db(), who, s.id, change!.id, at(2))).toEqual({ ok: true });
			const text = '1. Open the shop\n2. Sweep the floor\n3. Count the till and the float\n';
			expect((await saveDraft(db(), who, s.id, { text, baseVersion: 1 }, at(2))).ok).toBe(true);
			const mine = (await openEditor(db(), who, s.id))!.draft!;
			expect(
				await submitDraft(
					db(),
					who,
					s.id,
					{ reason: 'Different.', baseVersion: mine.baseVersion, savedAt: at(2).toISOString() },
					at(2)
				)
			).toMatchObject({ ok: true, waiting: true });
			await advanceDocument(db(), s.id, at(5000));
			const now = await sectionsOf(s.id);
			expect(now.map((x) => x.text)).toEqual(text.split(/(?<=\n)/));
			// The line keeps its id with the words the plain pairing gave it, and the pin does not hand it the sweeping.
			expect(now[2]!.id).toBe(before[1]!.id);
			expect(now[1]!.id).not.toBe(before[1]!.id);
		});
	});
});
