import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { document, event, organization, submission, suggestion } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { openEditor, saveDraft, submitDraft, submitText } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { memberOf, NOT_FOUND, removeMember } from '#lib/server/team/index.ts';
import { takeSuggestion } from '#lib/server/findings/suggestions.ts';
import { advanceDocument, answerChange, openAsDraft, setRounds, stepsKept } from './index.ts';
import { versionOf as seenVersion } from './merge.ts';
import { ownerApprove, ownerReject } from './owner.ts';
import { documentPending } from './pending.ts';
import { takeVersion } from './settling.ts';
import { at, shops, T0, TEXT, type Shop } from './shop.fixture.ts';

const TWICE = TEXT.replace('Count the till', 'Count the till twice');
const AT_5 = TEXT.replace('Count the till', 'Count the till at 5');
const THREE = TEXT.replace('Count the till', 'Count the till three times');
const NOT_OWNER = 'Only the owner of this document decides what waits for the owner.';

describe('TSK-828FA5 owner sign-off: a change waits for the owner before it is official', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes, log, textOf, versionOf } = shops(db);

	/** A shop whose document has sign-off on, the person at `who` named its owner, and rounds that go out at once. */
	const signed = async (roles: string[], who: number, { gated = true } = {}) => {
		const s = await shop(roles, { gated });
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		const owner = s.people[who]!;
		expect(await setOwner(db(), s.owner, s.id, { ownerId: owner }, T0)).toEqual({ ok: true });
		expect(await setSignOff(db(), s.owner, s.id, { on: true }, T0)).toEqual({ ok: true });
		return { s, owner };
	};
	const only = async (s: Shop) => (await changes(s)).at(-1)!;
	const types = async (s: Shop, id: string) => (await log(s, id)).map((e) => e.type);
	/** The owner's answer to the newest change that waits, or to `id`. */
	const decide = async (
		s: Shop,
		who: string,
		what: 'approve' | 'reject',
		now: Date,
		input: { revision?: number; reason?: string; id?: string } = {}
	) => {
		const change = input.id
			? (await changes(s)).find((c) => c.id === input.id)!
			: (await changes(s)).findLast((c) => c.status === 'waiting')!;
		const body = {
			submissionId: change.id,
			revision: input.revision ?? change.revision,
			reason: input.reason
		};
		return what === 'approve'
			? ownerApprove(db(), who, s.id, body, now)
			: ownerReject(db(), who, s.id, body, now);
	};
	/** The author opens their change as a draft and sends it again with these words. */
	const reviseWith = async (s: Shop, who: string, id: string, text: string, now: Date) => {
		expect(await openAsDraft(db(), who, s.id, id, now)).toEqual({ ok: true });
		const saved = await saveDraft(
			db(),
			who,
			s.id,
			{ text, baseVersion: await versionOf(s.id) },
			now
		);
		if (!saved.ok) throw new Error(saved.problem);
		const { draft } = (await openEditor(db(), who, s.id))!;
		return submitDraft(
			db(),
			who,
			s.id,
			{
				reason: 'Three is safer.',
				baseVersion: draft!.baseVersion,
				savedAt: now.toISOString()
			},
			now
		);
	};

	it('path 1: with the gate off, a change by anyone but the owner waits for the owner at once', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		const [editor] = s.people as [string];
		expect(await submit(s, editor, TWICE, 'It was wrong on Friday.', T0)).toEqual({
			ok: true,
			version: 1,
			waiting: true
		});
		const change = await only(s);
		expect(change).toMatchObject({
			status: 'waiting',
			ownerDueAt: T0,
			outAt: null,
			deadline: null,
			revision: 1
		});
		expect(await textOf(s)).toBe(TEXT);
		expect(await types(s, change.id)).toEqual(['change.submitted', 'change.owner_asked']);
		expect((await log(s, change.id))[1]).toMatchObject({ who: 'Kairan', at: T0 });

		// No round ever goes out for it, however long it waits, and the text stays as it was.
		expect(await advanceDocument(db(), s.id, at(1000))).toBe(0);
		expect(await only(s)).toMatchObject({ status: 'waiting', outAt: null, ownerDueAt: T0 });
		expect(await textOf(s)).toBe(TEXT);

		// Anyone sees who it waits for and since when; only the owner may decide.
		const seen = (await documentPending(db(), editor, s.id, { now: at(5) }))!;
		expect(seen.owner).toMatchObject({ signOff: true, standingIn: false, you: false });
		expect(seen.waiting[0]!.ownerWait).toMatchObject({
			since: T0,
			standingIn: false,
			mayDecide: false,
			you: false
		});
		expect([seen.waiting[0]!.held, seen.waiting[0]!.goesOut, seen.forYou]).toEqual([null, null, 0]);
		const theirs = (await documentPending(db(), owner, s.id, { now: at(5) }))!;
		expect(theirs.waiting[0]!.ownerWait).toMatchObject({ mayDecide: true, you: true });

		// Refused: the author, the team owner (the owner is here), a stale revision. Nothing is written.
		for (const who of [editor, s.owner])
			expect(await decide(s, who, 'approve', at(6))).toEqual({ ok: false, problem: NOT_OWNER });
		expect(await decide(s, owner, 'approve', at(6), { revision: 2 })).toMatchObject({ ok: false });
		expect(await textOf(s)).toBe(TEXT);

		expect(await decide(s, owner, 'approve', at(7), { reason: 'Yes, correct.' })).toEqual({
			ok: true
		});
		expect(await textOf(s)).toBe(TWICE);
		expect(await versionOf(s.id)).toBe(2);
		expect(await only(s)).toMatchObject({ status: 'agreed', text: null });
		expect(await types(s, change.id)).toEqual([
			'change.submitted',
			'change.owner_asked',
			'change.owner_approved',
			'change.agreed',
			'section.edited'
		]);
		expect((await log(s, change.id))[2]).toMatchObject({ at: at(7), reason: 'Yes, correct.' });
		// Answered once: a second answer finds nothing waiting.
		expect(await decide(s, owner, 'approve', at(8), { id: change.id })).toMatchObject({
			ok: false
		});
	});

	it('path 2: a round that passes waits for the owner instead of becoming official', async () => {
		const { s, owner } = await signed(['Editor', 'Approver', 'Approver'], 1);
		const [editor, , other] = s.people as [string, string, string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		expect(await only(s)).toMatchObject({ outAt: T0, deadline: at(48), ownerDueAt: null });
		// Before its time is up, nothing is decided.
		await advanceDocument(db(), s.id, at(47));
		expect(await only(s)).toMatchObject({ status: 'waiting', ownerDueAt: null });
		await advanceDocument(db(), s.id, at(48));
		const change = await only(s);
		expect(change).toMatchObject({ status: 'waiting', ownerDueAt: at(48), revision: 1 });
		expect(await textOf(s)).toBe(TEXT);
		const kinds = await types(s, change.id);
		expect(kinds).toContain('change.owner_asked');
		expect(kinds).not.toContain('change.agreed');
		expect((await log(s, change.id)).find((e) => e.type === 'change.owner_asked')).toMatchObject({
			who: 'Kairan',
			at: at(48)
		});
		// Doing it twice, a week on, changes nothing more: it still waits.
		expect(await advanceDocument(db(), s.id, at(200))).toBe(0);
		expect(await textOf(s)).toBe(TEXT);
		// No one can still answer it as a round; the owner's yes is what is left.
		const seen = (await documentPending(db(), other, s.id, { now: at(200) }))!;
		expect([seen.forYou, seen.waiting[0]!.yours]).toEqual([0, undefined]);

		expect(await decide(s, other, 'approve', at(201))).toEqual({ ok: false, problem: NOT_OWNER });
		expect(await decide(s, owner, 'approve', at(201))).toEqual({ ok: true });
		expect(await textOf(s)).toBe(TWICE);
		expect(await only(s)).toMatchObject({ status: 'agreed' });
		expect((await log(s, change.id)).find((e) => e.type === 'change.agreed')!.at).toEqual(at(201));
	});

	it('path 2: objections still send a change back, and the owner’s own change needs no sign-off', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1);
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		const [first] = await changes(s);
		// The team owner and the owner both object: more than half.
		for (const who of [s.owner, owner])
			await answerChange(
				db(),
				who,
				s.id,
				{ submissionId: first!.id, revision: 1, answer: 'object', reason: 'Too early.' },
				at(1)
			);
		expect(await only(s)).toMatchObject({ id: first!.id, status: 'back', backWhy: 'objected' });

		// The owner's own change goes through the document's rules and needs no separate yes.
		await submit(s, owner, AT_5, 'Closing is at 6.', at(2));
		const mine = await only(s);
		expect(mine).toMatchObject({ ownerDueAt: null });
		await advanceDocument(db(), s.id, at(2 + 48));
		expect(await only(s)).toMatchObject({ id: mine.id, status: 'agreed' });
		expect(await textOf(s)).toBe(AT_5);
	});

	it('path 2: a change held by a clash and settled after its deadline waits for the owner too', async () => {
		const { s, owner } = await signed(['Editor', 'Editor', 'Approver'], 2);
		const [one, two] = s.people as [string, string];
		await submit(s, one, TWICE, 'It was wrong on Friday.', T0);
		await submit(s, two, AT_5, 'Closing is at 6.', at(1));
		await advanceDocument(db(), s.id, at(200));
		expect((await changes(s)).map((c) => c.status)).toEqual(['waiting', 'waiting']);
		expect((await changes(s)).every((c) => c.heldAt !== null && c.ownerDueAt === null)).toBe(true);

		// The team owner settles the clash for the second version, long after its deadline.
		const view = (await documentPending(db(), s.owner, s.id, { now: at(201) }))!;
		const clash = view.clashes[0]!;
		const taken = (await changes(s)).find((c) => c.accountId === two)!;
		expect(
			await takeVersion(
				db(),
				s.owner,
				s.id,
				{ sectionId: clash.id, seen: clash.seen, take: taken.id, reason: 'Closing is at 6.' },
				at(210)
			)
		).toEqual({ ok: true });
		const after = await changes(s);
		expect(after.map((c) => c.status)).toEqual(['back', 'waiting']);
		expect(after[1]).toMatchObject({ id: taken.id, ownerDueAt: at(210), heldAt: null });
		expect(await textOf(s)).toBe(TEXT);
		expect(await types(s, taken.id)).toContain('change.owner_asked');
		expect(await advanceDocument(db(), s.id, at(300))).toBe(0);

		expect(await decide(s, owner, 'approve', at(301))).toEqual({ ok: true });
		expect(await textOf(s)).toBe(AT_5);
	});

	it('path 3: the team owner’s direct edit waits for the document’s owner, unless they are the owner', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		expect(
			await ownerEdit(db(), s.owner, s.id, { text: TWICE, baseVersion: 1, reason: 'Fix.' }, at(1))
		).toEqual({ ok: true, version: 1, waiting: true });
		expect(await textOf(s)).toBe(TEXT);
		const change = await only(s);
		expect(change).toMatchObject({
			accountId: s.owner,
			status: 'waiting',
			ownerDueAt: at(1),
			reason: 'Fix.'
		});
		// A new title is not a step: it is made at once, beside the waiting text.
		expect(
			await ownerEdit(
				db(),
				s.owner,
				s.id,
				{ text: TEXT, baseVersion: 1, title: 'Shop rules 2' },
				at(2)
			)
		).toEqual({ ok: true, version: 1 });
		expect(await decide(s, s.owner, 'approve', at(3))).toEqual({ ok: false, problem: NOT_OWNER });
		expect(await decide(s, owner, 'approve', at(3))).toEqual({ ok: true });
		expect(await textOf(s)).toBe(TWICE);

		// Named owner: the team owner's own edit is direct again.
		await setOwner(db(), s.owner, s.id, { ownerId: s.owner }, at(4));
		expect(
			await ownerEdit(db(), s.owner, s.id, { text: AT_5, baseVersion: 2, reason: 'Again.' }, at(5))
		).toEqual({ ok: true, version: 3 });
		expect(await textOf(s)).toBe(AT_5);
	});

	it('a direct submit by the owner is official at once, and by anyone else with sign-off off too', async () => {
		const { s, owner } = await signed(['Editor', 'Editor'], 1, { gated: false });
		const [editor] = s.people as [string];
		expect(await submit(s, owner, TWICE, 'I know.', T0)).toEqual({ ok: true, version: 2 });
		expect(await changes(s)).toHaveLength(0);
		await setSignOff(db(), s.owner, s.id, { on: false }, at(1));
		expect(await submit(s, editor, `${TWICE}4. Go home\n`, 'Now fine.', at(2))).toEqual({
			ok: true,
			version: 3
		});
		expect(await changes(s)).toHaveLength(0);
	});

	it('rejecting needs a reason and sends the change back as rejected, with the author’s text kept', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		const change = await only(s);
		for (const reason of [undefined, '   ', 'x'.repeat(501)])
			expect(await decide(s, owner, 'reject', at(1), { reason })).toMatchObject({ ok: false });
		expect(await decide(s, editor, 'reject', at(1), { reason: 'No.' })).toEqual({
			ok: false,
			problem: NOT_OWNER
		});
		expect(await decide(s, owner, 'reject', at(1), { reason: 'No.', revision: 3 })).toMatchObject({
			ok: false
		});
		expect(await only(s)).toMatchObject({ status: 'waiting' });

		expect(await decide(s, owner, 'reject', at(2), { reason: 'Not before the audit.' })).toEqual({
			ok: true
		});
		expect(await only(s)).toMatchObject({
			status: 'back',
			backWhy: 'rejected',
			settledAt: at(2),
			handledAt: null
		});
		expect((await only(s)).text).toBe(TWICE);
		expect(await textOf(s)).toBe(TEXT);
		expect(await types(s, change.id)).toEqual([
			'change.submitted',
			'change.owner_asked',
			'change.owner_rejected',
			'change.back'
		]);
		const entries = await log(s, change.id);
		expect(entries[2]).toMatchObject({ reason: 'Not before the audit.' });
		expect(entries[3]).toMatchObject({ after: 'rejected' });
		const mine = (await documentPending(db(), editor, s.id, { now: at(3) }))!;
		expect(mine.back.map((b) => b.why)).toEqual(['rejected']);
		// It is not waiting any more: no second answer.
		expect(await decide(s, owner, 'approve', at(3), { id: change.id })).toMatchObject({
			ok: false
		});
	});

	it('refuses an approval of a change revised since, and a revised change waits for the owner afresh', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		const change = await only(s);
		expect(await reviseWith(s, editor, change.id, THREE, at(2))).toEqual({
			ok: true,
			version: 1,
			waiting: true
		});
		const revised = await only(s);
		expect(revised).toMatchObject({ id: change.id, revision: 2, ownerDueAt: at(2) });
		// The owner saw revision 1: refused. Revision 2: fine.
		expect(await decide(s, owner, 'approve', at(3), { revision: 1 })).toMatchObject({ ok: false });
		expect(await textOf(s)).toBe(TEXT);
		expect(await decide(s, owner, 'approve', at(3), { revision: 2 })).toEqual({ ok: true });
		expect(await textOf(s)).toBe(THREE);
	});

	it('a change revised after its round passed goes through the round again, with no stale wait', async () => {
		const { s, owner } = await signed(['Editor', 'Approver', 'Approver'], 1);
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		await advanceDocument(db(), s.id, at(48));
		const change = await only(s);
		expect(change.ownerDueAt).toEqual(at(48));

		await reviseWith(s, editor, change.id, THREE, at(50));
		const revised = await only(s);
		expect(revised).toMatchObject({ id: change.id, revision: 2, ownerDueAt: null, outAt: T0 });
		expect(revised.deadline).toEqual(at(98));
		// The owner has nothing to decide yet: it is in its round again.
		expect(await decide(s, owner, 'approve', at(51), { revision: 2, id: change.id })).toMatchObject(
			{ ok: false }
		);
		await advanceDocument(db(), s.id, at(98));
		expect(await only(s)).toMatchObject({ status: 'waiting', ownerDueAt: at(98) });
		expect(await textOf(s)).toBe(TEXT);
		expect(await decide(s, owner, 'approve', at(99), { revision: 2 })).toEqual({ ok: true });
		expect(await textOf(s)).toBe(THREE);
	});

	it('approving sends a change back as changed when its text no longer fits', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		// The owner changes the same step themselves, which needs no sign-off, and is official at once.
		expect(await submit(s, owner, AT_5, 'Closing is at 6.', at(1))).toEqual({
			ok: true,
			version: 2
		});
		const change = await only(s);
		expect(await decide(s, owner, 'approve', at(2), { reason: 'Fine by me.' })).toEqual({
			ok: true
		});
		expect(await only(s)).toMatchObject({ id: change.id, status: 'back', backWhy: 'changed' });
		expect(await textOf(s)).toBe(AT_5);
		expect(await types(s, change.id)).toEqual([
			'change.submitted',
			'change.owner_asked',
			'change.owner_approved',
			'change.back'
		]);
	});

	it('when the owner is gone the team owner decides, and their own changes do not wait for themselves', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		await removeMember(db(), s.owner, owner, at(1));
		expect(await decide(s, owner, 'approve', at(2))).toEqual({ ok: false, problem: NOT_FOUND });
		const seen = (await documentPending(db(), s.owner, s.id, { now: at(2) }))!;
		expect(seen.owner).toMatchObject({ standingIn: true, you: true, signOff: true });
		expect(seen.waiting[0]!.ownerWait).toMatchObject({
			standingIn: true,
			mayDecide: true,
			since: T0
		});
		const reader = (await documentPending(db(), editor, s.id, { now: at(2) }))!;
		expect(reader.waiting[0]!.ownerWait).toMatchObject({ standingIn: true, mayDecide: false });
		expect(await decide(s, editor, 'approve', at(2))).toEqual({ ok: false, problem: NOT_OWNER });
		expect(await decide(s, s.owner, 'approve', at(3))).toEqual({ ok: true });
		expect(await textOf(s)).toBe(TWICE);
		// Their own edit is direct now: they are the one who decides.
		expect(await ownerEdit(db(), s.owner, s.id, { text: AT_5, baseVersion: 2 }, at(4))).toEqual({
			ok: true,
			version: 3
		});
	});

	it('switching sign-off off leaves the waiting changes waiting, for the owner to decide', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		await setSignOff(db(), s.owner, s.id, { on: false }, at(1));
		expect(await advanceDocument(db(), s.id, at(500))).toBe(0);
		expect(await only(s)).toMatchObject({ status: 'waiting', ownerDueAt: T0 });
		expect(await textOf(s)).toBe(TEXT);
		// What is submitted from now on is official at once, as the gate being off says.
		expect(
			await submit(s, editor, TEXT.replace('Lock the door', 'Lock both doors'), 'Another.', at(2))
		).toEqual({
			ok: true,
			version: 2
		});
		// The owner is still named, and still decides the one that waits (its text still fits, so it is official).
		const waiting = (await changes(s)).find((c) => c.status === 'waiting')!;
		expect(
			await ownerApprove(db(), owner, s.id, { submissionId: waiting.id, revision: 1 }, at(3))
		).toEqual({ ok: true });
		expect((await changes(s)).find((c) => c.id === waiting.id)!.status).toBe('agreed');

		// The owner cannot be taken away while changes wait for them.
		const t = await signed(['Editor', 'Approver'], 1, { gated: false });
		await submit(t.s, t.s.people[0]!, TWICE, 'Once more.', T0);
		await setSignOff(db(), t.s.owner, t.s.id, { on: false }, at(1));
		expect(await setOwner(db(), t.s.owner, t.s.id, { ownerId: null }, at(2))).toMatchObject({
			ok: false
		});
		expect(await decide(t.s, t.owner, 'reject', at(3), { reason: 'No.' })).toEqual({ ok: true });
		expect(await setOwner(db(), t.s.owner, t.s.id, { ownerId: null }, at(4))).toEqual({
			ok: true
		});
	});

	it('refuses outsiders and unknown changes, and a change that waits for a round, not for the owner', async () => {
		const { s, owner } = await signed(['Editor', 'Approver', 'Approver'], 1);
		const stranger = await shop([]);
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		const change = await only(s);
		const body = { submissionId: change.id, revision: 1, reason: 'No.' };
		expect(await ownerApprove(db(), stranger.owner, s.id, body, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await ownerReject(db(), stranger.owner, s.id, body, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		// In its round, not yet waiting for the owner.
		expect(await ownerApprove(db(), owner, s.id, body, at(1))).toMatchObject({ ok: false });
		expect(await ownerReject(db(), owner, s.id, body, at(1))).toMatchObject({ ok: false });
		expect(await ownerApprove(db(), owner, s.id, { ...body, submissionId: 'nope' }, at(1))).toEqual(
			{ ok: false, problem: NOT_FOUND }
		);
		expect(
			(await db().select().from(submission).where(eq(submission.id, change.id)))[0]
		).toMatchObject({ status: 'waiting' });
	});

	it('text given with a reopen (submitText, fromDraft false) waits for the owner, and never joins a round on its own', async () => {
		const reopen = async (s: Shop, who: string, text: string, now: Date) =>
			submitText(
				db(),
				{
					member: (await memberOf(db(), who))!,
					actorId: who,
					doc: { id: s.id, title: 'Shop rules', version: await versionOf(s.id) },
					text,
					reason: 'Reopened.',
					fromDraft: false
				},
				async () => {},
				now
			);
		// Signed off, gate off: it waits for the owner at once.
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		const [editor] = s.people as [string];
		expect(await reopen(s, editor, TWICE, T0)).toEqual({ ok: true, version: 1, waiting: true });
		expect(await only(s)).toMatchObject({ ownerDueAt: T0, outAt: null });
		expect(await textOf(s)).toBe(TEXT);
		expect(await decide(s, owner, 'approve', at(1))).toEqual({ ok: true });
		expect(await textOf(s)).toBe(TWICE);

		// Not signed off, gate switched off while their own change still waits and is open as their draft:
		// the reopen is official at once, it does not revise that change.
		const t = await shop(['Editor', 'Approver']);
		const [author] = t.people as [string];
		await submit(t, author, AT_5, 'Closing is at 6.', T0);
		const waiting = await only(t);
		expect(await openAsDraft(db(), author, t.id, waiting.id, at(1))).toEqual({ ok: true });
		await db().update(organization).set({ gated: false }).where(eq(organization.id, t.orgId));
		expect(
			await reopen(t, author, TEXT.replace('Lock the door', 'Lock both doors'), at(2))
		).toEqual({ ok: true, version: 2 });
		expect((await only(t)).id).toBe(waiting.id);
		expect((await only(t)).revision).toBe(1);
	});

	/** A database that runs `hook` once, just before the first transaction: a change made in the gap between reading and locking. */
	const racing = (hook: () => Promise<unknown>): Db => {
		let ran = false;
		const target = db();
		return new Proxy(target, {
			get(_, prop) {
				const value: unknown = Reflect.get(target, prop, target);
				if (typeof value !== 'function') return value;
				const method = value as (...args: unknown[]) => unknown;
				if (prop !== 'transaction') return method.bind(target) as unknown;
				return async (...args: unknown[]) => {
					if (!ran) {
						ran = true;
						await hook();
					}
					return method.apply(target, args);
				};
			}
		});
	};
	const written = async (s: Shop) => ({
		events: (await db().select({ id: event.id }).from(event).where(eq(event.documentId, s.id)))
			.length,
		changes: (await changes(s)).length,
		text: await textOf(s),
		title: (
			await db().select({ t: document.title }).from(document).where(eq(document.id, s.id))
		)[0]!.t
	});
	const flip = (s: Shop, on: boolean) => () =>
		db().update(document).set({ signOff: on }).where(eq(document.id, s.id));
	const submitAs = async (db2: Db, s: Shop, who: string, text: string, now: Date) =>
		submitText(
			db2,
			{
				member: (await memberOf(db(), who))!,
				actorId: who,
				doc: { id: s.id, title: 'Shop rules', version: await versionOf(s.id) },
				text,
				reason: 'Racing.',
				fromDraft: false
			},
			async () => {},
			now
		);

	it('refuses, writing nothing, a change made official in the gap before the lock: sign-off switched on or off, the owner changed', async () => {
		// Switched on after the first look: a direct submit must not reach the sections.
		const a = await signed(['Editor', 'Approver'], 1, { gated: false });
		await setSignOff(db(), a.s.owner, a.s.id, { on: false }, at(1));
		const before = await written(a.s);
		const direct = await submitAs(racing(flip(a.s, true)), a.s, a.s.people[0]!, TWICE, at(2));
		expect(direct).toEqual({ ok: false, problem: 'Try again.' });
		expect(await written(a.s)).toEqual({ ...before, events: before.events + 0 });

		// Switched off after it was found to wait: nothing half-made.
		const b = await signed(['Editor', 'Approver'], 1, { gated: false });
		const base = await written(b.s);
		const waits = await submitAs(racing(flip(b.s, false)), b.s, b.s.people[0]!, TWICE, at(2));
		expect(waits).toEqual({ ok: false, problem: 'Try again.' });
		expect(await written(b.s)).toEqual(base);

		// The team owner's direct edit: the same two ways, and a rename with the text.
		const c = await signed(['Editor', 'Approver'], 1, { gated: false });
		await setSignOff(db(), c.s.owner, c.s.id, { on: false }, at(1));
		const c0 = await written(c.s);
		expect(
			await ownerEdit(
				racing(flip(c.s, true)),
				c.s.owner,
				c.s.id,
				{ text: TWICE, baseVersion: 1 },
				at(2)
			)
		).toEqual({ ok: false, problem: 'Try again.' });
		expect(await written(c.s)).toEqual(c0);
		const d = await signed(['Editor', 'Approver'], 1, { gated: false });
		const d0 = await written(d.s);
		expect(
			await ownerEdit(
				racing(flip(d.s, false)),
				d.s.owner,
				d.s.id,
				{ text: TWICE, baseVersion: 1, title: 'Shop rules 2' },
				at(2)
			)
		).toEqual({ ok: false, problem: 'Try again.' });
		// The title was not changed either: the rename and the waiting text are one record.
		expect(await written(d.s)).toEqual(d0);

		// The owner changed under setOwner, and the switch under setSignOff.
		const e = await signed(['Editor', 'Approver', 'Approver'], 1, { gated: false });
		const other = e.s.people[2]!;
		const move = () =>
			db().update(document).set({ ownerAccountId: other }).where(eq(document.id, e.s.id));
		const e0 = await written(e.s);
		expect(
			await setOwner(racing(move), e.s.owner, e.s.id, { ownerId: e.s.people[0]! }, at(3))
		).toMatchObject({
			ok: false,
			problem: 'The owner changed while you were looking. Look again.'
		});
		expect(await written(e.s)).toEqual(e0);
		expect(
			(await db().select().from(document).where(eq(document.id, e.s.id)))[0]!.ownerAccountId
		).toBe(other);
		expect(
			await setSignOff(racing(flip(e.s, false)), e.s.owner, e.s.id, { on: false }, at(4))
		).toMatchObject({
			ok: false,
			problem: 'The setting changed while you were looking. Look again.'
		});
		expect(await written(e.s)).toEqual(e0);
	});

	it('a team owner’s save that renames and changes text on a signed-off document is one record', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		expect(
			await ownerEdit(
				db(),
				s.owner,
				s.id,
				{ text: TWICE, baseVersion: 1, title: 'Shop rules 2', reason: 'Both.' },
				at(1)
			)
		).toEqual({ ok: true, version: 1, waiting: true });
		const change = await only(s);
		expect(change).toMatchObject({ accountId: s.owner, ownerDueAt: at(1) });
		const rows = await db()
			.select({ type: event.type, change: event.submissionId })
			.from(event)
			.where(eq(event.documentId, s.id))
			.orderBy(event.id);
		const ours = rows.slice(-4);
		expect(ours.map((r) => r.type)).toEqual([
			'change.submitted',
			'change.owner_asked',
			'document.owner_edited',
			'document.renamed'
		]);
		expect(ours.map((r) => r.change === change.id)).toEqual([true, true, false, false]);
		expect((await written(s)).title).toBe('Shop rules 2');
		expect(await textOf(s)).toBe(TEXT);
		expect(await decide(s, owner, 'approve', at(2))).toEqual({ ok: true });
	});

	it('a late objection is refused once the change waits for the owner, and nothing is written', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1);
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		const change = await only(s);
		// Everyone asked agrees early: the round closes, and the change waits for the owner with its deadline ahead.
		for (const who of [s.owner, owner])
			await answerChange(
				db(),
				who,
				s.id,
				{ submissionId: change.id, revision: 1, answer: 'agree' },
				at(1)
			);
		expect(await only(s)).toMatchObject({ ownerDueAt: at(1), deadline: at(48) });
		const before = await written(s);
		const refused = await answerChange(
			db(),
			s.owner,
			s.id,
			{ submissionId: change.id, revision: 1, answer: 'object', reason: 'Too late.' },
			at(2)
		);
		expect(refused).toMatchObject({ ok: false });
		expect(await written(s)).toEqual(before);
	});

	it('a change revised any other way (a taken suggestion) still waits for the owner, with no round', async () => {
		const { s, owner } = await signed(['Editor', 'Approver'], 1, { gated: false });
		const [editor] = s.people as [string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		const change = await only(s);
		const step = (await stepsKept(db(), change.id))[0]!;
		const [offer] = await db()
			.insert(suggestion)
			.values({
				kind: 'wording',
				documentId: s.id,
				submissionId: change.id,
				sectionId: step.sectionId,
				seen: seenVersion([step], step.sectionId)!,
				text: '2. Count the till twice.\n',
				state: 'offered',
				at: at(0)
			})
			.returning();
		expect(await takeSuggestion(db(), editor, s.id, offer!.id, at(1))).toEqual({ ok: true });
		const revised = await only(s);
		expect(revised).toMatchObject({ revision: 2, ownerDueAt: at(1), outAt: null, deadline: null });
		expect(await advanceDocument(db(), s.id, at(500))).toBe(0);
		expect(await only(s)).toMatchObject({ outAt: null, ownerDueAt: at(1) });
		expect(await decide(s, owner, 'approve', at(501))).toEqual({ ok: true });
	});

	it('a newly named owner is told of the changes already waiting, in the same record', async () => {
		const { s, owner } = await signed(['Editor', 'Approver', 'Approver'], 1, { gated: false });
		const [editor, , next] = s.people as [string, string, string];
		await submit(s, editor, TWICE, 'It was wrong on Friday.', T0);
		await submit(s, editor, TEXT.replace('Lock the door', 'Lock both doors'), 'Doors.', at(1));
		const waiting = await changes(s);
		expect(await setOwner(db(), s.owner, s.id, { ownerId: next, reason: 'Moved.' }, at(5))).toEqual(
			{
				ok: true
			}
		);
		const rows = await db()
			.select({
				type: event.type,
				who: event.actorLabel,
				at: event.at,
				change: event.submissionId,
				after: event.after
			})
			.from(event)
			.where(eq(event.documentId, s.id))
			.orderBy(event.id);
		const tail = rows.slice(-3);
		expect(tail.map((r) => r.type)).toEqual([
			'document.owner_set',
			'change.owner_asked',
			'change.owner_asked'
		]);
		expect(tail.slice(1).map((r) => [r.who, r.at, r.change])).toEqual(
			waiting.map((w) => ['Kairan', at(5), w.id])
		);
		expect(tail[2]!.after).toBe(tail[0]!.after);
		// The new owner decides; the old one no longer does.
		expect(await decide(s, owner, 'approve', at(6))).toEqual({ ok: false, problem: NOT_OWNER });
		expect(await decide(s, next, 'approve', at(6))).toEqual({ ok: true });
	});
});
