/**
 * TSK-C0DD7B: who is told, driven through the real services (not made-up entries): a revised change,
 * the clashes between waiting changes, the clashes the checker found, a rename and a new document. For each,
 * what the change's author, the other side, a third reader, the owner and a stranger were told.
 */
import { and, eq, gt } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import {
	checkEntry,
	event,
	foundClash,
	foundClashSide,
	notice,
	submissionStep
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import {
	acceptFound,
	breakFoundTie,
	keepFound,
	notAClash,
	proposeFound
} from '#lib/server/rounds/found.ts';
import { labelsOf, openAsDraft, setRounds } from '#lib/server/rounds/index.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { combineVersions, keepVersion, takeVersion } from '#lib/server/rounds/settling.ts';
import { at, shops, T0, TEXT, type Shop } from '#lib/server/rounds/shop.fixture.ts';

const TWICE = TEXT.replace('Count the till', 'Count the till twice');
const AT_5 = TEXT.replace('Count the till', 'Count the till at 5');
const LOCK_AT_5 = TEXT.replace('Lock the door', 'Lock the door at 5');

type Who = { ben: string; cat: string; vi: string; owner: string; stranger: string };

describe('who is told, through the real services (TSK-C0DD7B)', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes, say } = shops(db);

	const quick = async (roles: string[]) => {
		const s = await shop(roles);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		return s;
	};
	const last = async () =>
		(await db().select({ id: notice.id }).from(notice).orderBy(notice.id)).at(-1)?.id ?? 0;
	let stranger: string;
	const rolesOf = (s: Shop, people: string[]): Who => ({
		ben: people[0]!,
		cat: people[1]!,
		vi: people[2]!,
		owner: s.owner,
		stranger
	});
	/** What each of them was told since `from`, about this document: kind, whether it needs them, its deadline. */
	const heard = async (s: Shop, who: Who, from: number) => {
		const out: Record<string, string[]> = {};
		for (const [name, id] of Object.entries(who)) {
			const rows = await db()
				.select()
				.from(notice)
				.where(and(eq(notice.accountId, id), eq(notice.documentId, s.id), gt(notice.id, from)))
				.orderBy(notice.id);
			out[name] = rows.map(
				(n) =>
					`${n.kind}${n.needsYou ? '!' : ''}${n.deadline ? ` by ${n.deadline.getTime() - T0.getTime()}` : ''}`
			);
		}
		return out;
	};

	it('a change revised after its round went out asks everyone again, with a new time', async () => {
		const s = await quick(['Editor', 'Approver', 'Viewer']);
		const who = rolesOf(s, s.people);
		stranger = (await shop([])).owner;
		await submit(s, who.ben, TWICE, 'It was wrong on Friday.', T0);
		await say(s, who.owner, 'agree', at(1));
		const c = (await changes(s))[0]!;
		await openAsDraft(db(), who.ben, s.id, c.id, at(2));
		const from = await last();
		await submit(s, who.ben, AT_5, 'Said better.', at(3));
		const told = await heard(s, who, from);
		// The owner's answer was wiped, so they are asked again, with the deadline starting over.
		expect(told.owner).toEqual([`needs_answer! by ${(3 + 48) * 3600_000}`]);
		expect(told.cat).toEqual([`needs_answer! by ${(3 + 48) * 3600_000}`]);
		expect(told.vi).toEqual(['submitted']);
		expect(told.ben).toEqual([]);
		expect(told.stranger).toEqual([]);
	});

	describe('two waiting changes to the same step', () => {
		const clashing = async () => {
			const s = await quick(['Editor', 'Editor', 'Viewer']);
			const who = rolesOf(s, s.people);
			stranger = (await shop([])).owner;
			await submit(s, who.ben, TWICE, 'It was wrong on Friday.', T0);
			await submit(s, who.cat, AT_5, 'Closing is at 6.', at(1));
			const clash = async (viewer: string) => {
				const c = (await documentPending(db(), viewer, s.id, { now: at(2) }))!.clashes[0]!;
				return { sectionId: c.id, seen: c.seen };
			};
			return { s, who, clash };
		};

		it('warns the other author when the second one comes in', async () => {
			const s = await quick(['Editor', 'Editor', 'Viewer']);
			const who = rolesOf(s, s.people);
			stranger = (await shop([])).owner;
			await submit(s, who.ben, TWICE, 'It was wrong on Friday.', T0);
			const from = await last();
			await submit(s, who.cat, AT_5, 'Closing is at 6.', at(1));
			const told = await heard(s, who, from);
			expect(told.ben).toEqual([`clash_with_yours! by ${48 * 3600_000}`]);
			expect(told.cat).toEqual([]);
			expect(told.vi).toEqual(['submitted']);
			expect(told.stranger).toEqual([]);
		});

		it('keeping a version tells the others it was kept', async () => {
			const { s, who, clash } = await clashing();
			const from = await last();
			expect(await keepVersion(db(), who.ben, s.id, await clash(who.ben), at(2))).toEqual({
				ok: true
			});
			const told = await heard(s, who, from);
			expect(told).toEqual({
				ben: [],
				cat: ['clash'],
				vi: ['clash'],
				owner: ['clash'],
				stranger: []
			});
		});

		it("taking the other's version (one author gives up) tells the other author and the readers, not the one who gave up", async () => {
			const { s, who, clash } = await clashing();
			const [mine, theirs] = await changes(s);
			const from = await last();
			const done = await takeVersion(
				db(),
				who.ben,
				s.id,
				{ ...(await clash(who.ben)), take: theirs!.id },
				at(2)
			);
			expect(done).toEqual({ ok: true });
			void mine;
			const told = await heard(s, who, from);
			expect(told.cat).toEqual(['clash']);
			expect(told.vi).toEqual(['clash']);
			expect(told.stranger).toEqual([]);
		});

		it('writing a combined version tells the readers', async () => {
			const { s, who, clash } = await clashing();
			const c = (await documentPending(db(), who.ben, s.id, { now: at(2) }))!.clashes[0]!;
			const from = await last();
			const done = await combineVersions(
				db(),
				who.ben,
				s.id,
				{
					sectionId: c.id,
					seen: c.seen,
					change: c.yours!.change,
					words: 'Count the till twice, at 5'
				},
				at(2)
			);
			expect(done).toEqual({ ok: true });
			void clash;
			const told = await heard(s, who, from);
			// The combined words revise Ben's change, which still differs from Cat's on that step.
			expect(told.cat).toEqual([`clash_with_yours! by ${49 * 3600_000}`]);
			expect(told.stranger).toEqual([]);
		});

		it('the owner settling sends the loser back, and tells them so', async () => {
			const { s, who, clash } = await clashing();
			const [mine] = await changes(s);
			const from = await last();
			const done = await takeVersion(
				db(),
				who.owner,
				s.id,
				{ ...(await clash(who.owner)), take: mine!.id, reason: 'Twice is right.' },
				at(2)
			);
			expect(done).toEqual({ ok: true });
			const told = await heard(s, who, from);
			expect(told.cat).toContain('returned_to_you!');
			expect(told.ben!.at(-1)).not.toBe('returned_to_you!');
			expect(told.vi).toEqual(expect.not.arrayContaining(['returned_to_you!']));
			expect(told.stranger).toEqual([]);
		});
	});

	describe('a clash the checker found', () => {
		/** The change's author Ben, the line's last editor Cat, a reader Vi; the change edits step 2, the line is step 3. */
		const found = async (versus: 'line' | 'change') => {
			const s = await quick(['Editor', 'Editor', 'Viewer']);
			const who = rolesOf(s, s.people);
			stranger = (await shop([])).owner;
			await submit(s, who.ben, TWICE, 'The count was wrong.', T0);
			let otherChange: string | null = null;
			let otherSection: string;
			let otherText: string;
			if (versus === 'line') {
				const line = (await sectionsOf(db(), s.id)).find((x) => x.text.includes('Lock the door'))!;
				const label = (await labelsOf(db(), s.orgId, [who.cat])).get(who.cat)!;
				await db()
					.insert(event)
					.values({
						documentId: s.id,
						organizationId: s.orgId,
						sectionId: line.id,
						type: 'section.edited',
						actorLabel: label,
						at: at(-50)
					});
				otherSection = line.id;
				otherText = line.text;
			} else {
				await submit(s, who.cat, LOCK_AT_5, 'Locking is at 5.', at(1));
				const theirs = (await changes(s)).find((c) => c.accountId === who.cat)!;
				otherChange = theirs.id;
				const step = (
					await db().select().from(submissionStep).where(eq(submissionStep.submissionId, theirs.id))
				)[0]!;
				otherSection = step.sectionId;
				otherText = step.after!;
			}
			const mine = (await changes(s)).find((c) => c.accountId === who.ben)!;
			const step = (
				await db().select().from(submissionStep).where(eq(submissionStep.submissionId, mine.id))
			).find((x) => (x.after ?? '').includes('twice'))!;
			const [check] = await db()
				.insert(checkEntry)
				.values({
					kind: 'check',
					documentId: s.id,
					organizationId: s.orgId,
					submissionId: mine.id,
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
					submissionId: mine.id,
					revision: mine.revision,
					sectionId: step.sectionId,
					text: step.after!,
					quote: 'Count the till twice',
					otherSubmissionId: otherChange,
					otherSectionId: otherSection,
					otherText,
					otherQuote: 'Lock the door',
					why: 'They disagree.',
					status: 'open'
				})
				.returning();
			await db()
				.insert(foundClashSide)
				.values([
					{ clashId: f!.id, accountId: who.ben, role: 'change' },
					{ clashId: f!.id, accountId: who.cat, role: 'other' }
				]);
			const input = async (viewer: string) => {
				const c = (await documentPending(db(), viewer, s.id, { now: at(2) }))!.clashes.find(
					(x) => x.found
				)!;
				return { clashId: c.id, seen: c.seen };
			};
			return { s, who, input };
		};

		for (const versus of ['line', 'change'] as const) {
			it(`${versus}: keeping tells the other side and the readers, not the keeper or a stranger`, async () => {
				const { s, who, input } = await found(versus);
				const from = await last();
				expect(await keepFound(db(), who.ben, s.id, await input(who.ben), at(2))).toEqual({
					ok: true
				});
				const told = await heard(s, who, from);
				expect(told.ben).toEqual([]);
				expect(told.cat).toEqual(['clash']);
				expect(told.vi).toEqual(['clash']);
				expect(told.stranger).toEqual([]);
			});

			it(`${versus}: the other side keeping or accepting tells the change's author, who did not cause it`, async () => {
				const { s, who, input } = await found(versus);
				const from = await last();
				expect(await keepFound(db(), who.cat, s.id, await input(who.cat), at(2))).toEqual({
					ok: true
				});
				const kept = await heard(s, who, from);
				expect(kept.ben).toEqual(['clash']);
				expect(kept.cat).toEqual([]);
				expect(kept.vi).toEqual(['clash']);
				expect(kept.stranger).toEqual([]);
				const mid = await last();
				expect(await acceptFound(db(), who.cat, s.id, await input(who.cat), at(3))).toMatchObject({
					ok: true
				});
				const accepted = await heard(s, who, mid);
				expect(accepted.ben).toEqual(['clash']);
				expect(accepted.cat).toEqual([]);
				expect(accepted.stranger).toEqual([]);
			});

			it(`${versus}: the author accepting the other version takes their step out and tells them it ended`, async () => {
				const { s, who, input } = await found(versus);
				const from = await last();
				expect(await acceptFound(db(), who.ben, s.id, await input(who.ben), at(2))).toMatchObject({
					ok: true
				});
				const told = await heard(s, who, from);
				expect(told.cat).toEqual(['clash']);
				expect(told.vi).toEqual(['clash']);
				expect(told.stranger).toEqual([]);
				expect(told.ben).toEqual([]);
			});

			it(`${versus}: the other side proposing words tells the change's author, and asks the approvers again when it revises a change`, async () => {
				const { s, who, input } = await found(versus);
				const from = await last();
				const done = await proposeFound(
					db(),
					who.cat,
					s.id,
					{ ...(await input(who.cat)), words: 'Lock the door and the safe' },
					at(2)
				);
				expect(done).toMatchObject({ ok: true });
				const told = await heard(s, who, from);
				expect(told.stranger).toEqual([]);
				expect(told.cat).toEqual([]);
				if (versus === 'line') {
					expect(told.ben).toEqual(['clash']);
					expect(told.owner).toEqual(['clash']);
				} else {
					// Cat's words revise her own change, so the people asked about it are asked again.
					expect(told.ben).toEqual(['submitted']);
					expect(told.owner).toEqual([expect.stringMatching(/^needs_answer! by /)]);
				}
			});

			it(`${versus}: the owner saying it is not a clash tells the change's author, asking nothing of them`, async () => {
				const { s, who, input } = await found(versus);
				const from = await last();
				const done = await notAClash(
					db(),
					who.owner,
					s.id,
					{ ...(await input(who.owner)), reason: 'Different things.' },
					at(2)
				);
				expect(done).toEqual({ ok: true });
				const told = await heard(s, who, from);
				expect(told.ben).toEqual(['clash']);
				expect(told.vi).toEqual(['clash']);
				expect(told.stranger).toEqual([]);
			});

			it(`${versus}: the owner breaking the tie for the other side sends the change back, and says so`, async () => {
				const { s, who, input } = await found(versus);
				const from = await last();
				const done = await breakFoundTie(
					db(),
					who.owner,
					s.id,
					{ ...(await input(who.owner)), take: 'other', reason: 'The line stands.' },
					at(2)
				);
				expect(done).toEqual({ ok: true });
				const told = await heard(s, who, from);
				expect(told.ben).toEqual(['returned_to_you!']);
				expect(told.vi).toEqual(['clash']);
				expect(told.stranger).toEqual([]);
			});
		}
	});

	it('renaming and editing by the owner tell the readers and nobody else', async () => {
		const s = await shop(['Editor', 'Viewer', 'Viewer'], { gated: false });
		const who = rolesOf(s, s.people);
		stranger = (await shop([])).owner;
		const from = await last();
		const done = await ownerEdit(
			db(),
			who.owner,
			s.id,
			{ text: TEXT, baseVersion: 1, title: 'Shop rules, renamed', baseTitle: 'Shop rules' },
			at(1)
		);
		expect(done).toMatchObject({ ok: true });
		const told = await heard(s, who, from);
		expect(told).toEqual({
			ben: ['owner_edit'],
			cat: ['owner_edit'],
			vi: ['owner_edit'],
			owner: [],
			stranger: []
		});
	});

	it('a new document tells the team members who can read it, once each', async () => {
		const s = await shop(['Editor', 'Viewer'], { gated: false });
		stranger = (await shop([])).owner;
		const from = await last();
		const made = await createDocument(
			db(),
			s.owner,
			{ title: 'Closing', text: TEXT, departmentIds: [] },
			at(1)
		);
		if (!made.ok) throw new Error(made.problem);
		const reach = async (id: string) =>
			(
				await db()
					.select()
					.from(notice)
					.where(and(eq(notice.accountId, id), eq(notice.documentId, made.id), gt(notice.id, from)))
			).map((n) => n.kind);
		expect(await reach(s.people[0]!)).toEqual(['document']);
		expect(await reach(s.people[1]!)).toEqual(['document']);
		expect(await reach(s.owner)).toEqual([]);
		expect(await reach(stranger)).toEqual([]);
	});
});

describe('the same-step rule is the one Pending uses (TSK-C0DD7B)', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes } = shops(db);

	it('a step Ben only moves, which Cat rewords: no clash for Pending, so no warning', async () => {
		const s = await shop(['Editor', 'Editor']);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		const [ben, cat] = s.people as [string, string];
		await submit(s, ben, '1. Count the till\n2. Open the shop\n3. Lock the door\n', 'Order.', T0);
		const from = (await db().select({ id: notice.id }).from(notice).orderBy(notice.id)).at(-1)!.id;
		await submit(s, cat, TEXT.replace('Count the till', 'Count the cash'), 'Cash.', at(1));
		const [mine, theirs] = await changes(s);
		const stepsOf = (id: string) =>
			db().select().from(submissionStep).where(eq(submissionStep.submissionId, id));
		// Precondition: on one line, Ben's step is a move and Cat's is a rewording.
		const moved = (await stepsOf(mine!.id)).filter((x) => x.kind === 'moved');
		const reworded = await stepsOf(theirs!.id);
		expect(moved.length).toBeGreaterThan(0);
		expect(
			reworded.some((x) => x.kind === 'edited' && moved.some((m) => m.sectionId === x.sectionId))
		).toBe(true);
		expect(
			(await stepsOf(mine!.id)).some(
				(x) => x.kind !== 'moved' && reworded.some((r) => r.sectionId === x.sectionId)
			)
		).toBe(false);

		const pending = (await documentPending(db(), ben, s.id, { now: at(2) }))!;
		expect(pending.clashCount).toBe(0);
		const told = (
			await db()
				.select()
				.from(notice)
				.where(and(eq(notice.accountId, ben), eq(notice.documentId, s.id), gt(notice.id, from)))
		).map((n) => n.kind);
		expect(told).not.toContain('clash_with_yours');
	});
});
