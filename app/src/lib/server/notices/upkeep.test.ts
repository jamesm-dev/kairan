/**
 * Who is told about Phase 4's entries, and when it still needs them (TSK-828FA5, TSK-11AB03, TSK-95FD4C,
 * TSK-82CBE9, TSK-D7EB30; ADR-0037, ADR-0038). The services that write these entries are other slices': the
 * entries are written here straight through `record()`, with the rows the services write beside them.
 */
import { readFileSync } from 'node:fs';
import { and, asc, eq, gte } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import {
	account,
	document,
	draft,
	event,
	freshnessAsk,
	membership,
	notice,
	section,
	submission
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { outboxMailer, listOutbox } from '#lib/server/email/outbox.ts';
import { emailSweep } from '#lib/server/email/sweep.ts';
import {
	CHANGE_OVERRIDDEN,
	CHANGE_OWNER_APPROVED,
	CHANGE_OWNER_ASKED,
	CHANGE_OWNER_REJECTED,
	DOCUMENT_FRESHNESS,
	DOCUMENT_OWNER_SET,
	DOCUMENT_SIGN_OFF,
	LINE_REOPENED,
	SECTION_CONFIRMED,
	SECTION_FRESHNESS_ASKED
} from '#lib/server/rounds/events.ts';
import { advanceDocument } from '#lib/server/rounds/index.ts';
import { at, shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { updateRole } from '#lib/server/team/index.ts';
import { noticesFor } from './read.ts';

const COUNTED = TEXT.replace('Count the till', 'Count the till twice');
const MIN = 60_000;

describe('who is told about owners, freshness and reopening', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	// A database of its own for each test: a notice left by one would be emailed or counted in the next.
	beforeEach(async () => {
		opened = await openLocal('memory://');
	});
	afterEach(() => opened.close());
	const { shop, submit, only, say } = shops(db);

	const labelOf = async (accountId: string) =>
		(await db().select().from(membership).where(eq(membership.accountId, accountId)))[0]!.label;
	/** What a person was told about a document from `since` on: kind, whether it needs them, deadline, live. */
	const told = async (accountId: string, documentId: string, since: Date) =>
		(
			await db()
				.select()
				.from(notice)
				.where(
					and(
						eq(notice.accountId, accountId),
						eq(notice.documentId, documentId),
						gte(notice.at, since)
					)
				)
				.orderBy(asc(notice.id))
		).map((n) => ({ kind: n.kind, needsYou: n.needsYou, deadline: n.deadline, live: n.live }));
	const kinds = async (accountId: string, documentId: string, since: Date) =>
		(await told(accountId, documentId, since)).map((n) => n.kind);

	type S = Awaited<ReturnType<typeof shop>>;
	const entry = (
		s: S,
		type: string,
		actorLabel: string,
		when: Date,
		more: Partial<NewEvent> = {}
	) =>
		({
			documentId: s.id,
			organizationId: s.orgId,
			type,
			actorLabel,
			at: when,
			...more
		}) satisfies NewEvent;
	const write = (...entries: NewEvent[]) => record(db(), entries, () => Promise.resolve());
	const sections = async (s: S) =>
		db().select().from(section).where(eq(section.documentId, s.id)).orderBy(asc(section.position));
	const setOwner = (s: S, ownerAccountId: string | null, signOff = true) =>
		db().update(document).set({ ownerAccountId, signOff }).where(eq(document.id, s.id));
	const leave = (accountId: string) =>
		db().update(membership).set({ removedAt: T0 }).where(eq(membership.accountId, accountId));

	describe('change.owner_asked', () => {
		it('asks the named owner, as a decision that needs them and always comes live', async () => {
			const s = await shop(['Editor', 'Editor', 'Viewer']);
			const [ben, cat, vi] = s.people as [string, string, string];
			await submit(s, cat, COUNTED, 'Twice.', T0);
			const c = await only(s);
			await setOwner(s, ben);
			await write(
				entry(s, CHANGE_OWNER_ASKED, 'Kairan', at(10), { submissionId: c.id, after: 'Ben' })
			);
			expect(await told(ben, s.id, at(10))).toEqual([
				{ kind: 'owner_decision', needsYou: true, deadline: null, live: true }
			]);
			// Not the author, not the team owner, not a reader: only the one who decides.
			for (const id of [cat, vi, s.owner]) expect(await kinds(id, s.id, at(10))).toEqual([]);
		});

		it('asks the team owner when the named owner can no longer read it, and never the owner who left', async () => {
			const s = await shop(['Editor', 'Editor']);
			const [ben, cat] = s.people as [string, string];
			await submit(s, cat, COUNTED, 'Twice.', T0);
			const c = await only(s);
			await setOwner(s, ben);
			await leave(ben);
			await write(entry(s, CHANGE_OWNER_ASKED, 'Kairan', at(10), { submissionId: c.id }));
			expect(await kinds(s.owner, s.id, at(10))).toEqual(['owner_decision']);
			expect(await kinds(ben, s.id, at(10))).toEqual([]);
		});

		it('is not told to the owner who is also the one who made the entry, and nobody when no owner is named', async () => {
			const s = await shop(['Editor', 'Editor']);
			const [ben, cat] = s.people as [string, string];
			await submit(s, cat, COUNTED, 'Twice.', T0);
			const c = await only(s);
			await write(entry(s, CHANGE_OWNER_ASKED, 'Kairan', at(10), { submissionId: c.id }));
			for (const id of [ben, cat, s.owner]) expect(await kinds(id, s.id, at(10))).toEqual([]);
			await setOwner(s, ben);
			await write(entry(s, CHANGE_OWNER_ASKED, await labelOf(ben), at(11), { submissionId: c.id }));
			expect(await kinds(ben, s.id, at(11))).toEqual([]);
		});

		it('keeps waiting while the change waits for that owner, and stops when it does not', async () => {
			const s = await shop(['Editor', 'Editor']);
			const [ben, cat] = s.people as [string, string];
			await submit(s, cat, COUNTED, 'Twice.', T0);
			const c = await only(s);
			await setOwner(s, ben);
			await write(entry(s, CHANGE_OWNER_ASKED, 'Kairan', at(10), { submissionId: c.id }));
			const waits = async () =>
				(await noticesFor(db(), ben, { limit: 20, now: at(11) })).items.find(
					(i) => i.kind === 'owner_decision'
				)!.stillWaits;
			// Agreed, waiting for the owner since the moment.
			await db()
				.update(submission)
				.set({ ownerDueAt: at(10) })
				.where(eq(submission.id, c.id));
			expect(await waits()).toBe(true);
			// Someone else is the owner now: this notice no longer waits on this person.
			await setOwner(s, cat);
			expect(await waits()).toBe(false);
			await setOwner(s, ben);
			expect(await waits()).toBe(true);
			// Decided: no longer waiting for the owner.
			await db().update(submission).set({ ownerDueAt: null }).where(eq(submission.id, c.id));
			expect(await waits()).toBe(false);
			await db()
				.update(submission)
				.set({ ownerDueAt: at(10), status: 'agreed' })
				.where(eq(submission.id, c.id));
			expect(await waits()).toBe(false);
			// The owner left: the team owner stands in, and it waits on them.
			await db()
				.update(submission)
				.set({ ownerDueAt: at(10), status: 'waiting' })
				.where(eq(submission.id, c.id));
			await leave(ben);
			expect(
				(await noticesFor(db(), s.owner, { limit: 20, now: at(11) })).items.some(
					(i) => i.kind === 'owner_decision'
				)
			).toBe(false);
		});
	});

	describe('several changes waiting for the owner', () => {
		it('keeps one notice waiting until every change that waits for the owner is decided', async () => {
			const s = await shop(['Editor', 'Editor', 'Editor']);
			const [ben, cat, dee] = s.people as [string, string, string];
			await submit(s, cat, COUNTED, 'Twice.', T0);
			const first = await only(s);
			await submit(s, dee, TEXT.replace('Lock the door', 'Lock up'), 'Door.', at(1));
			const second = await only(s);
			await setOwner(s, ben);
			for (const c of [first, second])
				await db()
					.update(submission)
					.set({ ownerDueAt: at(2) })
					.where(eq(submission.id, c.id));
			// One call writes both asks: the owner gets one notice, tied to the first change.
			await write(
				entry(s, CHANGE_OWNER_ASKED, 'Kairan', at(10), { submissionId: first.id }),
				entry(s, CHANGE_OWNER_ASKED, 'Kairan', at(10), { submissionId: second.id })
			);
			expect(await kinds(ben, s.id, at(10))).toEqual(['owner_decision']);
			const waits = async () =>
				(await noticesFor(db(), ben, { limit: 20, now: at(11) })).items.find(
					(i) => i.kind === 'owner_decision'
				)!.stillWaits;
			expect(await waits()).toBe(true);
			const decide = (id: string) =>
				db()
					.update(submission)
					.set({ ownerDueAt: null, status: 'agreed' })
					.where(eq(submission.id, id));
			await decide(first.id);
			expect(await waits()).toBe(true);
			await decide(second.id);
			expect(await waits()).toBe(false);
		});
	});

	describe('an owner rejecting a change, as the service writes it', () => {
		it("tells the author with the owner's reason, and the owner nothing of their own answer", async () => {
			const s = await shop(['Editor', 'Editor', 'Viewer']);
			const [ben, cat, vi] = s.people as [string, string, string];
			await submit(s, cat, COUNTED, 'Twice.', T0);
			const c = await only(s);
			await setOwner(s, ben);
			// The owner's entry, then the change going back under its author's label with the change's own reason.
			await write(
				entry(s, CHANGE_OWNER_REJECTED, await labelOf(ben), at(20), {
					submissionId: c.id,
					reason: 'Not this month.'
				}),
				entry(s, 'change.back', await labelOf(cat), at(20), {
					submissionId: c.id,
					after: 'rejected',
					reason: 'Twice.'
				})
			);
			expect(await kinds(cat, s.id, at(20))).toEqual(['returned_to_you']);
			const item = (await noticesFor(db(), cat, { limit: 20, now: at(21) })).items.find(
				(i) => i.kind === 'returned_to_you'
			)!;
			expect(item.why).toEqual({ words: 'Not this month.', from: await labelOf(ben) });
			// The one who decided is not told of it, and a reader hears it as news.
			expect(await kinds(ben, s.id, at(20))).toEqual([]);
			expect(await kinds(vi, s.id, at(20))).toEqual(['update']);
		});

		it('still tells someone asked in a round that closes at the same moment', async () => {
			const s = await shop(['Editor', 'Editor', 'Editor']);
			const [ben, cat, dee] = s.people as [string, string, string];
			await submit(s, cat, COUNTED, 'Twice.', T0);
			const c = await only(s);
			// A round closing: Dee stayed silent, and the change goes back by objection, all at one moment.
			await write(
				entry(s, 'change.silent', await labelOf(dee), at(20), { submissionId: c.id }),
				entry(s, 'change.back', await labelOf(cat), at(20), {
					submissionId: c.id,
					after: 'objected',
					reason: 'Twice.'
				})
			);
			expect(await kinds(dee, s.id, at(20))).toEqual(['update']);
			expect(await kinds(ben, s.id, at(20))).toEqual(['update']);
			expect(await kinds(cat, s.id, at(20))).toEqual(['returned_to_you']);
		});

		it('tells the owner nothing of their own approval, and the author that it is official', async () => {
			const s = await shop(['Editor', 'Editor', 'Viewer']);
			const [ben, cat, vi] = s.people as [string, string, string];
			await submit(s, cat, COUNTED, 'Twice.', T0);
			const c = await only(s);
			await setOwner(s, ben);
			// The owner's approval, then the change made official under its author's label.
			await write(
				entry(s, CHANGE_OWNER_APPROVED, await labelOf(ben), at(20), { submissionId: c.id }),
				entry(s, 'change.agreed', await labelOf(cat), at(20), {
					submissionId: c.id,
					reason: 'Twice.'
				})
			);
			expect(await kinds(ben, s.id, at(20))).toEqual([]);
			expect(await kinds(cat, s.id, at(20))).toEqual(['official']);
			expect(await kinds(vi, s.id, at(20))).toEqual(['official']);
		});
	});

	describe('change.overridden', () => {
		it('tells the author, everyone asked in that round, and the owner, never the one who overrode', async () => {
			const s = await shop(['Editor', 'Approver', 'Approver', 'Viewer', 'Editor']);
			const [ben, ana, cat, vi, dee] = s.people as [string, string, string, string, string];
			await submit(s, ben, COUNTED, 'Twice.', T0);
			await say(s, ana, 'object', at(1), 'We count once.');
			await say(s, cat, 'object', at(2), 'No.');
			await say(s, s.owner, 'object', at(3), 'No.');
			await advanceDocument(db(), s.id, at(50));
			const c = await only(s);
			expect(c.status).toBe('back');
			// Dee is the document's owner; the team owner overrides.
			await setOwner(s, dee, false);
			await write(
				entry(s, CHANGE_OVERRIDDEN, await labelOf(s.owner), at(60), {
					submissionId: c.id,
					reason: 'The till must be counted twice.'
				})
			);
			for (const id of [ben, ana, cat, dee])
				expect(await told(id, s.id, at(60))).toEqual([
					{ kind: 'overridden', needsYou: false, deadline: null, live: true }
				]);
			// The one who overrode, and a reader who took no part, are not told.
			expect(await kinds(s.owner, s.id, at(60))).toEqual([]);
			expect(await kinds(vi, s.id, at(60))).toEqual([]);
		});

		it('does not tell someone asked who can no longer read the document', async () => {
			const s = await shop(['Editor', 'Approver']);
			const [ben, ana] = s.people as [string, string];
			await submit(s, ben, COUNTED, 'Twice.', T0);
			const c = await only(s);
			await leave(ana);
			await write(
				entry(s, CHANGE_OVERRIDDEN, await labelOf(s.owner), at(60), {
					submissionId: c.id,
					reason: 'Needed.'
				})
			);
			expect(await kinds(ben, s.id, at(60))).toEqual(['overridden']);
			expect(await kinds(ana, s.id, at(60))).toEqual([]);
		});
	});

	describe('section.freshness_asked', () => {
		const asked = async (s: S, who: string, when: Date) => {
			const first = (await sections(s))[1]!;
			await db().insert(freshnessAsk).values({
				documentId: s.id,
				organizationId: s.orgId,
				sectionId: first.id,
				accountId: who,
				askedAt: when
			});
			await write(
				entry(s, SECTION_FRESHNESS_ASKED, 'Kairan', when, {
					sectionId: first.id,
					after: await labelOf(who)
				})
			);
			return first;
		};

		it('tells the person asked, that it needs them, and nobody else', async () => {
			const s = await shop(['Editor', 'Editor', 'Viewer']);
			const [ben, cat, vi] = s.people as [string, string, string];
			await asked(s, ben, at(20));
			expect(await told(ben, s.id, at(20))).toEqual([
				{ kind: 'fresh_check', needsYou: true, deadline: null, live: true }
			]);
			for (const id of [cat, vi, s.owner]) expect(await kinds(id, s.id, at(20))).toEqual([]);
		});

		it('keeps waiting while the section has not been reviewed since, and stops once it has', async () => {
			const s = await shop(['Editor']);
			const [ben] = s.people as [string];
			const step = await asked(s, ben, at(20));
			const waits = async () =>
				(await noticesFor(db(), ben, { limit: 20, now: at(30) })).items.find(
					(i) => i.kind === 'fresh_check'
				)!.stillWaits;
			// Reviewed before the ask, or at the very moment of it: still open.
			await db()
				.update(section)
				.set({ reviewedAt: at(1) })
				.where(eq(section.id, step.id));
			expect(await waits()).toBe(true);
			await db()
				.update(section)
				.set({ reviewedAt: at(20) })
				.where(eq(section.id, step.id));
			expect(await waits()).toBe(true);
			// Reviewed after: closed.
			await db()
				.update(section)
				.set({ reviewedAt: at(21) })
				.where(eq(section.id, step.id));
			expect(await waits()).toBe(false);
		});

		it('closes when the section is gone', async () => {
			const s = await shop(['Editor']);
			const [ben] = s.people as [string];
			const step = await asked(s, ben, at(20));
			// A step taken out of the document leaves nothing to confirm.
			await db()
				.update(section)
				.set({ reviewedAt: at(1) })
				.where(eq(section.id, step.id));
			await db().delete(freshnessAsk).where(eq(freshnessAsk.sectionId, step.id));
			expect(
				(await noticesFor(db(), ben, { limit: 20, now: at(30) })).items.find(
					(i) => i.kind === 'fresh_check'
				)!.stillWaits
			).toBe(false);
		});
	});

	describe('draft.touched', () => {
		const keep = (s: S, accountId: string, text: string, touched: string | null) =>
			db().insert(draft).values({
				documentId: s.id,
				accountId,
				baseVersion: 1,
				text,
				savedAt: T0,
				touched
			});

		it('warns the author of a draft that changes a step an official change touches, never the one who made it', async () => {
			const s = await shop(['Editor', 'Editor', 'Editor', 'Viewer']);
			const [ben, cat, dee, vi] = s.people as [string, string, string, string];
			const [, step2, step3] = await sections(s);
			await keep(s, ben, 'My own words.', `${step3!.id} ${step2!.id}`);
			await keep(s, dee, 'Other words.', step3!.id);
			await write(
				entry(s, 'section.edited', await labelOf(cat), at(30), {
					sectionId: step2!.id,
					before: '2. Count the till',
					after: '2. Count the till twice',
					reason: 'Twice.'
				})
			);
			// Told of it as their own draft is touched, not as the plain news everyone else gets.
			expect(await kinds(ben, s.id, at(30))).toEqual(['draft_overtaken']);
			expect(await kinds(dee, s.id, at(30))).toEqual(['official']);
			expect(await kinds(vi, s.id, at(30))).toEqual(['official']);
			expect(await kinds(cat, s.id, at(30))).toEqual([]);
		});

		it('never tells the person who made the change about their own draft', async () => {
			const s = await shop(['Editor']);
			const [ben] = s.people as [string];
			const [, step2] = await sections(s);
			await keep(s, ben, 'Mine.', step2!.id);
			await write(
				entry(s, 'section.edited', await labelOf(ben), at(30), {
					sectionId: step2!.id,
					reason: 'x'
				})
			);
			expect(await kinds(ben, s.id, at(30))).toEqual([]);
		});

		it('warns on a change being sent in, by the steps it changes', async () => {
			const s = await shop(['Editor', 'Editor', 'Editor']);
			const [ben, cat, dee] = s.people as [string, string, string];
			const [, step2, step3] = await sections(s);
			await keep(s, ben, 'Mine.', step2!.id);
			await keep(s, dee, 'Mine.', step3!.id);
			await submit(s, cat, COUNTED, 'Twice.', at(30));
			expect(await kinds(ben, s.id, at(30))).toEqual(['draft_overtaken']);
			expect(await kinds(dee, s.id, at(30))).toEqual(['submitted']);
			expect(await kinds(cat, s.id, at(30))).toEqual([]);
		});

		it('warns on a change revised, by the steps it changes, and never its author', async () => {
			const s = await shop(['Editor', 'Editor', 'Editor']);
			const [ben, cat, dee] = s.people as [string, string, string];
			const [, step2, step3] = await sections(s);
			await submit(s, cat, COUNTED, 'Twice.', at(30));
			const c = await only(s);
			await keep(s, ben, 'Mine.', step2!.id);
			await keep(s, dee, 'Mine.', step3!.id);
			await keep(s, cat, 'Mine.', step2!.id);
			await write(
				entry(s, 'change.revised', await labelOf(cat), at(31), {
					submissionId: c.id,
					reason: 'Revised.'
				})
			);
			expect(await kinds(ben, s.id, at(31))).toEqual(['draft_overtaken']);
			expect(await kinds(dee, s.id, at(31))).toEqual(['submitted']);
			expect(await kinds(cat, s.id, at(31))).toEqual([]);
		});

		it('reads only `touched`: the words of a draft decide nothing, and a draft with no list warns nobody', async () => {
			const s = await shop(['Editor', 'Editor', 'Editor']);
			const [ben, cat, dee] = s.people as [string, string, string];
			const [, step2, step3] = await sections(s);
			// Ben's words say nothing of the step, but his list names it: told.
			await keep(s, ben, 'Nothing about any step here.', step2!.id);
			// Cat's words are the very step and carry its id, but she has no list (a draft from before): not told.
			await keep(s, cat, `${TEXT}\n${step2!.id} ${step2!.text}`, null);
			// Dee's list is empty, her words are the step too: not told.
			await keep(s, dee, `${step2!.text} ${step2!.id}`, '');
			await write(
				entry(s, 'section.edited', 'Kairan', at(30), { sectionId: step2!.id, reason: 'Twice.' })
			);
			expect(await kinds(ben, s.id, at(30))).toEqual(['draft_overtaken']);
			expect(await kinds(cat, s.id, at(30))).toEqual(['official']);
			expect(await kinds(dee, s.id, at(30))).toEqual(['official']);
			void step3;
		});

		it("is written so that the rule never selects a draft's words", () => {
			const source = readFileSync(new URL('./write.ts', import.meta.url), 'utf8');
			expect(source).toContain('draft.touched');
			expect(source).not.toMatch(/draft\.text|draft\.baseText/);
			// The columns the draft query asks for are exactly the owner of the draft and its list of steps.
			expect(source).toMatch(
				/\.select\(\{ accountId: draft\.accountId, touched: draft\.touched \}\)\s*\.from\(draft\)/
			);
		});

		it('does not tell someone who can no longer read the document', async () => {
			const s = await shop(['Editor', 'Editor']);
			const [ben, cat] = s.people as [string, string];
			const [, step2] = await sections(s);
			await keep(s, ben, 'Mine.', step2!.id);
			await leave(ben);
			await write(
				entry(s, 'section.edited', await labelOf(cat), at(30), {
					sectionId: step2!.id,
					reason: 'x'
				})
			);
			expect(await kinds(ben, s.id, at(30))).toEqual([]);
		});
	});

	describe('change.back after an objection', () => {
		it('tells a holder of doc:override, the owner and the team owner as news, and the author that it came back', async () => {
			const s = await shop(['Editor', 'Approver', 'Approver', 'Viewer', 'Viewer']);
			const [ben, ana, cat, vi, wy] = s.people as [string, string, string, string, string];
			// Whoever holds the viewer's role may override.
			const viewer = await s.roleId('Viewer');
			await updateRole(db(), s.owner, viewer, { permissions: ['doc:read', 'doc:override'] }, T0);
			await submit(s, ben, COUNTED, 'Twice.', T0);
			await setOwner(s, vi, false);
			await say(s, ana, 'object', at(1), 'We count once.');
			await say(s, cat, 'object', at(2), 'No.');
			await say(s, s.owner, 'object', at(3), 'No.');
			await advanceDocument(db(), s.id, at(50));
			expect((await only(s)).status).toBe('back');
			expect((await kinds(vi, s.id, T0)).at(-1)).toBe('update');
			expect((await kinds(s.owner, s.id, T0)).at(-1)).toBe('update');
			expect((await kinds(wy, s.id, T0)).at(-1)).toBe('update');
			expect((await kinds(ben, s.id, T0)).at(-1)).toBe('returned_to_you');
		});
	});

	describe('line.reopened', () => {
		it('is told by the change it is written with, as production writes it, and tells nothing of its own', async () => {
			const s = await shop(['Editor', 'Editor', 'Viewer']);
			const [ben, cat, vi] = s.people as [string, string, string];
			const [, step2] = await sections(s);
			await write(
				entry(s, SECTION_CONFIRMED, await labelOf(cat), at(40), { sectionId: step2!.id })
			);
			const [questioned] = await db()
				.select({ id: event.id })
				.from(event)
				.where(and(eq(event.documentId, s.id), eq(event.type, SECTION_CONFIRMED)));
			// Alone, a reopen tells nobody: not even the author of the entry it questions.
			await write(
				entry(s, LINE_REOPENED, await labelOf(ben), at(41), {
					sectionId: step2!.id,
					after: String(questioned!.id),
					reason: 'It is wrong.'
				})
			);
			for (const id of [ben, cat, vi, s.owner]) expect(await kinds(id, s.id, at(41))).toEqual([]);
			// With its change, everyone but the one who asked is told, the author of what it questions too.
			await submit(s, ben, COUNTED, 'It is wrong.', at(42));
			const c = await only(s);
			await write(
				entry(s, 'change.submitted', await labelOf(ben), at(43), {
					submissionId: c.id,
					reason: 'It is wrong.'
				}),
				entry(s, LINE_REOPENED, await labelOf(ben), at(43), {
					sectionId: step2!.id,
					submissionId: c.id,
					after: String(questioned!.id),
					reason: 'It is wrong.'
				})
			);
			for (const id of [cat, vi]) expect(await kinds(id, s.id, at(43))).toEqual(['submitted']);
			expect(await kinds(ben, s.id, at(43))).toEqual([]);
		});
	});

	describe('the other new entries', () => {
		it('tells the author of an approval, and of a rejection that it came back', async () => {
			const s = await shop(['Editor', 'Editor']);
			const [ben, cat] = s.people as [string, string];
			await submit(s, ben, COUNTED, 'Twice.', T0);
			const c = await only(s);
			await write(
				entry(s, CHANGE_OWNER_APPROVED, await labelOf(s.owner), at(50), { submissionId: c.id })
			);
			expect(await told(ben, s.id, at(50))).toEqual([
				{ kind: 'update', needsYou: false, deadline: null, live: true }
			]);
			await write(
				entry(s, CHANGE_OWNER_REJECTED, await labelOf(s.owner), at(51), {
					submissionId: c.id,
					reason: 'Not now.'
				})
			);
			expect((await told(ben, s.id, at(51))).map((n) => [n.kind, n.needsYou])).toEqual([
				['returned_to_you', true]
			]);
			expect(await kinds(cat, s.id, at(50))).toEqual([]);
			expect(await kinds(s.owner, s.id, at(50))).toEqual([]);
		});

		it('tells nobody of a confirmation, and every reader of a new owner, sign-off or window', async () => {
			const s = await shop(['Editor', 'Viewer']);
			const [ben, vi] = s.people as [string, string];
			const [, step2] = await sections(s);
			await write(
				entry(s, SECTION_CONFIRMED, await labelOf(ben), at(40), { sectionId: step2!.id })
			);
			for (const id of [vi, s.owner]) expect(await kinds(id, s.id, at(40))).toEqual([]);
			for (const [type, i] of [
				[DOCUMENT_OWNER_SET, 41],
				[DOCUMENT_SIGN_OFF, 42],
				[DOCUMENT_FRESHNESS, 43]
			] as const)
				await write(entry(s, type, await labelOf(s.owner), at(i), { before: '', after: 'Ben' }));
			expect(await kinds(vi, s.id, at(41))).toEqual(['document', 'document', 'document']);
			expect(await kinds(ben, s.id, at(41))).toEqual(['document', 'document', 'document']);
			expect(await kinds(s.owner, s.id, at(41))).toEqual([]);
		});
	});

	describe('the email sweep asks again before it sends', () => {
		const minutesAfter = (t: Date, m: number) => new Date(t.getTime() + m * MIN);
		const addressOf = async (id: string) =>
			(await db().select().from(account).where(eq(account.id, id)))[0]!.email;

		it('emails an owner decision that still waits, and not one the owner has since decided', async () => {
			const s = await shop(['Editor', 'Editor']);
			const [ben, cat] = s.people as [string, string];
			const now = new Date();
			await submit(s, cat, COUNTED, 'Twice.', now);
			const c = await only(s);
			// What the round itself told is not what is tested here.
			await db().update(notice).set({ readAt: now });
			await setOwner(s, ben);
			await db().update(submission).set({ ownerDueAt: now }).where(eq(submission.id, c.id));
			await write(entry(s, CHANGE_OWNER_ASKED, 'Kairan', now, { submissionId: c.id }));
			const mailer = outboxMailer(db());
			// Not before the quarter of an hour; always emailed once it waits that long.
			expect(await emailSweep(db(), minutesAfter(now, 10), mailer)).toMatchObject({ sent: 0 });
			expect(await emailSweep(db(), minutesAfter(now, 16), mailer)).toMatchObject({ sent: 1 });
			expect((await listOutbox(db())).map((m) => m.toAddress)).toEqual([await addressOf(ben)]);
		});

		it('skips a decision made before the sweep, and a freshness check already answered', async () => {
			const s = await shop(['Editor', 'Editor', 'Editor']);
			const [ben, cat, dee] = s.people as [string, string, string];
			const now = new Date();
			await submit(s, cat, COUNTED, 'Twice.', now);
			const c = await only(s);
			await db().update(notice).set({ readAt: now });
			await setOwner(s, ben);
			await write(entry(s, CHANGE_OWNER_ASKED, 'Kairan', now, { submissionId: c.id }));
			// The owner decided at once: nothing waits for them any more.
			await db()
				.update(submission)
				.set({ ownerDueAt: null, status: 'agreed' })
				.where(eq(submission.id, c.id));
			const step = (await sections(s))[2]!;
			await db().insert(freshnessAsk).values({
				documentId: s.id,
				organizationId: s.orgId,
				sectionId: step.id,
				accountId: dee,
				askedAt: now
			});
			await write(
				entry(s, SECTION_FRESHNESS_ASKED, 'Kairan', now, { sectionId: step.id, after: 'Dee' })
			);
			await db()
				.update(section)
				.set({ reviewedAt: minutesAfter(now, 5) })
				.where(eq(section.id, step.id));
			const mailer = outboxMailer(db());
			expect(await emailSweep(db(), minutesAfter(now, 20), mailer)).toMatchObject({ sent: 0 });
			expect(await listOutbox(db())).toHaveLength(0);
		});

		it('emails a freshness check that is still open', async () => {
			const s = await shop(['Editor']);
			const [dee] = s.people as [string];
			const now = new Date();
			const step = (await sections(s))[2]!;
			await db()
				.update(section)
				.set({ reviewedAt: minutesAfter(now, -1000) });
			await db().insert(freshnessAsk).values({
				documentId: s.id,
				organizationId: s.orgId,
				sectionId: step.id,
				accountId: dee,
				askedAt: now
			});
			await write(
				entry(s, SECTION_FRESHNESS_ASKED, 'Kairan', now, { sectionId: step.id, after: 'Dee' })
			);
			const mailer = outboxMailer(db());
			expect(await emailSweep(db(), minutesAfter(now, 20), mailer)).toMatchObject({ sent: 1 });
			expect((await listOutbox(db())).map((m) => m.toAddress)).toEqual([await addressOf(dee)]);
		});
	});
});
