/** TSK-11AB03 overriding an objection (ADR-0037 rules 8, 9 and 13). */
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import {
	account,
	checkEntry,
	document,
	event,
	membership,
	notice,
	submission
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { documentHistory, groups, type Row } from '#lib/server/documents/history.ts';
import { setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { NOT_FOUND, createRole } from '#lib/server/team/index.ts';
import { advanceDocument, letGo, openAsDraft, setRounds, takeBack } from './index.ts';
import { ownerApprove, ownerReject } from './owner.ts';
import { OVERRIDE_REFUSED, overrideChange } from './override.ts';
import { reopenView, requestReopen } from './reopen.ts';
import { documentPending } from './pending.ts';
import { takeVersion } from './settling.ts';
import { at, shops, T0, TEXT, type Shop } from './shop.fixture.ts';

const TWICE = TEXT.replace('Count the till', 'Count the till twice');
const AT_5 = TEXT.replace('Count the till', 'Count the till at 5');
const WHY = 'The count was wrong on Friday, and everyone agreed on that.';

describe('TSK-11AB03 overriding an objection', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { person, shop, submit, changes, say, textOf, versionOf } = shops(db);

	/**
	 * A team: an editor, three approvers (with the team owner, four), a viewer who will own the document, a
	 * bystander who only reads, and a referee, who holds the override permission and nothing else.
	 */
	const team = async () => {
		const s = await shop(['Editor', 'Approver', 'Approver', 'Approver', 'Viewer', 'Viewer']);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		const made = await createRole(
			db(),
			s.owner,
			{ name: 'Referee', permissions: ['doc:read', 'doc:override'] },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		const referee = await s.join('Referee');
		const [author, a1, a2, a3, owner, bystander] = s.people as [
			string,
			string,
			string,
			string,
			string,
			string
		];
		return { s, author, approvers: [a1, a2, a3], owner, bystander, referee };
	};
	type Scene = Awaited<ReturnType<typeof team>>;

	/** The author's change goes out at `from`, three of four approvers object, and it goes back at the deadline. */
	const objected = async (t: Scene, text = TWICE, from = 0) => {
		const { s, author, approvers } = t;
		await submit(s, author, text, 'It was wrong on Friday.', at(from));
		for (const [i, id] of approvers.entries())
			await say(s, id, 'object', at(from + 1 + i), `Once is enough, said ${i}.`);
		await advanceDocument(db(), s.id, at(from + 50));
		const change = (await changes(s)).at(-1)!;
		expect(change).toMatchObject({ status: 'back', backWhy: 'objected', handledAt: null });
		return change;
	};
	const override = (s: Shop, who: string, id: string, reason: string, now = at(60)) =>
		overrideChange(db(), who, s.id, { submissionId: id, reason }, now);
	const entries = (s: Shop) =>
		db().select().from(event).where(eq(event.documentId, s.id)).orderBy(asc(event.id));
	const told = async (accountId: string, s: Shop, kind: string) =>
		(
			await db()
				.select()
				.from(notice)
				.where(
					and(
						eq(notice.accountId, accountId),
						eq(notice.documentId, s.id),
						eq(notice.kind, kind as 'overridden')
					)
				)
		).length;

	it('only the document owner, the team owner or a doc:override holder; anyone else is not found', async () => {
		const t = await team();
		const { s, author, approvers, owner, bystander, referee } = t;
		const change = await objected(t);
		expect(await setOwner(db(), s.owner, s.id, { ownerId: owner }, at(55))).toEqual({ ok: true });
		const before = (await entries(s)).length;

		// The author, an approver who objected, a plain reader, and someone outside the team: nothing is written.
		const outsider = await person();
		for (const who of [author, approvers[0]!, bystander, outsider])
			expect(await override(s, who, change.id, WHY)).toEqual({ ok: false, problem: NOT_FOUND });
		expect((await entries(s)).length).toBe(before);
		expect(await textOf(s)).toBe(TEXT);

		// A reason is 1 to 500 characters, once trimmed. Refused, nothing is written either.
		expect(await override(s, referee, change.id, '   ')).toEqual({
			ok: false,
			problem: OVERRIDE_REFUSED.reason
		});
		expect(await override(s, referee, change.id, 'x'.repeat(501))).toMatchObject({ ok: false });
		expect((await entries(s)).length).toBe(before);

		// The three who may: the document's owner, the team owner and a holder of the permission.
		expect(await override(s, owner, change.id, WHY)).toEqual({ ok: true });
		expect(await textOf(s)).toBe(TWICE);
	});

	it('keeps a reopened line in its place: it is offered, and made official, by the same test as a round', async () => {
		const t = await team();
		const { s, author, approvers, referee } = t;
		const before = await sectionsOf(db(), s.id);
		const line = before[1]!;
		const view = await reopenView(db(), author, s.id, line.id);
		const words = '2. Two people count the cash together';
		expect(
			await requestReopen(
				db(),
				author,
				{
					documentId: s.id,
					sectionId: line.id,
					seen: view!.seen,
					words,
					reason: 'It was wrong on Friday.'
				},
				at(0)
			)
		).toMatchObject({ ok: true });
		for (const [i, id] of approvers.entries())
			await say(s, id, 'object', at(1 + i), `Once is enough, said ${i}.`);
		await advanceDocument(db(), s.id, at(50));
		const change = (await changes(s)).at(-1)!;
		expect(change).toMatchObject({ status: 'back', backWhy: 'objected' });
		const offered = (await documentPending(db(), referee, s.id, { now: at(55) }))!.overridable;
		expect(offered.map((c) => c.id)).toContain(change.id);
		expect(await override(s, referee, change.id, WHY)).toEqual({ ok: true });
		const after = await sectionsOf(db(), s.id);
		expect(after[1]).toMatchObject({ id: line.id, text: words + '\n' });
		// Every step keeps its id: the line was edited, not taken out and added again.
		expect(after.map((x) => x.id)).toEqual(before.map((x) => x.id));
	});

	it('the team owner and a doc:override holder each make it official', async () => {
		for (const by of ['team owner', 'referee'] as const) {
			const t = await team();
			const change = await objected(t);
			const who = by === 'referee' ? t.referee : t.s.owner;
			expect(await override(t.s, who, change.id, WHY)).toEqual({ ok: true });
			expect(await textOf(t.s)).toBe(TWICE);
			expect((await changes(t.s)).at(-1)).toMatchObject({ status: 'agreed', text: null });
		}
	});

	it('is one record: the override and the official entries share the change and the moment', async () => {
		const t = await team();
		const { s, author, approvers, owner, referee } = t;
		const change = await objected(t);
		await setOwner(db(), s.owner, s.id, { ownerId: owner }, at(55));
		const before = (await entries(s)).length;
		expect(await override(s, referee, change.id, `  ${WHY}  `, at(60))).toEqual({ ok: true });

		const written = (await entries(s)).slice(before);
		expect(written.map((e) => e.type)).toEqual([
			'change.overridden',
			'change.agreed',
			'section.edited'
		]);
		expect(new Set(written.map((e) => e.at.getTime()))).toEqual(new Set([at(60).getTime()]));
		expect(new Set(written.map((e) => e.submissionId))).toEqual(new Set([change.id]));
		// The override is the referee's, trimmed; the rest are under the author's label, as a round closing writes them.
		expect(written[0]).toMatchObject({ reason: WHY });
		expect(written[0]!.actorLabel).not.toBe(written[1]!.actorLabel);
		expect(written[1]!.actorLabel).toBe(written[2]!.actorLabel);
		expect(await versionOf(s.id)).toBe(2);

		// Told: the author, everyone asked in that round, and the document owner; not the one who overrode.
		for (const id of [author, ...approvers, s.owner, owner])
			expect(await told(id, s, 'overridden')).toBe(1);
		expect(await told(referee, s, 'overridden')).toBe(0);
	});

	it('the team owner, who was asked in the round, is not told of their own override', async () => {
		const t = await team();
		const change = await objected(t);
		expect(await override(t.s, t.s.owner, change.id, WHY)).toEqual({ ok: true });
		expect(await told(t.s.owner, t.s, 'overridden')).toBe(0);
		expect(await told(t.author, t.s, 'overridden')).toBe(1);
		expect(await told(t.approvers[0]!, t.s, 'overridden')).toBe(1);
	});

	const labelOf = async (id: string) =>
		(await db().select().from(membership).where(eq(membership.accountId, id)))[0]!.label;
	const emailOf = async (id: string) =>
		(await db().select().from(account).where(eq(account.id, id)))[0]!.email;

	it('shows every reader the override and why, in History', async () => {
		const t = await team();
		const change = await objected(t);
		expect(await override(t.s, t.referee, change.id, WHY)).toEqual({ ok: true });
		for (const reader of [t.bystander, t.author, t.approvers[0]!, t.s.owner]) {
			const history = (await documentHistory(db(), reader, t.s.id))!;
			const overridden = history.entries.filter(
				(e) => e.title === 'Made a change official over objections'
			);
			// One entry, the overrider's: their reason, the step it made official, and the objections.
			expect(overridden).toHaveLength(1);
			expect(overridden[0]).toMatchObject({
				reason: WHY,
				you: false,
				steps: [{ kind: 'edited' }],
				notes: ['Its author wrote: It was wrong on Friday.']
			});
			expect(overridden[0]!.who).toBe(
				reader === t.s.owner ? await emailOf(t.referee) : await labelOf(t.referee)
			);
			expect(overridden[0]!.answers!.filter((a) => a.answer === 'object')).toHaveLength(3);
			expect(history.entries.some((e) => /^Changed \d+ steps?$/.test(e.title))).toBe(false);
		}
	});

	it('is refused on an archived document, and offers nothing there', async () => {
		const t = await team();
		const change = await objected(t);
		await db()
			.update(document)
			.set({ archivedAt: at(55) })
			.where(eq(document.id, t.s.id));
		const before = (await entries(t.s)).length;
		expect(await override(t.s, t.referee, change.id, WHY, at(56))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect((await entries(t.s)).length).toBe(before);
		expect((await documentPending(db(), t.referee, t.s.id, { now: at(56) }))!.overridable).toEqual(
			[]
		);
		expect(await versionOf(t.s.id)).toBe(1);
		expect((await changes(t.s)).at(-1)).toMatchObject({ status: 'back' });
	});

	it('offers the pass over the new version when it is the only agreed change of its send-out', async () => {
		const t = await team();
		const change = await objected(t);
		const passes = () =>
			db().$count(checkEntry, and(eq(checkEntry.documentId, t.s.id), eq(checkEntry.kind, 'pass')));
		expect(await passes()).toBe(0);
		expect(await override(t.s, t.referee, change.id, WHY)).toEqual({ ok: true });
		expect(await passes()).toBe(1);
		const [pass] = await db()
			.select()
			.from(checkEntry)
			.where(and(eq(checkEntry.documentId, t.s.id), eq(checkEntry.kind, 'pass')));
		expect(pass).toMatchObject({ status: 'waiting', revision: await versionOf(t.s.id) });
	});

	it('does not win a clash that would form with a change waiting here', async () => {
		const t = await team();
		const change = await objected(t);
		const other = await t.s.join('Editor');
		await submit(t.s, other, AT_5, 'Closing is at 6.', at(55));
		const before = (await entries(t.s)).length;
		expect(await override(t.s, t.referee, change.id, WHY, at(56))).toEqual({
			ok: false,
			problem: OVERRIDE_REFUSED.clash
		});
		expect((await entries(t.s)).length).toBe(before);
		expect(await textOf(t.s)).toBe(TEXT);
		expect((await changes(t.s)).find((c) => c.id === change.id)).toMatchObject({ status: 'back' });
		// It is not offered either, so a button never leads to this refusal.
		expect((await documentPending(db(), t.referee, t.s.id, { now: at(56) }))!.overridable).toEqual(
			[]
		);
	});

	it('only a change sent back by objection, not picked up or let go, whose text still fits', async () => {
		const t = await team();
		const { s, author, referee } = t;

		// Waiting, not back.
		await submit(s, author, TWICE, 'It was wrong on Friday.', at(0));
		const waiting = (await changes(s)).at(-1)!;
		expect(await override(s, referee, waiting.id, WHY, at(1))).toEqual({
			ok: false,
			problem: OVERRIDE_REFUSED.gone
		});
		// Taken back by its author: it was not objected to.
		expect(await takeBack(db(), author, s.id, waiting.id, at(1))).toEqual({ ok: true });
		expect(await override(s, referee, waiting.id, WHY, at(2))).toEqual({
			ok: false,
			problem: OVERRIDE_REFUSED.notObjected
		});
		expect(await textOf(s)).toBe(TEXT);

		// Picked up by its author again, and let go: both refused.
		const picked = await objected(t, TWICE, 100);
		expect(await openAsDraft(db(), author, s.id, picked.id, at(160))).toEqual({ ok: true });
		expect(await override(s, referee, picked.id, WHY, at(161))).toEqual({
			ok: false,
			problem: OVERRIDE_REFUSED.gone
		});
		const let_go = await objected(t, AT_5, 300);
		expect(await letGo(db(), author, s.id, let_go.id, at(360))).toEqual({ ok: true });
		expect(await override(s, referee, let_go.id, WHY, at(361))).toEqual({
			ok: false,
			problem: OVERRIDE_REFUSED.gone
		});
		expect(await textOf(s)).toBe(TEXT);
	});

	it('refuses a change whose text no longer fits, writes nothing, and does not offer it', async () => {
		const t = await team();
		const { s, referee } = t;
		const change = await objected(t);
		expect(
			await ownerEdit(db(), s.owner, s.id, { text: AT_5, baseVersion: 1, reason: 'Fixed.' }, at(55))
		).toMatchObject({ ok: true });
		const before = (await entries(s)).length;
		const pending = (await documentPending(db(), referee, s.id, { now: at(56) }))!;
		expect(pending.overridable).toEqual([]);
		expect(await override(s, referee, change.id, WHY, at(57))).toEqual({
			ok: false,
			problem: OVERRIDE_REFUSED.doesNotFit
		});
		expect((await entries(s)).length).toBe(before);
		expect(await textOf(s)).toBe(AT_5);
		expect((await changes(s)).at(-1)).toMatchObject({ status: 'back', backWhy: 'objected' });
	});

	it('two overrides at once: the first wins, the second finds nothing left to do', async () => {
		const t = await team();
		const change = await objected(t);
		const [one, two] = await Promise.all([
			override(t.s, t.referee, change.id, WHY),
			override(t.s, t.s.owner, change.id, 'Me too.')
		]);
		expect([one.ok, two.ok].sort()).toEqual([false, true]);
		expect(await versionOf(t.s.id)).toBe(2);
		expect((await entries(t.s)).filter((e) => e.type === 'change.overridden')).toHaveLength(1);
	});

	it('Pending lists what the reader may override, with who objected and why', async () => {
		const t = await team();
		const { s, author, approvers, owner, bystander, referee } = t;
		const change = await objected(t);
		await setOwner(db(), s.owner, s.id, { ownerId: owner }, at(55));
		for (const who of [referee, s.owner, owner]) {
			const seen = (await documentPending(db(), who, s.id, { now: at(56) }))!;
			expect(seen.overridable).toHaveLength(1);
			expect(seen.overridable[0]).toMatchObject({
				id: change.id,
				wants: 'change 1 step',
				waitsFor: null,
				answers: [
					{ answer: 'object', reason: 'Once is enough, said 0.' },
					{ answer: 'object', reason: 'Once is enough, said 1.' },
					{ answer: 'object', reason: 'Once is enough, said 2.' },
					{ answer: 'silent' }
				]
			});
		}
		for (const who of [author, approvers[0]!, bystander])
			expect((await documentPending(db(), who, s.id, { now: at(56) }))!.overridable).toEqual([]);
		// The author still sees it among their own, to pick up or let go.
		expect((await documentPending(db(), author, s.id, { now: at(56) }))!.back).toHaveLength(1);
		// Once overridden it is no longer offered.
		expect(await override(s, referee, change.id, WHY, at(57))).toEqual({ ok: true });
		expect((await documentPending(db(), referee, s.id, { now: at(58) }))!.overridable).toEqual([]);
	});

	describe('on a document with owner sign-off', () => {
		const signed = async () => {
			const t = await team();
			expect(await setOwner(db(), t.s.owner, t.s.id, { ownerId: t.owner }, T0)).toEqual({
				ok: true
			});
			expect(await setSignOff(db(), t.s.owner, t.s.id, { on: true }, T0)).toEqual({ ok: true });
			return t;
		};
		/** The owner decided: revision as the page shows it. */
		const decide = (
			t: Scene,
			what: 'approve' | 'reject',
			id: string,
			revision: number,
			now: Date
		) =>
			(what === 'approve' ? ownerApprove : ownerReject)(
				db(),
				t.owner,
				t.s.id,
				{
					submissionId: id,
					revision,
					reason: what === 'reject' ? 'Not like this.' : 'Yes, correct.'
				},
				now
			);

		it('an override by anyone but the owner waits for the owner, who then approves it', async () => {
			const t = await signed();
			const { s, owner, referee, author } = t;
			const change = await objected(t);
			const before = (await entries(s)).length;
			const seen = (await documentPending(db(), referee, s.id, { now: at(56) }))!;
			expect(seen.overridable[0]!.waitsFor).toMatchObject({ you: false, standingIn: false });

			expect(await override(s, referee, change.id, WHY, at(60))).toEqual({ ok: true });
			// Told to everyone involved with its reason, and nothing is official yet.
			expect(await textOf(s)).toBe(TEXT);
			expect((await changes(s)).at(-1)).toMatchObject({
				id: change.id,
				status: 'waiting',
				backWhy: null,
				settledAt: null,
				ownerDueAt: at(60)
			});
			expect((await entries(s)).slice(before).map((e) => [e.type, e.reason])).toEqual([
				['change.overridden', WHY],
				['change.owner_asked', null]
			]);
			expect(await told(author, s, 'overridden')).toBe(1);
			// The owner is told as the one it waits for, the strongest kind, not as news.
			expect(await told(owner, s, 'owner_decision')).toBe(1);
			// No round starts for it, and Pending says it waits for the owner.
			expect(await advanceDocument(db(), s.id, at(200))).toBe(0);
			const waiting = (await documentPending(db(), owner, s.id, { now: at(61) }))!;
			expect(waiting.waiting[0]!.ownerWait).toMatchObject({ mayDecide: true, since: at(60) });
			expect(waiting.overridable).toEqual([]);

			// The owner's yes makes it official, as for any change that waits.
			expect(await decide(t, 'approve', change.id, change.revision, at(70))).toEqual({ ok: true });
			expect(await textOf(s)).toBe(TWICE);
			expect((await changes(s)).at(-1)).toMatchObject({ status: 'agreed' });
			// Two decisions, two entries, and no separate "Changed 1 step": each is its decider's.
			const shown = (await documentHistory(db(), t.s.owner, s.id))!.entries;
			expect(shown.map((e) => e.title).slice(0, 2)).toEqual([
				'Approved a change as the owner',
				'Made a change official over objections'
			]);
			expect(shown.some((e) => /^Changed \d+ steps?$/.test(e.title))).toBe(false);
			expect(shown[0]).toMatchObject({
				who: await emailOf(owner),
				reason: 'Yes, correct.',
				steps: [{ kind: 'edited' }]
			});
			expect(shown[0]!.answers!.filter((a) => a.answer === 'object')).toHaveLength(3);
			expect(shown[1]).toMatchObject({ reason: WHY, steps: [] });
		});

		it('the owner’s no sends it back as rejected, and the override stays in History with its reason', async () => {
			const t = await signed();
			const { s, referee } = t;
			const change = await objected(t);
			expect(await override(s, referee, change.id, WHY, at(60))).toEqual({ ok: true });
			expect(await decide(t, 'reject', change.id, change.revision, at(70))).toEqual({ ok: true });
			expect(await textOf(s)).toBe(TEXT);
			expect((await changes(s)).at(-1)).toMatchObject({ status: 'back', backWhy: 'rejected' });
			const history = (await documentHistory(db(), t.bystander, s.id))!;
			expect(history.entries.map((e) => [e.title, e.reason]).slice(0, 2)).toEqual([
				['Rejected a change as the owner', 'Not like this.'],
				['Made a change official over objections', WHY]
			]);
			expect(history.entries[0]!.notes).toEqual([
				'Rejected by the owner.',
				'Its author wrote: It was wrong on Friday.'
			]);
			// A rejected change is not an objection: it cannot be overridden.
			expect(await override(s, referee, change.id, WHY, at(71))).toEqual({
				ok: false,
				problem: OVERRIDE_REFUSED.notObjected
			});
		});

		it('two decisions at the same moment stay two entries, and a stray action is not absorbed', async () => {
			const s = await shop(['Editor', 'Editor', 'Viewer'], { gated: false });
			const [one, two, owner] = s.people as [string, string, string];
			await setOwner(db(), s.owner, s.id, { ownerId: owner }, T0);
			await setSignOff(db(), s.owner, s.id, { on: true }, T0);
			await submit(s, one, TWICE, 'Twice.', at(1));
			await submit(s, two, TEXT.replace('Lock the door', 'Lock both doors'), 'Two doors.', at(2));
			for (const c of await changes(s))
				expect(
					await ownerApprove(
						db(),
						owner,
						s.id,
						{ submissionId: c.id, revision: c.revision },
						at(10)
					)
				).toEqual({ ok: true });
			// Someone else's step edit, at that very moment, belongs to no change.
			const [stray] = await db()
				.select()
				.from(event)
				.where(and(eq(event.documentId, s.id), eq(event.type, 'section.edited')));
			await db()
				.insert(event)
				.values({
					documentId: s.id,
					organizationId: s.orgId,
					sectionId: stray!.sectionId,
					type: 'section.edited',
					actorLabel: stray!.actorLabel,
					viaAgent: false,
					at: at(10),
					reason: 'Twice.'
				});
			const entries = (await documentHistory(db(), s.owner, s.id))!.entries;
			expect(entries.slice(0, 3).map((e) => [e.title, e.steps.length])).toEqual([
				['Changed 1 step', 1],
				['Approved a change as the owner', 1],
				['Approved a change as the owner', 1]
			]);
		});

		it('a clash that forms after it waits for the owner holds the owner’s yes until it is settled', async () => {
			const t = await signed();
			const { s, owner, referee } = t;
			const change = await objected(t);
			expect(await override(s, referee, change.id, WHY, at(60))).toEqual({ ok: true });
			const other = await s.join('Editor');
			await submit(s, other, AT_5, 'Closing is at 6.', at(61));
			const refused = await decide(t, 'approve', change.id, change.revision, at(62));
			expect(refused).toEqual({
				ok: false,
				problem: expect.stringContaining('Settle that clash first') as string
			});
			expect(await textOf(s)).toBe(TEXT);
			// The owner settles it for this change, then the yes goes through.
			const clash = (await documentPending(db(), owner, s.id, { now: at(63) }))!.clashes[0]!;
			expect(
				await takeVersion(
					db(),
					owner,
					s.id,
					{ sectionId: clash.id, seen: clash.seen, take: change.id, reason: WHY },
					at(63)
				)
			).toEqual({ ok: true });
			expect(await decide(t, 'approve', change.id, change.revision, at(64))).toEqual({ ok: true });
			expect(await textOf(s)).toBe(TWICE);
		});

		it('the owner overriding makes it official at once; the team owner, not the owner, waits', async () => {
			const t = await signed();
			const { s, owner } = t;
			const first = await objected(t);
			expect(await override(s, owner, first.id, WHY, at(60))).toEqual({ ok: true });
			expect(await textOf(s)).toBe(TWICE);
			expect((await changes(s)).at(-1)).toMatchObject({ status: 'agreed' });

			// The next one is overridden by the team owner: the owner is there, so it waits for them.
			const second = await objected(t, TWICE.replace('twice', 'three times'), 100);
			expect(await override(s, s.owner, second.id, WHY, at(160))).toEqual({ ok: true });
			expect((await changes(s)).at(-1)).toMatchObject({ id: second.id, status: 'waiting' });
			expect(
				(await db().select().from(submission).where(eq(submission.id, second.id)))[0]!.ownerDueAt
			).toEqual(at(160));
		});
	});
});

describe('TSK-11AB03 History keeps a decision and what it made of its change together', () => {
	const row = (id: number, type: string, who: string, over: Partial<Row> = {}): Row => ({
		id,
		sectionId: null,
		type,
		actorLabel: who,
		viaAgent: false,
		agentName: null,
		at: at(5),
		reason: who === 'Owner' ? 'Yes.' : 'Why.',
		submissionId: 'x',
		checker: null,
		numbers: false,
		quiet: false,
		...over
	});
	// Newest first, as History reads them.
	const done = [
		row(5, 'section.edited', 'Author'),
		row(4, 'change.agreed', 'Author'),
		row(3, 'change.owner_approved', 'Owner')
	];

	it('puts the decision and the outcome rows of that change and moment in one group', () => {
		expect(groups(done).map((g) => g.map((r) => r.id))).toEqual([[5, 4, 3]]);
		// The same, when the outcome rows follow the decision.
		const after = [row(5, 'change.agreed', 'Author'), row(4, 'change.owner_approved', 'Owner')];
		expect(groups(after)).toHaveLength(1);
	});

	it('joins nothing else: another change, another moment, a clash row, or an unrelated action', () => {
		const other = row(6, 'section.edited', 'Author', { submissionId: 'y' });
		const later = row(7, 'section.edited', 'Author', { at: at(6) });
		const clash = row(8, 'clash.settled', 'Owner');
		const stray = row(9, 'section.edited', 'Author', { submissionId: null });
		for (const extra of [other, later, clash, stray])
			expect(groups([extra, ...done]).map((g) => g.length)).toEqual([1, 3]);
		// A clash row between the outcome and the decision keeps the decision out.
		expect(
			groups([done[0]!, row(4, 'clash.settled', 'Owner'), done[2]!]).map((g) => g.length)
		).toEqual([1, 2]);
	});

	it('joins an outcome row that follows a decision (the decision is the newest row)', () => {
		const rows = [
			row(9, 'change.owner_approved', 'Owner'),
			row(8, 'change.agreed', 'Author'),
			row(7, 'section.edited', 'Author')
		];
		expect(groups(rows).map((g) => g.map((r) => r.id))).toEqual([[9, 8, 7]]);
		// Of another change or moment, it stays out.
		expect(
			groups([rows[0]!, row(8, 'change.agreed', 'Author', { submissionId: 'y' })]).map(
				(g) => g.length
			)
		).toEqual([1, 1]);
		expect(
			groups([rows[0]!, row(8, 'change.agreed', 'Author', { at: at(6) })]).map((g) => g.length)
		).toEqual([1, 1]);
	});

	it('a page that cuts the rows anywhere shows only whole groups, as the whole read does', () => {
		const older = [
			row(2, 'section.edited', 'Other', { submissionId: 'y', at: at(1), reason: 'Else.' }),
			row(1, 'document.created', 'Other', { submissionId: null, at: at(0), reason: null })
		];
		const orders = {
			decisionOldest: [
				row(6, 'section.edited', 'Author'),
				row(5, 'section.edited', 'Author', { id: 5 }),
				row(4, 'change.agreed', 'Author'),
				row(3, 'change.owner_approved', 'Owner')
			],
			decisionNewest: [
				row(6, 'change.owner_approved', 'Owner'),
				row(5, 'change.agreed', 'Author'),
				row(4, 'section.edited', 'Author'),
				row(3, 'section.edited', 'Author')
			]
		};
		for (const newer of Object.values(orders)) {
			const all = [...newer, ...older];
			const whole = groups(all).map((g) => g.map((r) => r.id));
			// The decision and its outcome rows are always one group.
			expect(whole[0]).toEqual(newer.map((r) => r.id));
			for (let k = 1; k <= all.length; k++) {
				const shown = groups(all.slice(0, k))
					.slice(0, -1)
					.map((g) => g.map((r) => r.id));
				expect(shown).toEqual(whole.slice(0, shown.length));
			}
		}
	});
});
