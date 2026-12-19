/** TSK-8CC4BB TSK-4A3ED5 TSK-C70989 TSK-43A28F TSK-647CA1 TSK-C47CB4 TSK-A7386C TSK-EBF8FD settling the clashes the checker found. */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setKicker } from '#lib/server/checks/kick.ts';
import { openLocal } from '#lib/server/db/local.ts';
import {
	checkEntry,
	document,
	draft,
	event,
	foundClash,
	foundClashSide,
	membership,
	section,
	submission,
	submissionStep,
	suggestion
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { NOT_FOUND } from '#lib/server/team/index.ts';
import {
	acceptFound,
	askForCombined,
	breakFoundTie,
	keepFound,
	notAClash,
	proposeFound,
	seenFor
} from './found.ts';
import { openFoundClashes } from './found-open.ts';
import { advanceDocument, labelsOf, setRounds, waitingOn } from './index.ts';
import { documentPending, waitingFor } from './pending.ts';
import { keepVersion, takeVersion } from './settling.ts';
import { at, shops, T0, TEXT, type Shop } from './shop.fixture.ts';

const TWICE = TEXT.replace('Count the till', 'Count the till twice');
const AT_5 = TEXT.replace('Count the till', 'Count the till at 5');

describe('settling the clashes the checker found', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes, log } = shops(db);

	const quick = async (roles: string[]) => {
		const s = await shop(roles);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		return s;
	};
	const waitingOf = async (s: Shop, accountId: string) =>
		(await changes(s)).find((c) => c.accountId === accountId && c.status === 'waiting')!;
	const stepOf = async (submissionId: string, containing = 'twice') =>
		(
			await db().select().from(submissionStep).where(eq(submissionStep.submissionId, submissionId))
		).find((x) => (x.after ?? '').includes(containing))!;
	/** The person behind the newest entry that edited a step: the last editor of an official line. */
	const editedBy = async (s: Shop, sectionId: string, accountId: string, when: Date) => {
		const label = (await labelsOf(db(), s.orgId, [accountId])).get(accountId)!;
		await db().insert(event).values({
			documentId: s.id,
			organizationId: s.orgId,
			sectionId,
			type: 'section.edited',
			actorLabel: label,
			viaAgent: false,
			at: when
		});
	};
	const checked = async (s: Shop, changeId: string) =>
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

	/** A clash between "twice" in a change and the official line "3. Lock the door", the line last edited by `editor`. */
	const setup = async (s?: Shop, opts: { text?: string; ownLine?: boolean } = {}) => {
		const shopped = s ?? (await quick(['Editor', 'Editor', 'Viewer']));
		const [author, editor, viewer] = shopped.people as [string, string, string];
		await submit(shopped, author, opts.text ?? TWICE, 'The count was wrong.', T0);
		const change = await waitingOf(shopped, author);
		const line = (await sectionsOf(db(), shopped.id)).find((x) =>
			x.text.includes('Lock the door')
		)!;
		// With `ownLine` the change's author is also the line's last editor: the worker stores nobody for the other side.
		await editedBy(shopped, line.id, opts.ownLine ? author : editor, at(-50));
		const step = await stepOf(change.id);
		const [f] = await db()
			.insert(foundClash)
			.values({
				documentId: shopped.id,
				organizationId: shopped.orgId,
				checkId: await checked(shopped, change.id),
				submissionId: change.id,
				revision: change.revision,
				sectionId: step.sectionId,
				text: step.after!,
				quote: 'Count the till twice',
				otherSubmissionId: null,
				otherSectionId: line.id,
				otherText: line.text,
				otherQuote: 'Lock the door',
				why: 'They disagree.',
				status: 'open'
			})
			.returning();
		await db()
			.insert(foundClashSide)
			.values([
				{ clashId: f!.id, accountId: author, role: 'change' },
				{ clashId: f!.id, accountId: opts.ownLine ? null : editor, role: 'other' }
			]);
		return { s: shopped, author, editor, viewer, change, line, f: f! };
	};
	/** What a page would send back with an answer from this person. */
	const input = async (s: Shop, who: string, now = at(1)) => {
		const c = (await documentPending(db(), who, s.id, { now }))!.clashes.find((x) => x.found);
		return { clashId: c!.id, seen: c!.seen };
	};
	const row = async (id: string) =>
		(await db().select().from(foundClash).where(eq(foundClash.id, id)))[0]!;
	const sideOf = async (id: string, accountId: string) =>
		(
			await db()
				.select()
				.from(foundClashSide)
				.where(and(eq(foundClashSide.clashId, id), eq(foundClashSide.accountId, accountId)))
		)[0]!;
	const types = async (s: Shop, changeId: string) => (await log(s, changeId)).map((e) => e.type);
	const draftOf = async (s: Shop, who: string) =>
		(
			await db()
				.select()
				.from(draft)
				.where(and(eq(draft.documentId, s.id), eq(draft.accountId, who)))
		)[0];

	it('shows a found clash to every reader, with both versions, the checker and what each side was told', async () => {
		const { s, author, editor, viewer, f } = await setup();
		const mine = (await documentPending(db(), author, s.id, { now: at(1) }))!;
		expect([mine.clashCount, mine.clashesForYou]).toEqual([1, 1]);
		const c = mine.clashes[0]!;
		expect(c.found).toMatchObject({
			line: true,
			practice: false,
			checker: 'Kairan clash checker',
			why: 'They disagree.',
			you: 'change',
			change: { quote: 'Count the till twice' },
			other: { quote: 'Lock the door', words: '3. Lock the door\n' },
			outcome: 'waiting'
		});
		expect(c.found!.relay).toMatchObject({ words: '3. Lock the door\n', reason: null });
		expect(c.versions).toHaveLength(2);
		expect(c.seen).toBe('3. Lock the door\n');
		const theirs = (await documentPending(db(), editor, s.id, { now: at(1) }))!.clashes[0]!;
		expect(theirs.found!.relay).toMatchObject({
			words: '2. Count the till twice\n',
			reason: 'The count was wrong.'
		});
		const reader = (await documentPending(db(), viewer, s.id, { now: at(1) }))!;
		expect([reader.clashCount, reader.clashesForYou]).toEqual([1, 0]);
		expect(reader.clashes[0]!.found!.relay).toBeNull();
		expect(reader.clashes[0]!.found!.unresolved.map((u) => u.words)).toEqual([
			'2. Count the till twice\n',
			'3. Lock the door\n'
		]);
		// The team owner is not on a side: both texts, and not asked while someone can answer.
		const owner = (await documentPending(db(), s.owner, s.id, { now: at(1) }))!;
		expect(owner.clashesForYou).toBe(0);
		expect(f.id).toBe(c.id);
		expect((await waitingFor(db(), author, at(1))).settle.map((d) => d.id)).toContain(s.id);
		expect((await waitingFor(db(), viewer, at(1))).settle).toEqual([]);
	});

	it('shows an outsider nothing and lets them answer nothing', async () => {
		const { s, f } = await setup();
		const other = await shop(['Editor']);
		expect(await documentPending(db(), other.owner, s.id, { now: at(1) })).toBeNull();
		const asked = { clashId: f.id, seen: '' };
		for (const result of [
			await keepFound(db(), other.owner, s.id, asked, at(1)),
			await acceptFound(db(), other.owner, s.id, asked, at(1)),
			await notAClash(db(), other.owner, s.id, { ...asked, reason: 'No.' }, at(1)),
			await breakFoundTie(db(), other.owner, s.id, { ...asked, take: 'change' }, at(1)),
			await askForCombined(db(), other.owner, s.id, { clashId: f.id }, at(1))
		])
			expect(result).toEqual({ ok: false, problem: NOT_FOUND });
	});

	it('refuses an answer from a reader on neither side, and one to words that changed', async () => {
		const { s, author, viewer, f } = await setup();
		const seen = (await input(s, viewer)).seen;
		expect(await keepFound(db(), viewer, s.id, { clashId: f.id, seen }, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		const stale = await keepFound(db(), author, s.id, { clashId: f.id, seen: 'old words' }, at(1));
		expect(stale).toMatchObject({
			ok: false,
			problem: expect.stringContaining('came in since') as string
		});
		expect(await sideOf(f.id, author)).toMatchObject({ answer: null });
		expect(seenFor({ changeText: 'a', otherText: 'b' }, 'change')).toBe('b');
	});

	it('keep mine settles nothing, is recorded as the person, and is refused a second time', async () => {
		const { s, author, change, f } = await setup();
		const asked = await input(s, author);
		expect(await keepFound(db(), author, s.id, asked, at(1))).toEqual({ ok: true });
		expect(await sideOf(f.id, author)).toMatchObject({
			answer: 'kept',
			seen: '3. Lock the door\n'
		});
		expect((await row(f.id)).status).toBe('open');
		expect(await keepFound(db(), author, s.id, asked, at(2))).toMatchObject({ ok: false });
		const kept = (await log(s, change.id)).filter((e) => e.type === 'clash.kept');
		expect(kept).toHaveLength(1);
		expect(kept[0]!.who).not.toMatch(/checker/);
		// Not stuck yet: the owner is not asked.
		expect((await waitingFor(db(), s.owner, at(1))).settle.map((d) => d.id)).not.toContain(s.id);
		// Both kept: only the tie-breaker is asked now.
		await keepFound(db(), s.people[1]!, s.id, await input(s, s.people[1]!), at(2));
		const owner = (await documentPending(db(), s.owner, s.id, { now: at(3) }))!;
		expect(owner.clashes[0]).toMatchObject({ forYou: true, stuck: true });
		expect(owner.clashesForYou).toBe(1);
		expect((await waitingFor(db(), s.owner, at(3))).settle.map((d) => d.id)).toContain(s.id);
	});

	it('holds the change at its deadline until the line editor accepts: settled, carried on, their line in a draft', async () => {
		const { s, author, editor, change, f } = await setup();
		await advanceDocument(db(), s.id, at(50));
		expect((await waitingOf(s, author)).heldAt).not.toBeNull();
		const before = (await sectionsOf(db(), s.id)).map((x) => x.text).join('');
		expect(await acceptFound(db(), editor, s.id, await input(s, editor, at(50)), at(51))).toEqual({
			ok: true,
			drafted: true
		});
		expect(await row(f.id)).toMatchObject({
			status: 'settled',
			closedBy: expect.any(String) as string
		});
		expect((await changes(s)).find((c) => c.id === change.id)!.status).toBe('agreed');
		expect((await sectionsOf(db(), s.id)).map((x) => x.text).join('')).toContain('twice');
		// The line is theirs to bring in line, in their own draft: never changed by itself.
		const d = await draftOf(s, editor);
		expect(d!.text).toContain('3. Lock the door');
		expect(d!.text).toBe(before);
		expect(await types(s, change.id)).toContain('clash.accepted');
	});

	it('does not open a second draft, and does not settle, while the editor has one', async () => {
		const { s, editor, f } = await setup();
		await db()
			.insert(draft)
			.values({ documentId: s.id, accountId: editor, baseVersion: 1, text: TEXT, savedAt: T0 });
		const done = await acceptFound(db(), editor, s.id, await input(s, editor), at(1));
		expect(done).toMatchObject({ ok: false, problem: expect.stringContaining('draft') as string });
		expect((await row(f.id)).status).toBe('open');
	});

	it("takes the step out of a change whose author accepts the other's version", async () => {
		const { s, author, change, f } = await setup();
		expect(await acceptFound(db(), author, s.id, await input(s, author), at(1))).toEqual({
			ok: true
		});
		expect((await row(f.id)).status).toBe('settled');
		// The change had nothing else: it ends, with its author, who has seen it.
		expect((await changes(s)).find((c) => c.id === change.id)).toMatchObject({ status: 'back' });
		expect(await types(s, change.id)).toEqual(
			expect.arrayContaining(['clash.accepted', 'clash.dropped'])
		);
		expect(await draftOf(s, author)).toBeUndefined();
	});

	it("a change's author proposes something else: the change is revised and checked again, the clash is over", async () => {
		const { s, author, change, f } = await setup();
		const queued = async () =>
			db().$count(checkEntry, and(eq(checkEntry.kind, 'check'), eq(checkEntry.status, 'waiting')));
		const before = await queued();
		const done = await proposeFound(
			db(),
			author,
			s.id,
			{ ...(await input(s, author)), words: 'Count the till twice, then lock the door.' },
			at(1)
		);
		expect(done).toEqual({ ok: true });
		const [now] = await db().select().from(submission).where(eq(submission.id, change.id));
		expect(now!.revision).toBe(change.revision + 1);
		expect(await queued()).toBe(before + 1);
		expect(await openFoundClashes(db(), s.id, await waitingOn(db(), s.id), [])).toEqual([]);
		expect(await sideOf(f.id, author)).toMatchObject({ answer: 'combined' });
		expect(await types(s, change.id)).toEqual(
			expect.arrayContaining(['clash.combined', 'change.revised'])
		);
		const nothing = await proposeFound(
			db(),
			author,
			s.id,
			{ clashId: f.id, seen: '', words: 'x' },
			at(2)
		);
		expect(nothing).toMatchObject({ ok: false });
	});

	it("a line's editor proposes something else: their words open as their own draft, settling nothing", async () => {
		const { s, editor, f } = await setup();
		const done = await proposeFound(
			db(),
			editor,
			s.id,
			{ ...(await input(s, editor)), words: 'Lock the door and the safe' },
			at(1)
		);
		expect(done).toEqual({ ok: true });
		expect((await draftOf(s, editor))!.text).toContain('3. Lock the door and the safe');
		expect((await row(f.id)).status).toBe('open');
		expect(await sideOf(f.id, editor)).toMatchObject({ answer: 'combined' });
	});

	it('not a clash needs a reason, then dismisses the finding for good and lets the change go on', async () => {
		const { s, author, editor, viewer, change, f } = await setup();
		const asked = await input(s, editor);
		expect(await notAClash(db(), editor, s.id, { ...asked, reason: '  ' }, at(1))).toMatchObject({
			ok: false
		});
		expect((await row(f.id)).status).toBe('open');
		expect(await notAClash(db(), viewer, s.id, { ...asked, reason: 'Nope.' }, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		await advanceDocument(db(), s.id, at(50));
		expect(
			await notAClash(db(), editor, s.id, { ...asked, reason: 'Different things.' }, at(51))
		).toEqual({
			ok: true
		});
		expect(await row(f.id)).toMatchObject({
			status: 'dismissed',
			closeReason: 'Different things.'
		});
		expect(await sideOf(f.id, editor)).toMatchObject({
			answer: 'not_a_clash',
			reason: 'Different things.'
		});
		expect(await log(s, change.id)).toContainEqual(
			expect.objectContaining({
				type: 'clash.not_a_clash',
				reason: 'Different things.',
				before: 'Kairan clash checker'
			})
		);
		expect((await changes(s)).find((c) => c.accountId === author)!.status).toBe('agreed');
	});

	it('lets the team owner say it is not a clash, and the owner break a tie, with or without a reason', async () => {
		const first = await setup();
		const asked = await input(first.s, first.s.owner);
		expect(
			await notAClash(
				db(),
				first.s.owner,
				first.s.id,
				{ ...asked, reason: 'Owner says no.' },
				at(1)
			)
		).toEqual({ ok: true });
		expect((await row(first.f.id)).status).toBe('dismissed');
		expect(await sideOf(first.f.id, first.author)).toMatchObject({ answer: null });

		const second = await setup();
		const tie = await input(second.s, second.s.owner);
		expect(
			await breakFoundTie(db(), second.s.owner, second.s.id, { ...tie, take: 'maybe' }, at(1))
		).toMatchObject({ ok: false });
		expect(
			await breakFoundTie(db(), second.author, second.s.id, { ...tie, take: 'change' }, at(1))
		).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		// The line wins: the change loses its step, and ends with nothing left, going back to its author.
		expect(
			await breakFoundTie(db(), second.s.owner, second.s.id, { ...tie, take: 'other' }, at(1))
		).toEqual({
			ok: true
		});
		expect(await row(second.f.id)).toMatchObject({ status: 'settled' });
		expect((await changes(second.s)).find((c) => c.id === second.change.id)).toMatchObject({
			status: 'back',
			backWhy: 'settled'
		});

		const third = await setup();
		const again = await input(third.s, third.s.owner);
		await breakFoundTie(
			db(),
			third.s.owner,
			third.s.id,
			{ ...again, take: 'change', reason: 'The count is right.' },
			at(1)
		);
		expect((await sectionsOf(db(), third.s.id)).find((x) => x.id === third.line.id)!.text).toBe(
			third.line.text
		);
		expect(await log(third.s, third.change.id)).toContainEqual(
			expect.objectContaining({ type: 'clash.settled', reason: 'The count is right.' })
		);
	});

	/** A team of three editors whose document was made by the third; its owner then leaves. */
	const ownerless = async () => {
		const s = await quick(['Editor', 'Editor', 'Editor']);
		const creator = s.people[2]!;
		const made = await createDocument(
			db(),
			creator,
			{ title: 'Creator rules', text: TEXT, departmentIds: [] },
			at(-100)
		);
		if (!made.ok) throw new Error(made.problem);
		const mine: Shop = { ...s, id: made.id };
		const goes = async () =>
			db()
				.update(membership)
				.set({ removedAt: at(0) })
				.where(and(eq(membership.accountId, s.owner), eq(membership.organizationId, s.orgId)));
		return { s: mine, creator, goes };
	};

	describe('a team with no owner', () => {
		it('lets the creator break a tie of a found clash only then, and only with a reason everyone sees', async () => {
			const { s, creator, goes } = await ownerless();
			const author = s.people[0]!;
			const editor = s.people[1]!;
			await submit(s, author, TWICE, 'The count was wrong.', T0);
			const change = await waitingOf(s, author);
			const line = (await sectionsOf(db(), s.id)).find((x) => x.text.includes('Lock the door'))!;
			await editedBy(s, line.id, editor, at(-50));
			const step = await stepOf(change.id);
			const [f] = await db()
				.insert(foundClash)
				.values({
					documentId: s.id,
					organizationId: s.orgId,
					checkId: await checked(s, change.id),
					submissionId: change.id,
					revision: change.revision,
					sectionId: step.sectionId,
					text: step.after!,
					quote: 'Count the till twice',
					otherSectionId: line.id,
					otherText: line.text,
					otherQuote: 'Lock the door',
					why: 'They disagree.',
					status: 'open'
				})
				.returning();
			const asked = await input(s, creator);
			// The team owner is still there: the creator is not asked.
			expect(
				await breakFoundTie(
					db(),
					creator,
					s.id,
					{ ...asked, take: 'change', reason: 'Because.' },
					at(1)
				)
			).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
			// The creator may not ask for a combined version while the team has an owner.
			expect(await askForCombined(db(), creator, s.id, { clashId: f!.id }, at(1))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
			// While the team has an owner it is the owner who settles, and the creator may still say it is no clash.
			const early = (await documentPending(db(), creator, s.id, { now: at(1) }))!.clashes[0]!
				.found!;
			expect(early.settledBy).toBe('owner');
			expect(early.mayDismiss).toBe(true);
			await goes();
			expect(await askForCombined(db(), creator, s.id, { clashId: f!.id }, at(1))).toEqual({
				ok: true
			});
			const view = (await documentPending(db(), creator, s.id, { now: at(1) }))!;
			expect(view.reasonRequired).toBe(true);
			expect(view.tieBreaker).toBe('creator');
			expect(view.clashes[0]!.found!.reasonRequired).toBe(true);
			expect(view.clashes[0]!.found!.settledBy).toBe('creator');
			expect(view.clashes[0]!.found!.mayDismiss).toBe(true);
			// Whoever is shown it, the creator is who settles it now.
			const authorSees = (await documentPending(db(), author, s.id, { now: at(1) }))!;
			expect(authorSees.clashes[0]!.found!.settledBy).toBe('creator');
			expect(authorSees.settledBy).toBe('creator');
			expect(
				authorSees.clashes[0]!.versions.every((v) => v.at !== null && v.at.getFullYear() > 2000)
			).toBe(true);
			expect(
				await breakFoundTie(db(), creator, s.id, { ...asked, take: 'change' }, at(1))
			).toMatchObject({
				ok: false
			});
			expect(
				await breakFoundTie(db(), author, s.id, { ...asked, take: 'change', reason: 'x' }, at(1))
			).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
			expect(
				await breakFoundTie(
					db(),
					creator,
					s.id,
					{ ...asked, take: 'change', reason: 'The count is right.' },
					at(1)
				)
			).toEqual({ ok: true });
			expect((await row(f!.id)).status).toBe('settled');
			expect(await log(s, change.id)).toContainEqual(
				expect.objectContaining({ type: 'clash.settled', reason: 'The count is right.' })
			);
		});

		it('lets the creator break a tie of a same-step clash too, with a reason', async () => {
			const { s, creator, goes } = await ownerless();
			const [one, two] = s.people as [string, string];
			await submit(s, one, TWICE, 'It was wrong on Friday.', T0);
			await submit(s, two, AT_5, 'Closing is at 6.', at(1));
			const view = async () => (await documentPending(db(), creator, s.id, { now: at(2) }))!;
			const c = (await view()).clashes[0]!;
			const first = await waitingOf(s, one);
			const asked = { sectionId: c.id, seen: c.seen, take: first.id };
			expect(await takeVersion(db(), creator, s.id, asked, at(2))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
			await goes();
			expect((await view()).clashes[0]).toMatchObject({ forYou: false });
			expect((await view()).clashes[0]!.found).toBeNull();
			expect(await takeVersion(db(), creator, s.id, asked, at(2))).toMatchObject({ ok: false });
			expect(
				await takeVersion(db(), creator, s.id, { ...asked, reason: 'Friday was wrong.' }, at(2))
			).toEqual({
				ok: true
			});
			expect(await log(s, first.id)).toContainEqual(
				expect.objectContaining({ type: 'clash.settled', reason: 'Friday was wrong.' })
			);
			expect((await changes(s)).find((x) => x.accountId === two)!.status).toBe('back');
		});
	});

	it('asks for no combined version on an archived document', async () => {
		const { s, author, f } = await setup();
		await db()
			.update(document)
			.set({ archivedAt: at(1) })
			.where(eq(document.id, s.id));
		expect(await askForCombined(db(), author, s.id, { clashId: f.id }, at(2))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(
			await db().$count(
				checkEntry,
				and(eq(checkEntry.kind, 'combine'), eq(checkEntry.documentId, s.id))
			)
		).toBe(0);
	});

	it('queues one combine entry for a found clash, and one for a same-step clash, kicked after the commit', async () => {
		const { s, author, viewer, f } = await setup();
		const combines = (foundId: string | null) =>
			db()
				.select()
				.from(checkEntry)
				.where(
					and(
						eq(checkEntry.kind, 'combine'),
						eq(checkEntry.documentId, s.id),
						foundId === null ? undefined : eq(checkEntry.foundClashId, foundId)
					)
				);
		expect(await askForCombined(db(), viewer, s.id, { clashId: f.id }, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await askForCombined(db(), author, s.id, { clashId: f.id }, at(1))).toEqual({
			ok: true
		});
		expect(await askForCombined(db(), s.owner, s.id, { clashId: f.id }, at(1))).toEqual({
			ok: true
		});
		expect(await askForCombined(db(), author, s.id, { clashId: f.id }, at(2))).toEqual({
			ok: true
		});
		const [queued, ...more] = await combines(f.id);
		expect(more).toEqual([]);
		expect(queued).toMatchObject({
			status: 'waiting',
			foundClashId: f.id,
			sectionId: f.sectionId,
			changes: null
		});
		expect(
			(await db().select().from(event).where(eq(event.type, 'clash.combine_asked'))).length
		).toBeGreaterThan(0);

		const clashing = await quick(['Editor', 'Editor', 'Viewer']);
		const [one, two] = clashing.people as [string, string];
		await submit(clashing, one, TWICE, 'It was wrong on Friday.', T0);
		await submit(clashing, two, AT_5, 'Closing is at 6.', at(1));
		const c = (await documentPending(db(), one, clashing.id, { now: at(2) }))!.clashes[0]!;
		expect(await askForCombined(db(), one, clashing.id, { sectionId: c.id }, at(2))).toEqual({
			ok: true
		});
		expect(await askForCombined(db(), two, clashing.id, { sectionId: c.id }, at(3))).toEqual({
			ok: true
		});
		const same = await db()
			.select()
			.from(checkEntry)
			.where(and(eq(checkEntry.kind, 'combine'), eq(checkEntry.documentId, clashing.id)));
		expect(same).toHaveLength(1);
		expect(same[0]).toMatchObject({ sectionId: c.id, foundClashId: null });
		expect(
			await askForCombined(db(), clashing.people[2]!, clashing.id, { sectionId: c.id }, at(3))
		).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
	});

	it('gives a new line editor a side of their own, never the earlier answer', async () => {
		const { s, author, editor, viewer, line, f } = await setup();
		await keepFound(db(), editor, s.id, await input(s, editor), at(1));
		expect(await sideOf(f.id, editor)).toMatchObject({ answer: 'kept' });
		await editedBy(s, line.id, viewer, at(2));
		const after = (await documentPending(db(), s.owner, s.id, { now: at(3) }))!;
		expect(after.clashes[0]!.found!.sides.find((x) => x.role === 'other')).toMatchObject({
			answer: null
		});
		await keepFound(db(), author, s.id, await input(s, author, at(3)), at(3));
		const rows = await db().select().from(foundClashSide).where(eq(foundClashSide.clashId, f.id));
		expect(
			rows
				.filter((r) => r.role === 'other')
				.map((r) => [r.accountId, r.answer])
				.sort()
		).toEqual(
			[
				[editor, null],
				[viewer, null]
			].sort()
		);
		expect(rows.filter((r) => r.role === 'change')).toHaveLength(1);
	});

	/** Two official lines the checker found clashing, last edited by `one` and `two`; nothing waits. */
	const lines = async () => {
		const s = await quick(['Editor', 'Editor', 'Viewer']);
		const [one, two, other] = s.people as [string, string, string];
		const sections = await sectionsOf(db(), s.id);
		const a = sections.find((x) => x.text.includes('Count the till'))!;
		const b = sections.find((x) => x.text.includes('Lock the door'))!;
		await editedBy(s, a.id, one, at(-50));
		await editedBy(s, b.id, two, at(-49));
		const [f] = await db()
			.insert(foundClash)
			.values({
				documentId: s.id,
				organizationId: s.orgId,
				checkId: (
					await db()
						.insert(checkEntry)
						.values({
							kind: 'check',
							documentId: s.id,
							organizationId: s.orgId,
							status: 'done',
							notBefore: T0,
							enqueuedAt: T0
						})
						.returning({ id: checkEntry.id })
				)[0]!.id,
				submissionId: null,
				revision: null,
				sectionId: a.id,
				text: a.text,
				quote: 'Count the till',
				otherSubmissionId: null,
				otherSectionId: b.id,
				otherText: b.text,
				otherQuote: 'Lock the door',
				why: 'They disagree.',
				status: 'open'
			})
			.returning();
		await db()
			.insert(foundClashSide)
			.values([
				{ clashId: f!.id, accountId: one, role: 'change' },
				{ clashId: f!.id, accountId: two, role: 'other' }
			]);
		return { s, one, two, other, f: f!, a, b };
	};

	it('two official lines: both are unresolved for every reader, nothing is held, and accepting opens a draft', async () => {
		const { s, one, other, f } = await lines();
		const view = (await documentPending(db(), other, s.id, { now: at(1) }))!;
		expect(view.clashes[0]!.found).toMatchObject({ bothOfficial: true, line: true, you: null });
		expect(view.clashes[0]!.found!.unresolved).toHaveLength(2);
		expect(await acceptFound(db(), one, s.id, await input(s, one), at(1))).toEqual({
			ok: true,
			drafted: true
		});
		expect((await row(f.id)).status).toBe('settled');
		expect(await draftOf(s, one)).toBeDefined();
		expect(await openFoundClashes(db(), s.id, [], [])).toEqual([]);
	});

	it('two official lines: keep settles nothing, and both keeping leaves the tie to the owner', async () => {
		const { s, one, two, f } = await lines();
		expect(await keepFound(db(), one, s.id, await input(s, one), at(1))).toEqual({ ok: true });
		expect(await keepFound(db(), two, s.id, await input(s, two), at(1))).toEqual({ ok: true });
		expect((await row(f.id)).status).toBe('open');
		expect(await sideOf(f.id, one)).toMatchObject({ answer: 'kept' });
		const owner = (await documentPending(db(), s.owner, s.id, { now: at(2) }))!;
		expect(owner.clashes[0]).toMatchObject({ forYou: true, stuck: true });
		expect(
			await db()
				.select()
				.from(event)
				.where(and(eq(event.documentId, s.id), eq(event.type, 'clash.kept')))
		).toHaveLength(2);
	});

	it("two official lines: proposing something else opens the person's words as their own draft", async () => {
		const { s, two, f } = await lines();
		expect(
			await proposeFound(
				db(),
				two,
				s.id,
				{ ...(await input(s, two)), words: 'Lock the door and the safe' },
				at(1)
			)
		).toEqual({ ok: true });
		expect((await draftOf(s, two))!.text).toContain('3. Lock the door and the safe');
		expect((await row(f.id)).status).toBe('open');
		expect(await sideOf(f.id, two)).toMatchObject({ answer: 'combined' });
	});

	it('two official lines: not a clash needs a reason, then dismisses it', async () => {
		const { s, one, other, f } = await lines();
		const asked = await input(s, one);
		expect(await notAClash(db(), one, s.id, { ...asked, reason: '' }, at(1))).toMatchObject({
			ok: false
		});
		expect(await notAClash(db(), other, s.id, { ...asked, reason: 'No.' }, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(
			await notAClash(db(), one, s.id, { ...asked, reason: 'Different rooms.' }, at(1))
		).toEqual({
			ok: true
		});
		expect(await row(f.id)).toMatchObject({ status: 'dismissed', closeReason: 'Different rooms.' });
		const [entry] = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'clash.not_a_clash')));
		expect(entry).toMatchObject({ reason: 'Different rooms.', submissionId: null });
	});

	it('queues a pass when the answer settles the last change of a send-out', async () => {
		const { s, author, editor, f } = await setup();
		// A second change of the same send-out, which nothing holds: it becomes official at the deadline.
		await submit(s, editor, TEXT.replace('Open the shop', 'Open the shop at 9'), 'Earlier.', T0);
		const passes = () =>
			db().$count(checkEntry, and(eq(checkEntry.kind, 'pass'), eq(checkEntry.documentId, s.id)));
		await advanceDocument(db(), s.id, at(50));
		expect(await passes()).toBe(0);
		expect(await acceptFound(db(), author, s.id, await input(s, author, at(50)), at(51))).toEqual({
			ok: true
		});
		expect((await row(f.id)).status).toBe('settled');
		expect(await passes()).toBe(1);
		// Not offered a second time for the same version of the document.
		await advanceDocument(db(), s.id, at(60));
		expect(await passes()).toBe(1);
	});

	it('offers no pass when only one step is taken out and the change goes on', async () => {
		const text = TWICE.replace('Open the shop', 'Open the shop at 9');
		const { s, author, change, f } = await setup(undefined, { text });
		expect(await acceptFound(db(), author, s.id, await input(s, author), at(1))).toEqual({
			ok: true
		});
		expect((await row(f.id)).status).toBe('settled');
		expect((await changes(s)).find((c) => c.id === change.id)!.status).toBe('waiting');
		expect(
			await db().$count(
				checkEntry,
				and(eq(checkEntry.kind, 'pass'), eq(checkEntry.documentId, s.id))
			)
		).toBe(0);
	});

	it('gives up the removed step too when the clash names the step added in its place', async () => {
		const text = TWICE.replace('Open the shop', 'Open the shop at 9');
		const { s, author, change, f } = await setup(undefined, { text });
		const twice = await stepOf(change.id);
		// A rewording so large that it reads as one step taken out and another added in its place.
		const made = randomUUID();
		await db()
			.update(submissionStep)
			.set({ kind: 'removed', after: null, makes: null })
			.where(
				and(
					eq(submissionStep.submissionId, change.id),
					eq(submissionStep.sectionId, twice.sectionId)
				)
			);
		await db().insert(submissionStep).values({
			submissionId: change.id,
			place: 9,
			kind: 'added',
			sectionId: made,
			before: null,
			after: twice.after,
			replaces: twice.sectionId,
			afterId: twice.sectionId
		});
		await db().update(foundClash).set({ sectionId: made }).where(eq(foundClash.id, f.id));
		expect(await acceptFound(db(), author, s.id, await input(s, author), at(1))).toEqual({
			ok: true
		});
		const left = await db()
			.select()
			.from(submissionStep)
			.where(eq(submissionStep.submissionId, change.id));
		expect(left.some((x) => x.sectionId === twice.sectionId || x.sectionId === made)).toBe(false);
		expect(left.some((x) => (x.after ?? '').includes('at 9'))).toBe(true);
		expect((await changes(s)).find((c) => c.id === change.id)!.status).toBe('waiting');
	});

	it('refuses a new combine while one is offered, and shows the offer for a same-step clash too', async () => {
		const { s, author, f } = await setup();
		const offer = (values: Partial<typeof suggestion.$inferInsert>) =>
			db()
				.insert(suggestion)
				.values({
					kind: 'combined',
					documentId: s.id,
					text: 'Count the till twice, then lock up.',
					state: 'offered',
					at: at(1),
					...values
				});
		await offer({ foundClashId: f.id, sectionId: f.sectionId });
		const refused = await askForCombined(db(), author, s.id, { clashId: f.id }, at(2));
		expect(refused).toMatchObject({ ok: false });
		expect(
			await db().$count(
				checkEntry,
				and(eq(checkEntry.kind, 'combine'), eq(checkEntry.documentId, s.id))
			)
		).toBe(0);
		const shown = (await documentPending(db(), author, s.id, { now: at(2) }))!.clashes[0]!;
		expect(shown.proposal).toEqual({
			text: 'Count the till twice, then lock up.',
			practice: false
		});
		expect(shown.found!.proposal).toEqual(shown.proposal);

		const clashing = await quick(['Editor', 'Editor', 'Viewer']);
		const [one, two] = clashing.people as [string, string];
		await submit(clashing, one, TWICE, 'It was wrong on Friday.', T0);
		await submit(clashing, two, AT_5, 'Closing is at 6.', at(1));
		const c = (await documentPending(db(), one, clashing.id, { now: at(2) }))!.clashes[0]!;
		expect(c.proposal).toBeNull();
		// The versions as the worker saw them: the distinct words of the step, earliest change first.
		const versions = (await changes(clashing))
			.filter((x) => x.status === 'waiting')
			.sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());
		const words = [];
		for (const v of versions) words.push((await stepOf(v.id, 'Count the till')).after!);
		await db()
			.insert(suggestion)
			.values({
				kind: 'combined',
				documentId: clashing.id,
				sectionId: c.id,
				text: 'Count the till twice at 5.',
				state: 'offered',
				seen: JSON.stringify(words),
				at: at(2)
			});
		const again = (await documentPending(db(), one, clashing.id, { now: at(3) }))!.clashes[0]!;
		expect(again.proposal).toEqual({ text: 'Count the till twice at 5.', practice: false });
		expect(again.found).toBeNull();
		expect(await askForCombined(db(), one, clashing.id, { sectionId: c.id }, at(3))).toMatchObject({
			ok: false
		});
		// The versions moved on: the offer is no longer shown, and a new one may be asked for.
		await db().update(suggestion).set({ seen: '[]' }).where(eq(suggestion.documentId, clashing.id));
		expect(
			(await documentPending(db(), one, clashing.id, { now: at(4) }))!.clashes[0]!.proposal
		).toBeNull();
		expect(await askForCombined(db(), one, clashing.id, { sectionId: c.id }, at(4))).toEqual({
			ok: true
		});
	});

	it('refuses an answer to words that changed while the clash stayed open', async () => {
		const { s, author, line } = await setup();
		const asked = await input(s, author);
		await db()
			.update(section)
			.set({ text: '3. Lock the door and the windows\n' })
			.where(eq(section.id, line.id));
		const stale = await keepFound(db(), author, s.id, asked, at(1));
		expect(stale).toMatchObject({
			ok: false,
			problem: expect.stringContaining('came in since') as string
		});
		const fresh = await input(s, author, at(2));
		expect(fresh.seen).toBe('3. Lock the door and the windows\n');
		expect(await keepFound(db(), author, s.id, fresh, at(2))).toEqual({ ok: true });
	});

	it('one person on both sides is on the change side only, and the clash goes on to the tie-break', async () => {
		const { s, author, f } = await setup(undefined, { ownLine: true });
		const view = (await documentPending(db(), author, s.id, { now: at(1) }))!;
		expect(view.clashesForYou).toBe(1);
		expect(view.clashes[0]!.found!.sides.map((x) => x.who)).toContain('Nobody');
		const asked = await input(s, author);
		expect(await keepFound(db(), author, s.id, asked, at(1))).toEqual({ ok: true });
		expect(await keepFound(db(), author, s.id, asked, at(2))).toMatchObject({ ok: false });
		expect(await sideOf(f.id, author)).toMatchObject({ answer: 'kept' });
		const owner = (await documentPending(db(), s.owner, s.id, { now: at(3) }))!;
		expect(owner.clashes[0]).toMatchObject({ stuck: true, forYou: true });
		expect(owner.tieBreaker).toBe('owner');
		const tie = { ...(await input(s, s.owner, at(3))), take: 'change' };
		expect(await breakFoundTie(db(), s.owner, s.id, tie, at(3))).toEqual({ ok: true });
		expect((await row(f.id)).status).toBe('settled');
	});

	it('kicks the waiting line after the commit, once, and not again for a request already made', async () => {
		const { s, author, f } = await setup();
		const spy = vi.fn(() =>
			db().$count(checkEntry, and(eq(checkEntry.kind, 'combine'), eq(checkEntry.documentId, s.id)))
		);
		setKicker(spy);
		try {
			await askForCombined(db(), author, s.id, { clashId: f.id }, at(1));
			expect(spy).toHaveBeenCalledTimes(1);
			// Called once the entry was committed, so the worker finds it.
			expect(await spy.mock.results[0]!.value).toBe(1);
			await askForCombined(db(), author, s.id, { clashId: f.id }, at(2));
			expect(spy).toHaveBeenCalledTimes(1);
			const revised = vi.fn(() =>
				db().$count(
					checkEntry,
					and(
						eq(checkEntry.kind, 'check'),
						eq(checkEntry.revision, 2),
						eq(checkEntry.documentId, s.id)
					)
				)
			);
			setKicker(revised);
			await proposeFound(
				db(),
				author,
				s.id,
				{ ...(await input(s, author, at(3))), words: 'Count the till twice, then lock up.' },
				at(3)
			);
			expect(revised).toHaveBeenCalledTimes(1);
			expect(await revised.mock.results[0]!.value).toBe(1);
		} finally {
			setKicker(null);
		}
	});

	/** An official change of `one` on the till step, and a waiting change of `two` against it, or against the door line. */
	const againstOfficial = async (sameStep: boolean) => {
		const s = await quick(['Editor', 'Editor', 'Viewer']);
		const [one, two] = s.people as [string, string];
		const sections = await sectionsOf(db(), s.id);
		const till = sections.find((x) => x.text.includes('Count the till'))!;
		const door = sections.find((x) => x.text.includes('Lock the door'))!;
		const [official] = await db()
			.insert(submission)
			.values({
				documentId: s.id,
				organizationId: s.orgId,
				accountId: one,
				status: 'agreed',
				baseVersion: 1,
				reason: 'Done.',
				submittedAt: T0
			})
			.returning();
		await editedBy(s, till.id, one, at(-50));
		await editedBy(s, door.id, one, at(-50));
		await submit(s, two, AT_5, 'Closing is at 6.', T0);
		const waiting = await waitingOf(s, two);
		const step = await stepOf(waiting.id, 'at 5');
		const [f] = await db()
			.insert(foundClash)
			.values({
				documentId: s.id,
				organizationId: s.orgId,
				checkId: await checked(s, official!.id),
				submissionId: official!.id,
				revision: 1,
				sectionId: till.id,
				text: till.text,
				quote: 'Count the till',
				otherSubmissionId: sameStep ? waiting.id : null,
				otherSectionId: sameStep ? step.sectionId : door.id,
				otherText: sameStep ? step.after! : door.text,
				otherQuote: sameStep ? 'at 5' : 'Lock the door',
				why: 'They disagree.',
				status: 'open'
			})
			.returning();
		await db()
			.insert(foundClashSide)
			.values([
				{ clashId: f!.id, accountId: one, role: 'change' },
				{ clashId: f!.id, accountId: sameStep ? two : null, role: 'other' }
			]);
		return { s, one, two, f: f!, waiting };
	};

	it('gives the author of an official change the other version in that line when both sides name it', async () => {
		const { s, one, f } = await againstOfficial(true);
		expect(await acceptFound(db(), one, s.id, await input(s, one), at(1))).toEqual({
			ok: true,
			drafted: true
		});
		expect((await row(f.id)).status).toBe('settled');
		expect((await draftOf(s, one))!.text).toContain('2. Count the till at 5');
	});

	it('gives them the document as it stands when the two sides are different lines', async () => {
		const { s, one, f } = await againstOfficial(false);
		expect(await acceptFound(db(), one, s.id, await input(s, one), at(1))).toEqual({
			ok: true,
			drafted: true
		});
		expect((await row(f.id)).status).toBe('settled');
		expect((await draftOf(s, one))!.text).toBe(
			(await sectionsOf(db(), s.id)).map((x) => x.text).join('')
		);
	});

	it("records a reply in the answering side's own step and change, so the other line shows it too", async () => {
		const { s, two, f, waiting } = await againstOfficial(true);
		expect(await keepFound(db(), two, s.id, await input(s, two), at(1))).toEqual({ ok: true });
		const [kept] = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'clash.kept')));
		expect(kept).toMatchObject({
			submissionId: waiting.id,
			sectionId: (await row(f.id)).otherSectionId
		});
		// A line editor's reply names its own line, and the change it is against.
		const line = await setup();
		await keepFound(db(), line.editor, line.s.id, await input(line.s, line.editor), at(1));
		const [theirs] = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, line.s.id), eq(event.type, 'clash.kept')));
		expect(theirs).toMatchObject({ submissionId: line.change.id, sectionId: line.line.id });
	});

	it('breaks a tie between two official lines without changing either', async () => {
		const { s, f, a, b } = await lines();
		const tie = { ...(await input(s, s.owner)), take: 'other', reason: 'The door line is right.' };
		expect(await breakFoundTie(db(), s.owner, s.id, tie, at(1))).toEqual({ ok: true });
		expect(await row(f.id)).toMatchObject({
			status: 'settled',
			closeReason: 'The door line is right.'
		});
		const now = await sectionsOf(db(), s.id);
		expect(now.find((x) => x.id === a.id)!.text).toBe(a.text);
		expect(now.find((x) => x.id === b.id)!.text).toBe(b.text);
	});

	it('replaces an unfinished check of the change with one of the steps kept, and none when it finished', async () => {
		const text = TWICE.replace('Open the shop', 'Open the shop at 9');
		const mine = (id: string) =>
			db().select().from(checkEntry).where(eq(checkEntry.submissionId, id));
		const first = await setup(undefined, { text });
		const before = (await mine(first.change.id)).filter((e) => e.status === 'waiting');
		expect(before).toHaveLength(1);
		expect(before[0]!.changes).toHaveLength(2);
		expect(
			await acceptFound(db(), first.author, first.s.id, await input(first.s, first.author), at(1))
		).toEqual({ ok: true });
		const after = await mine(first.change.id);
		const old = after.find((e) => e.id === before[0]!.id)!;
		expect(old).toMatchObject({ status: 'done', changes: null, checker: null });
		expect(old.finishedAt).not.toBeNull();
		const fresh = after.filter((e) => e.status === 'waiting');
		expect(fresh).toHaveLength(1);
		expect(fresh[0]).toMatchObject({ kind: 'check', revision: first.change.revision });
		expect(fresh[0]!.changes).toHaveLength(1);

		// One that finished already read the steps: nothing is queued.
		const second = await setup(undefined, { text });
		await db()
			.update(checkEntry)
			.set({ status: 'done', changes: null })
			.where(eq(checkEntry.submissionId, second.change.id));
		const count = (await mine(second.change.id)).length;
		await acceptFound(
			db(),
			second.author,
			second.s.id,
			await input(second.s, second.author),
			at(1)
		);
		expect(await mine(second.change.id)).toHaveLength(count);
	});
	it('lists a stuck clash for the owner once the one it waited for has left the team', async () => {
		const { s, author, editor } = await setup();
		await keepFound(db(), author, s.id, await input(s, author), at(1));
		const listed = async () => (await waitingFor(db(), s.owner, at(3))).settle.map((d) => d.id);
		// The line's editor has not answered yet.
		expect(await listed()).not.toContain(s.id);
		await db()
			.update(membership)
			.set({ removedAt: at(2) })
			.where(and(eq(membership.accountId, editor), eq(membership.organizationId, s.orgId)));
		expect(await listed()).toContain(s.id);
	});

	it("lists a clash for a line's new editor before they have answered anything", async () => {
		const { s, line, viewer } = await setup();
		expect((await waitingFor(db(), viewer, at(1))).settle).toEqual([]);
		await editedBy(s, line.id, viewer, at(2));
		expect((await waitingFor(db(), viewer, at(3))).settle.map((d) => d.id)).toContain(s.id);
	});

	it("lists a same-step clash on the Dashboard of an ownerless team's creator, once every author kept theirs", async () => {
		const { s, creator, goes } = await ownerless();
		const [one, two] = s.people as [string, string];
		await submit(s, one, TWICE, 'It was wrong on Friday.', T0);
		await submit(s, two, AT_5, 'Closing is at 6.', at(1));
		const c = (await documentPending(db(), one, s.id, { now: at(2) }))!.clashes[0]!;
		const asked = { sectionId: c.id, seen: c.seen };
		await keepVersion(db(), one, s.id, asked, at(2));
		await keepVersion(db(), two, s.id, asked, at(2));
		const listed = async () => (await waitingFor(db(), creator, at(3))).settle.map((d) => d.id);
		expect(await listed()).not.toContain(s.id);
		await goes();
		expect(await listed()).toContain(s.id);
	});

	it('moves a person to the other side of an open clash when they changed places', async () => {
		const { s, one, two, f, a, b } = await lines();
		expect(await keepFound(db(), two, s.id, await input(s, two), at(1))).toEqual({ ok: true });
		await editedBy(s, a.id, two, at(5));
		await editedBy(s, b.id, one, at(6));
		expect(await keepFound(db(), two, s.id, await input(s, two, at(7)), at(7))).toEqual({
			ok: true
		});
		const rows = await db().select().from(foundClashSide).where(eq(foundClashSide.clashId, f.id));
		expect(rows).toHaveLength(2);
		expect(rows.find((r) => r.accountId === two)).toMatchObject({ role: 'change', answer: 'kept' });
		expect(rows.find((r) => r.accountId === one)).toMatchObject({ role: 'other' });
	});

	it('closes only the unfinished checks that wait, and leaves one a worker has taken', async () => {
		const text = TWICE.replace('Open the shop', 'Open the shop at 9');
		const { s, author, change } = await setup(undefined, { text });
		const [entry] = await db()
			.select()
			.from(checkEntry)
			.where(and(eq(checkEntry.submissionId, change.id), eq(checkEntry.status, 'waiting')));
		await db()
			.update(checkEntry)
			.set({ status: 'taken', takenUntil: at(100) })
			.where(eq(checkEntry.id, entry!.id));
		expect(await acceptFound(db(), author, s.id, await input(s, author), at(1))).toEqual({
			ok: true
		});
		const all = await db().select().from(checkEntry).where(eq(checkEntry.submissionId, change.id));
		expect(all.find((e) => e.id === entry!.id)).toMatchObject({ status: 'taken' });
		expect(all.find((e) => e.id === entry!.id)!.changes).toHaveLength(2);
		const fresh = all.filter((e) => e.status === 'waiting');
		expect(fresh).toHaveLength(1);
		expect(fresh[0]!.changes).toHaveLength(1);
	});
});
