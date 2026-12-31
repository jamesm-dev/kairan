/** TSK-23CD4C the document's owner settles clashes; TSK-828FA5 and a clash: a step taken out revises, a yes waits for the clash. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import {
	checkEntry,
	notice,
	organization,
	event,
	foundClash,
	foundClashSide,
	membership,
	submission,
	submissionStep
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { drain } from '#lib/server/checks/worker.ts';
import { DAY_3, ONBOARDING, practiceDeps, world } from '#lib/server/checks/world.fixture.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { NOT_FOUND } from '#lib/server/team/index.ts';
import { breakFoundTie } from './found.ts';
import { labelsOf, setRounds } from './index.ts';
import { ownerApprove } from './owner.ts';
import { documentPending, waitingFor } from './pending.ts';
import { keepVersion, takeVersion } from './settling.ts';
import { at, shops, T0, TEXT, type Shop } from './shop.fixture.ts';

const TWICE = TEXT.replace('Count the till', 'Count the till twice');
const AT_5 = TEXT.replace('Count the till', 'Count the till at 5');
const BOTH_DOORS = AT_5.replace('Lock the door', 'Lock both doors');
const WHY = 'Counting twice is what the till needs.';
const SAY_WHY = 'Say why you settle it this way: everyone sees it.';

describe('TSK-23CD4C the document owner settles a clash on their document', () => {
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
	const view = async (s: Shop, who: string, now = at(2)) =>
		(await documentPending(db(), who, s.id, { now }))!;
	/** What a page would send back when `who` takes the version of `whose`. */
	const take = async (s: Shop, who: string, whose: string, reason?: string, now = at(2)) => {
		const c = (await view(s, who, now)).clashes[0]!;
		const taken = (await changes(s)).find((x) => x.accountId === whose && x.status === 'waiting')!;
		return takeVersion(
			db(),
			who,
			s.id,
			{
				sectionId: c.id,
				seen: c.seen,
				take: taken.id,
				...(reason === undefined ? {} : { reason })
			},
			now
		);
	};
	const named = (s: Shop, ownerId: string) =>
		setOwner(db(), s.owner, s.id, { ownerId }, T0).then((r) => expect(r).toEqual({ ok: true }));
	const goes = (s: Shop) =>
		db()
			.update(membership)
			.set({ removedAt: at(0) })
			.where(and(eq(membership.accountId, s.owner), eq(membership.organizationId, s.orgId)));
	/** A team whose document was made by the last of its three editors. */
	const madeBy = async (roles: string[]) => {
		const s = await quick(roles);
		const creator = s.people[2]!;
		const made = await createDocument(
			db(),
			creator,
			{ title: 'Creator rules', text: TEXT, departmentIds: [] },
			at(-100)
		);
		if (!made.ok) throw new Error(made.problem);
		return { s: { ...s, id: made.id }, creator };
	};
	const clashOf = async (s: Shop, one: string, two: string) => {
		await submit(s, one, TWICE, 'It was wrong on Friday.', T0);
		await submit(s, two, AT_5, 'Closing is at 6.', at(1));
	};

	it('the owner settles a same-step clash with a reason everyone sees; the others cannot', async () => {
		const s = await quick(['Editor', 'Editor', 'Viewer', 'Viewer']);
		const [one, two, owner, bystander] = s.people as [string, string, string, string];
		await clashOf(s, one, two);
		await named(s, owner);

		// Before it: everyone is told who settles, and only the owner and the team owner break the tie.
		const mine = await view(s, owner);
		expect(mine).toMatchObject({
			tieBreaker: 'document',
			settledBy: 'document',
			reasonRequired: true
		});
		expect((await view(s, s.owner)).tieBreaker).toBe('owner');
		expect((await view(s, bystander)).tieBreaker).toBeNull();
		expect((await view(s, bystander)).settledBy).toBe('document');
		expect((await view(s, s.owner)).reasonRequired).toBe(false);
		// Both authors keep their own, so only someone who breaks ties can settle it: it waits for them.
		for (const author of [one, two]) {
			const c = (await view(s, author)).clashes[0]!;
			expect(
				await keepVersion(db(), author, s.id, { sectionId: c.id, seen: c.seen }, at(2))
			).toEqual({
				ok: true
			});
		}
		expect((await view(s, owner)).clashes[0]).toMatchObject({ stuck: true, forYou: true });
		expect((await waitingFor(db(), owner, at(2))).settle.map((d) => d.clashes)).toEqual([1]);
		expect((await waitingFor(db(), bystander, at(2))).settle).toEqual([]);

		expect(await take(s, bystander, one, WHY)).toEqual({ ok: false, problem: NOT_FOUND });
		expect(await take(s, owner, one)).toEqual({ ok: false, problem: SAY_WHY });
		expect(await take(s, owner, one, '   ')).toEqual({ ok: false, problem: SAY_WHY });
		expect(await take(s, owner, one, 'x'.repeat(501))).toMatchObject({ ok: false });
		expect((await changes(s)).map((c) => c.status)).toEqual(['waiting', 'waiting']);

		expect(await take(s, owner, one, WHY)).toEqual({ ok: true });
		expect((await changes(s)).map((c) => [c.status, c.backWhy])).toEqual([
			['waiting', null],
			['back', 'settled']
		]);
		// Every reader sees who settled it, and why.
		for (const reader of [bystander, two, s.owner]) {
			const entry = (await documentHistory(db(), reader, s.id))!.entries.find(
				(e) => e.title === 'Settled a clash over a step'
			);
			expect(entry).toMatchObject({ reason: WHY });
		}
	});

	it('the team owner keeps the power, and needs no reason, with a document owner named', async () => {
		const s = await quick(['Editor', 'Editor', 'Viewer']);
		const [one, two, owner] = s.people as [string, string, string];
		await clashOf(s, one, two);
		await named(s, owner);
		expect(await take(s, s.owner, two)).toEqual({ ok: true });
		expect((await changes(s)).map((c) => [c.status, c.backWhy])).toEqual([
			['back', 'settled'],
			['waiting', null]
		]);
	});

	it('a named owner who can no longer read it is replaced by the team owner, and settles nothing', async () => {
		const s = await quick(['Editor', 'Editor', 'Viewer']);
		const [one, two, owner] = s.people as [string, string, string];
		await clashOf(s, one, two);
		await named(s, owner);
		await db()
			.update(membership)
			.set({ removedAt: at(1) })
			.where(and(eq(membership.accountId, owner), eq(membership.organizationId, s.orgId)));
		const c = (await view(s, s.owner)).clashes[0]!;
		const taken = (await changes(s)).find((x) => x.accountId === one)!;
		const input = { sectionId: c.id, seen: c.seen, take: taken.id, reason: WHY };
		expect(await takeVersion(db(), owner, s.id, input, at(2))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await take(s, s.owner, one, WHY)).toEqual({ ok: true });
	});

	it('the creator settles only with no owner of the document and none of the team, and says why', async () => {
		// The team owner is there: the creator may not, with or without a document owner.
		const present = await madeBy(['Editor', 'Editor', 'Editor', 'Viewer']);
		await clashOf(present.s, present.s.people[0]!, present.s.people[1]!);
		expect(await take(present.s, present.creator, present.s.people[0]!, WHY)).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect((await view(present.s, present.creator)).tieBreaker).toBeNull();

		// The team owner is gone and nobody owns the document: the creator, with a reason.
		const gone = await madeBy(['Editor', 'Editor', 'Editor', 'Viewer']);
		await clashOf(gone.s, gone.s.people[0]!, gone.s.people[1]!);
		await goes(gone.s);
		expect(await view(gone.s, gone.creator)).toMatchObject({
			tieBreaker: 'creator',
			settledBy: 'creator',
			reasonRequired: true
		});
		expect(await take(gone.s, gone.creator, gone.s.people[0]!)).toEqual({
			ok: false,
			problem: SAY_WHY
		});
		expect(await take(gone.s, gone.creator, gone.s.people[0]!, WHY)).toEqual({ ok: true });

		// The team owner is gone and the document names an owner: the owner settles, the creator no longer can.
		const named2 = await madeBy(['Editor', 'Editor', 'Editor', 'Viewer']);
		const owner = named2.s.people[3]!;
		await clashOf(named2.s, named2.s.people[0]!, named2.s.people[1]!);
		expect(await setOwner(db(), named2.creator, named2.s.id, { ownerId: owner }, T0)).toEqual({
			ok: true
		});
		await goes(named2.s);
		expect((await view(named2.s, named2.creator)).tieBreaker).toBeNull();
		expect((await view(named2.s, named2.creator)).settledBy).toBe('document');
		expect(await take(named2.s, named2.creator, named2.s.people[0]!, WHY)).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await take(named2.s, owner, named2.s.people[0]!, WHY)).toEqual({ ok: true });
	});

	it('the creator settles once the named owner is gone too, as the creator, with a reason', async () => {
		const g = await madeBy(['Editor', 'Editor', 'Editor', 'Viewer']);
		const owner = g.s.people[3]!;
		await clashOf(g.s, g.s.people[0]!, g.s.people[1]!);
		expect(await setOwner(db(), g.creator, g.s.id, { ownerId: owner }, T0)).toEqual({ ok: true });
		await goes(g.s);
		await db()
			.update(membership)
			.set({ removedAt: at(1) })
			.where(and(eq(membership.accountId, owner), eq(membership.organizationId, g.s.orgId)));
		expect(await view(g.s, g.creator)).toMatchObject({
			tieBreaker: 'creator',
			settledBy: 'creator',
			reasonRequired: true
		});
		expect(await take(g.s, g.creator, g.s.people[0]!)).toEqual({ ok: false, problem: SAY_WHY });
		expect(await take(g.s, g.creator, g.s.people[0]!, WHY)).toEqual({ ok: true });
	});

	/** A clash the checker found between a waiting change and the official line "3. Lock the door". */
	const found = async (roles = ['Editor', 'Editor', 'Viewer', 'Viewer']) => {
		const s = await quick(roles);
		const [author, editor] = s.people as [string, string];
		await submit(s, author, TWICE, 'The count was wrong.', T0);
		const change = (await changes(s)).find((c) => c.accountId === author)!;
		const line = (await sectionsOf(db(), s.id)).find((x) => x.text.includes('Lock the door'))!;
		const [step] = await db()
			.select()
			.from(submissionStep)
			.where(eq(submissionStep.submissionId, change.id));
		const [check] = await db()
			.insert(checkEntry)
			.values({
				kind: 'check',
				documentId: s.id,
				organizationId: s.orgId,
				submissionId: change.id,
				status: 'done',
				notBefore: T0,
				enqueuedAt: T0
			})
			.returning({ id: checkEntry.id });
		const [f] = await db()
			.insert(foundClash)
			.values({
				documentId: s.id,
				organizationId: s.orgId,
				checkId: check!.id,
				submissionId: change.id,
				revision: change.revision,
				sectionId: step!.sectionId,
				text: step!.after!,
				quote: 'Count the till twice',
				otherSectionId: line.id,
				otherText: line.text,
				otherQuote: 'Lock the door',
				why: 'They disagree.',
				status: 'open'
			})
			.returning();
		// The official line was last edited by the other person, as the checker's worker reads it.
		const label = (await labelsOf(db(), s.orgId, [editor])).get(editor)!;
		await db()
			.insert(event)
			.values({
				documentId: s.id,
				organizationId: s.orgId,
				sectionId: line.id,
				type: 'section.edited',
				actorLabel: label,
				viaAgent: false,
				at: at(-50)
			});
		await db()
			.insert(foundClashSide)
			.values([
				{ clashId: f!.id, accountId: author, role: 'change' },
				{ clashId: f!.id, accountId: editor, role: 'other' }
			]);
		return { s, f: f!, change };
	};
	const tie = async (s: Shop, who: string, reason?: string) => {
		const c = (await view(s, who, at(1))).clashes.find((x) => x.found)!;
		return breakFoundTie(
			db(),
			who,
			s.id,
			{ clashId: c.id, seen: c.seen, take: 'change', ...(reason === undefined ? {} : { reason }) },
			at(1)
		);
	};

	it('the owner breaks the tie of a clash the checker found, with a reason everyone sees', async () => {
		const { s, f } = await found();
		const [, , owner, bystander] = s.people as [string, string, string, string];
		await named(s, owner);
		const seen = await view(s, bystander, at(1));
		expect(seen.clashes[0]!.found).toMatchObject({ settledBy: 'document', reasonRequired: false });
		expect(seen.clashes[0]!.found!.mayDismiss).toBe(false);
		const theirs = await view(s, owner, at(1));
		expect(theirs.clashes[0]!.found).toMatchObject({
			settledBy: 'document',
			reasonRequired: true,
			mayDismiss: true
		});

		expect(await tie(s, bystander, WHY)).toEqual({ ok: false, problem: NOT_FOUND });
		expect(await tie(s, owner)).toEqual({ ok: false, problem: SAY_WHY });
		expect(await tie(s, owner, WHY)).toEqual({ ok: true });
		expect((await db().select().from(foundClash).where(eq(foundClash.id, f.id)))[0]).toMatchObject({
			status: 'settled'
		});
		const entry = (await documentHistory(db(), bystander, s.id))!.entries.find(
			(e) => e.title === 'Settled a clash over a step'
		);
		expect(entry).toMatchObject({ reason: WHY });
	});

	it('the team owner breaks a found clash tie without a reason, with a document owner named', async () => {
		const { s } = await found();
		const [, , owner] = s.people as [string, string, string];
		await named(s, owner);
		expect(await tie(s, s.owner)).toEqual({ ok: true });
	});

	describe('a change that waits for the owner meets a clash', () => {
		/** Sign-off on with the third person as owner; the first two each change step 2, the second also step 3. */
		const signedClash = async () => {
			const s = await shop(['Editor', 'Editor', 'Viewer'], { gated: false });
			const [one, two, owner] = s.people as [string, string, string];
			await named(s, owner);
			expect(await setSignOff(db(), s.owner, s.id, { on: true }, T0)).toEqual({ ok: true });
			await submit(s, one, TWICE, 'It was wrong on Friday.', T0);
			await submit(s, two, BOTH_DOORS, 'Closing is at 6, and both doors.', at(1));
			const [first, second] = await changes(s);
			expect([first!.ownerDueAt, second!.ownerDueAt]).toEqual([T0, at(1)]);
			return { s, one, two, owner, first: first!, second: second! };
		};

		it('settling takes a step out and revises the change, so an owner on the old page is refused', async () => {
			const { s, owner, one, first, second } = await signedClash();
			expect(await take(s, owner, one, WHY, at(3))).toEqual({ ok: true });
			const left = (await changes(s)).find((c) => c.id === second.id)!;
			expect(left).toMatchObject({
				status: 'waiting',
				ownerDueAt: at(1),
				revision: second.revision + 1,
				// Only the number moves: the author's own reason and time stay.
				revisedAt: null,
				revisionReason: null
			});
			const steps = await db()
				.select()
				.from(submissionStep)
				.where(eq(submissionStep.submissionId, second.id));
			expect(steps).toHaveLength(1);

			// The owner looked at the page before: refused, and nothing became official.
			const stale = await ownerApprove(
				db(),
				owner,
				s.id,
				{ submissionId: second.id, revision: second.revision },
				at(4)
			);
			expect(stale).toMatchObject({
				ok: false,
				problem: expect.stringContaining('revised') as string
			});
			expect(
				(await db().select().from(submission).where(eq(submission.id, second.id)))[0]!.status
			).toBe('waiting');
			// The page as it is now shows the new revision, and approving that is what it says.
			const now = (await view(s, owner, at(4))).waiting.find((w) => w.id === second.id)!;
			expect(now).toMatchObject({ revision: left.revision, revised: null });
			expect(
				await ownerApprove(
					db(),
					owner,
					s.id,
					{ submissionId: second.id, revision: left.revision },
					at(5)
				)
			).toEqual({ ok: true });
			// The first, whose version was taken, still waits for its own yes.
			expect((await changes(s)).find((c) => c.id === first.id)!.status).toBe('waiting');
		});

		it('an open found clash on a step that is kept goes on at the new revision, and still holds the yes', async () => {
			const { s, owner, one, two, second } = await signedClash();
			const steps = await db()
				.select()
				.from(submissionStep)
				.where(eq(submissionStep.submissionId, second.id));
			const third = steps.find((x) => (x.after ?? '').includes('both doors'))!;
			const line = (await sectionsOf(db(), s.id)).find((x) => x.text.includes('Open the shop'))!;
			const [check] = await db()
				.insert(checkEntry)
				.values({
					kind: 'check',
					documentId: s.id,
					organizationId: s.orgId,
					submissionId: second.id,
					status: 'done',
					notBefore: T0,
					enqueuedAt: T0
				})
				.returning({ id: checkEntry.id });
			const [f] = await db()
				.insert(foundClash)
				.values({
					documentId: s.id,
					organizationId: s.orgId,
					checkId: check!.id,
					submissionId: second.id,
					revision: second.revision,
					sectionId: third.sectionId,
					text: third.after!,
					quote: 'Lock both doors',
					otherSectionId: line.id,
					otherText: line.text,
					otherQuote: 'Open the shop',
					why: 'They disagree.',
					status: 'open'
				})
				.returning();
			await db()
				.insert(foundClashSide)
				.values([
					{ clashId: f!.id, accountId: two, role: 'change' },
					{ clashId: f!.id, accountId: null, role: 'other' }
				]);
			// Its own checks have finished, as the one the clash came from did.
			await db()
				.update(checkEntry)
				.set({ status: 'done', changes: null, checker: 'practice', finishedAt: T0 })
				.where(eq(checkEntry.submissionId, second.id));
			expect(await take(s, owner, one, WHY, at(3))).toEqual({ ok: true });
			const left = (await changes(s)).find((c) => c.id === second.id)!;
			expect(left.revision).toBe(second.revision + 1);
			expect(
				(await db().select().from(foundClash).where(eq(foundClash.id, f!.id)))[0]!.revision
			).toBe(left.revision);
			// The check that finished follows the change to its new revision, and no second one is queued.
			const checks = await db()
				.select()
				.from(checkEntry)
				.where(eq(checkEntry.submissionId, second.id));
			expect(checks.filter((c) => c.revision === left.revision).map((c) => c.status)).toEqual([
				'done'
			]);
			// Held by that clash, the owner's yes is refused.
			expect(
				await ownerApprove(
					db(),
					owner,
					s.id,
					{ submissionId: second.id, revision: left.revision },
					at(4)
				)
			).toEqual({
				ok: false,
				problem: expect.stringContaining('Settle that clash first') as string
			});
		});

		it('a change that waits for the owner and is in an open clash is not approved: settle the clash first', async () => {
			const { s, owner, one, first, second } = await signedClash();
			const refused = await ownerApprove(
				db(),
				owner,
				s.id,
				{ submissionId: first.id, revision: first.revision },
				at(3)
			);
			expect(refused).toEqual({
				ok: false,
				problem: expect.stringContaining('Settle that clash first') as string
			});
			expect(
				await ownerApprove(
					db(),
					owner,
					s.id,
					{ submissionId: second.id, revision: second.revision },
					at(3)
				)
			).toMatchObject({ ok: false });
			expect((await changes(s)).map((c) => c.status)).toEqual(['waiting', 'waiting']);

			// Settled by the owner, the clash is over and the yes goes through.
			expect(await take(s, owner, one, WHY, at(4))).toEqual({ ok: true });
			expect(
				await ownerApprove(
					db(),
					owner,
					s.id,
					{ submissionId: first.id, revision: first.revision },
					at(5)
				)
			).toEqual({ ok: true });
			expect((await changes(s)).find((c) => c.id === first.id)!.status).toBe('agreed');
		});
	});
});

describe('TSK-23CD4C a step taken out of a change that waits for the owner, with the checker running', () => {
	it('finds no second clash for the same pair, and asks and tells nobody twice', async () => {
		const w = await world(['Editor', 'Editor', 'Viewer']);
		try {
			const db = w.db;
			const [ben, cat, owner] = w.s.people as [string, string, string];
			await db.update(organization).set({ gated: false }).where(eq(organization.id, w.s.orgId));
			expect(await setOwner(db, w.s.owner, w.s.id, { ownerId: owner }, T0)).toEqual({ ok: true });
			expect(await setSignOff(db, w.s.owner, w.s.id, { on: true }, T0)).toEqual({ ok: true });
			// Ben: the laptop on day 3 (the checker finds this contradicts the line there) and the till twice.
			await w.submit(
				w.s,
				ben,
				DAY_3.replace('Count the till', 'Count the till twice'),
				'Ben.',
				at(1)
			);
			await w.submit(
				w.s,
				cat,
				ONBOARDING.replace('Count the till', 'Count the till at 5'),
				'Cat.',
				at(2)
			);
			const [mine] = await w.changes(w.s);
			expect(await drain(db, at(3), practiceDeps())).toMatchObject({ failed: 0 });
			const openOf = () =>
				db
					.select()
					.from(foundClash)
					.where(and(eq(foundClash.submissionId, mine!.id), eq(foundClash.status, 'open')));
			const asked = () =>
				db.$count(event, and(eq(event.documentId, w.s.id), eq(event.type, 'clash.asked')));
			const notices = () =>
				db.$count(notice, and(eq(notice.documentId, w.s.id), eq(notice.kind, 'clash_with_yours')));
			expect(await openOf()).toHaveLength(1);
			const [before, told] = [await asked(), await notices()];
			expect(before).toBeGreaterThan(0);

			// The owner settles the step they clash on for Cat: Ben keeps the first step, as revision 2.
			const view = (await documentPending(db, owner, w.s.id, { now: at(4) }))!;
			const clash = view.clashes.find((c) => !c.found)!;
			const taken = (await w.changes(w.s)).find((c) => c.accountId === cat)!;
			expect(
				await takeVersion(
					db,
					owner,
					w.s.id,
					{ sectionId: clash.id, seen: clash.seen, take: taken.id, reason: WHY },
					at(4)
				)
			).toEqual({ ok: true });
			const left = (await w.changes(w.s)).find((c) => c.id === mine!.id)!;
			expect(left.revision).toBe(mine!.revision + 1);
			expect(await drain(db, at(5), practiceDeps())).toMatchObject({ taken: 0 });

			const open = await openOf();
			expect(open).toHaveLength(1);
			expect(open[0]).toMatchObject({ revision: left.revision });
			expect(await asked()).toBe(before);
			expect(await notices()).toBe(told);
			const shown = (await documentPending(db, ben, w.s.id, { now: at(6) }))!;
			expect(shown.clashes.filter((c) => c.found)).toHaveLength(1);
		} finally {
			await w.opened.close();
		}
	});
});
