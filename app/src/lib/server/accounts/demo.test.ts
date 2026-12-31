import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDocument, listDocumentsFor, readExample } from '#lib/server/access/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { seedDemo } from '#lib/server/documents/demo.ts';
import {
	account,
	accessReset,
	checkEntry,
	document,
	draft,
	membership,
	event,
	foundClash,
	foundClashSide,
	section,
	submission
} from '#lib/server/db/schema.ts';
import { asksFor } from '#lib/server/freshness/index.ts';
import { waitingOn } from '#lib/server/rounds/index.ts';
import { and, eq } from 'drizzle-orm';
import { capOf, DEFAULT_CEILINGS, limitState, monthUsage } from '#lib/server/checks/costs.ts';
import { memberOf } from '#lib/server/team/index.ts';
import { drainAll } from '#lib/server/checks/worker.ts';
import { lastEditorOf } from '#lib/server/documents/last-editor.ts';
import { draftSince, openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { documentPending, waitingFor } from '#lib/server/rounds/pending.ts';
import { lineRecord } from '#lib/server/documents/line.ts';
import { ownerStanding } from '#lib/server/documents/owner.ts';
import {
	ACTIVITY_DOCUMENT,
	DECEMBER_DOCUMENT,
	DECEMBER_LINE,
	COSTS_HEADROOM_CENTS,
	DEMO_ACCOUNT,
	FRESHNESS_DOCUMENT,
	lastDecember,
	ONBOARDING_DOCUMENT,
	ONBOARDING_LINE,
	OVERTAKEN_DOCUMENT,
	PHASE4_PEOPLE,
	seedDemoAccount,
	RESET_MEMBER,
	SIGNED_OFF_DOCUMENT
} from './demo.ts';
import { resetLinkFor } from './reset.ts';

const NOW = new Date('2026-12-15T09:00:00Z');
const doc = (n: number) => `00000000-0000-4000-8000-000000000${n}`;

describe('TSK-F8D735 the demo documents are Markdown', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(opened.db, NOW);
		await seedDemoAccount(opened.db, NOW);
	});
	afterAll(() => opened.close());
	const idOf = async (email: string) =>
		(await opened.db.select({ id: account.id }).from(account).where(eq(account.email, email)))[0]!
			.id;

	it('keeps every id, title and number of steps, and the example stays without a team', async () => {
		const owner = await idOf(DEMO_ACCOUNT.email);
		const listed = await listDocumentsFor(opened.db, owner);
		expect(listed.map((d) => [d.id, d.title, d.steps])).toEqual([
			// Newest change first: the December document's lapsed steps were asked about when the demo was seeded.
			[doc(109), 'Visitor sign-in', 3],
			[doc(106), 'Board meeting notes', 3],
			// The Phase 5 demo's document, changed by the owner this month.
			[doc(112), 'Customer promises', 7],
			// Written three weeks back; five people changed it since (history.test.ts).
			[doc(107), 'New starter checklist', 16],
			// The gated onboarding document the clash checker is tried on, two weeks back.
			[doc(108), 'Day one handover', 5],
			[doc(110), 'Equipment loans', 3],
			[doc(111), 'Parking', 3],
			[doc(101), 'Holiday requests', 3],
			[doc(102), 'Price list', 3],
			[doc(103), 'Expense claims', 3],
			[doc(104), 'Office opening hours', 2],
			[doc(105), 'Discount approvals', 3]
		]);
		const example = await readExample(opened.db);
		expect(example).toMatchObject({ title: 'New hire onboarding', steps: 6, version: 1 });
		expect(example!.html).toContain('<h2>Before the first day</h2>');
		expect(example!.markdown).toContain('3. Laptop on day 1');
	});

	it('links between documents of a team follow who can read them, and a callout shows', async () => {
		// The owner reads everything; the viewer is only in Sales, so cannot read Holiday requests (HR).
		const owner = (await openDocument(opened.db, await idOf(DEMO_ACCOUNT.email), doc(103)))!;
		expect(owner.document.html).toContain(`href="/documents/${doc(101)}"`);
		const viewer = (await openDocument(opened.db, await idOf('viewer@kairan.test'), doc(103)))!;
		expect(viewer.document.html).not.toContain(doc(101));
		expect(viewer.document.html).toContain('Holiday requests');
		const discount = (await openDocument(opened.db, await idOf('viewer@kairan.test'), doc(105)))!;
		expect(discount.document.html).toContain(`href="/documents/${doc(102)}"`);
		expect(discount.document.html).toContain('callout');
		expect(discount.document.steps).toBe(3);
	});

	it('TSK-D695CF leaves four changes waiting, one the owner overtook and two that clash over a step', async () => {
		const owner = await idOf(DEMO_ACCOUNT.email);
		const pending = (await documentPending(opened.db, owner, ACTIVITY_DOCUMENT.id))!;
		expect(pending.gate).toEqual({ gated: true, everyHours: 24, answerHours: 48 });
		expect([pending.count, pending.forYou, pending.back.length]).toEqual([4, 2, 0]);
		const hours = (at: Date | null) => at && (at.getTime() - NOW.getTime()) / (60 * 60 * 1000);
		expect(
			pending.waiting.map((w) => [w.who, w.wants, w.since, hours(w.deadline), hours(w.goesOut)])
		).toEqual([
			['editor@kairan.test', 'change 1 step', 'owner', 18, null],
			['writer@kairan.test', 'change 1 step', null, 44, null],
			['trainer@kairan.test', 'change 1 step', null, null, 20],
			['lead@kairan.test', 'add 1 step', null, null, 20]
		]);
		expect([pending.clashCount, pending.clashesForYou]).toEqual([1, 0]);
		expect(pending.clashes[0]!.versions.map((v) => [v.who, v.kept])).toEqual([
			['writer@kairan.test', false],
			['trainer@kairan.test', false]
		]);
		expect(pending.waiting.map((w) => w.clashes)).toEqual([false, true, true, false]);
		expect(pending.waiting.map((w) => w.answers.map((a) => a.answer))).toEqual([
			['agree', 'silent', 'silent', 'silent'],
			['object', 'agree', 'silent', 'silent'],
			[],
			[]
		]);
		expect((await waitingFor(opened.db, owner, NOW)).answer).toMatchObject([
			{ id: ACTIVITY_DOCUMENT.id, changes: 2 }
		]);
		const writer = await waitingFor(opened.db, await idOf('writer@kairan.test'), NOW);
		expect(writer.settle).toMatchObject([{ id: ACTIVITY_DOCUMENT.id, clashes: 1 }]);
	});
});

describe('TSK-813902 the demo has a gated onboarding document to try the clash checker on', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(opened.db, NOW);
		await seedDemoAccount(opened.db, NOW);
	});
	afterAll(() => opened.close());
	const idOf = async (email: string) =>
		(await opened.db.select({ id: account.id }).from(account).where(eq(account.email, email)))[0]!
			.id;
	const id = ONBOARDING_DOCUMENT.id;

	it('is seeded once: a second seed changes nothing', async () => {
		const count = async () => [
			await opened.db.$count(document),
			await opened.db.$count(event),
			await opened.db.$count(checkEntry)
		];
		const before = await count();
		expect(before[0]).toBeGreaterThan(0);
		await seedDemoAccount(opened.db, new Date('2026-12-16T09:00:00Z'));
		expect(await count()).toEqual(before);
	});

	it('is gated, nothing waits on it, no clash is open, and a named person last edited the line', async () => {
		const owner = await idOf(DEMO_ACCOUNT.email);
		const pending = (await documentPending(opened.db, owner, id))!;
		expect(pending.gate).toMatchObject({ gated: true });
		expect([pending.count, pending.clashCount]).toEqual([0, 0]);
		expect(await waitingOn(opened.db, id)).toEqual([]);
		expect(await opened.db.$count(foundClash, eq(foundClash.documentId, id))).toBe(0);
		const [doc] = await opened.db.select().from(document).where(eq(document.id, id));
		const lines = await opened.db.select().from(section).where(eq(section.documentId, id));
		const line = lines.find((l) => l.text.includes(ONBOARDING_LINE.text))!;
		const who = await lastEditorOf(opened.db, id, doc!.organizationId!, line.id);
		expect(who?.accountId).toBe(await idOf(ONBOARDING_LINE.editor));
	});

	it('the practice checker, run over the whole demo, flags one change only, and not this document', async () => {
		const at = new Date(NOW.getTime() + 60 * 60 * 1000);
		await drainAll(opened.db, { hosted: false, lock: null }, () => at);
		const found = await opened.db.select().from(foundClash);
		// The step checklist's waiting "9:30" change against the "9:00" line it edits, as a change to a number
		// is meant to be flagged. Nothing else the demo seeds is.
		expect(found.map((c) => [c.documentId, c.status, c.quote, c.otherQuote])).toEqual([
			[ACTIVITY_DOCUMENT.id, 'open', '9:30', '9:00']
		]);
	});

	it('another person saying "day 3" is flagged by the practice checker and asks the line\'s last editor', async () => {
		const ben = await idOf('editor@kairan.test');
		const ana = await idOf(ONBOARDING_LINE.editor);
		const at = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
		const editor = (await openEditor(opened.db, ben, id))!;
		const text = editor.official.replace('day 1', 'day 3');
		const baseVersion = editor.document.version;
		expect((await saveDraft(opened.db, ben, id, { text, baseVersion }, at)).ok).toBe(true);
		const input = { reason: 'IT needs two days.', baseVersion, savedAt: at.toISOString() };
		expect((await submitDraft(opened.db, ben, id, input, at)).ok).toBe(true);

		const later = new Date(at.getTime() + 60 * 1000);
		await drainAll(opened.db, { hosted: false, lock: null }, () => later);

		const [clash] = await opened.db.select().from(foundClash).where(eq(foundClash.documentId, id));
		expect(clash).toMatchObject({
			status: 'open',
			practice: true,
			quote: 'day 3',
			otherQuote: 'day 1'
		});
		const sides = await opened.db
			.select()
			.from(foundClashSide)
			.where(eq(foundClashSide.clashId, clash!.id));
		expect(sides.map((x) => [x.role, x.accountId]).sort()).toEqual(
			[
				['change', ben],
				['other', ana]
			].sort()
		);
		const owner = await idOf(DEMO_ACCOUNT.email);
		expect((await documentPending(opened.db, owner, id))!.clashCount).toBe(1);
		const waiting = await waitingFor(opened.db, ana, later);
		expect(waiting.settle.filter((w) => w.id === id).map((w) => w.clashes)).toEqual([1]);
	});
});

describe('TSK-82CBE9 the demo has a document with steps past their window and an ask already made', () => {
	it('asks the demo owner, who sees them on the Fresh page and may confirm one, once, and seeding again asks nobody', async () => {
		const opened = await openLocal('memory://');
		try {
			await seedDemoAccount(opened.db, NOW);
			const owner = (
				await opened.db
					.select({ id: account.id })
					.from(account)
					.where(eq(account.email, DEMO_ACCOUNT.email))
			)[0]!.id;
			const page = await asksFor(opened.db, owner, FRESHNESS_DOCUMENT.id, NOW);
			expect(page!.sections.length).toBeGreaterThan(0);
			expect(page!.sections.every((s) => s.asked?.you && s.days >= 120)).toBe(true);
			expect(await asksFor(opened.db, owner, doc(101), NOW)).toMatchObject({ sections: [] });
			await seedDemoAccount(opened.db, new Date(NOW.getTime() + 60_000));
			expect((await asksFor(opened.db, owner, FRESHNESS_DOCUMENT.id, NOW))!.sections).toHaveLength(
				page!.sections.length
			);
		} finally {
			await opened.close();
		}
	});
});

describe('TSK-4A0F7A TSK-95FD4C TSK-82CBE9 the Phase 4 demo is seeded through the services, once', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemoAccount(opened.db, NOW);
	});
	afterAll(() => opened.close());
	const idOf = async (email: string) =>
		(await opened.db.select({ id: account.id }).from(account).where(eq(account.email, email)))[0]!
			.id;
	const lineOf = async (documentId: string, words: string) =>
		(await opened.db.select().from(section).where(eq(section.documentId, documentId))).find((s) =>
			s.text.includes(words)
		)!;

	it('Fay is an editor in HR', async () => {
		expect(PHASE4_PEOPLE.map((p) => p.email)).toEqual(['fay@kairan.test']);
		const fay = await idOf('fay@kairan.test');
		const owner = await idOf(DEMO_ACCOUNT.email);
		const listed = await listDocumentsFor(opened.db, fay);
		expect(listed.map((d) => d.id)).toContain(DECEMBER_DOCUMENT.id);
		expect(listed.map((d) => d.id)).not.toContain(doc(106));
		expect(await openDocument(opened.db, fay, doc(106))).toBeNull();
		expect((await openEditor(opened.db, fay, DECEMBER_DOCUMENT.id))?.document.id).toBe(
			DECEMBER_DOCUMENT.id
		);
		expect(owner).not.toBe(fay);
	});

	it('a line was approved in a December at least 30 days back, and its record says who, when and why', async () => {
		const line = await lineOf(DECEMBER_DOCUMENT.id, DECEMBER_LINE.words);
		const fay = await idOf('fay@kairan.test');
		const record = (await lineRecord(opened.db, fay, DECEMBER_DOCUMENT.id, line.id))!;
		const changed = record.entries.find((e) => e.reason === DECEMBER_LINE.reason)!;
		// Fay is not the owner, so the record names people by their label in the team, which is the writer's.
		const [member] = await opened.db
			.select({ label: membership.label })
			.from(membership)
			.where(eq(membership.accountId, await idOf(DECEMBER_LINE.editor)));
		expect(changed.said).toBe(`${member!.label} changed it.`);
		// The team owner reads the same record with addresses: the writer changed it.
		const owner = await idOf(DEMO_ACCOUNT.email);
		const named = (await lineRecord(opened.db, owner, DECEMBER_DOCUMENT.id, line.id))!;
		expect(named.entries.find((e) => e.reason === DECEMBER_LINE.reason)!.said).toBe(
			`${DECEMBER_LINE.editor} changed it.`
		);
		expect(changed.reason).toBe(DECEMBER_LINE.reason);
		expect(changed.at.getUTCMonth()).toBe(11);
		expect(changed.at.getTime()).toBeLessThanOrEqual(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);
		expect(changed.at.getUTCFullYear()).toBe(lastDecember(NOW).getUTCFullYear());
		// It was agreed to by the approvers it asked, not edited directly.
		expect(changed.answers?.map((a) => a.answer)).toEqual(['agree', 'agree', 'agree']);
		expect(await waitingOn(opened.db, DECEMBER_DOCUMENT.id)).toEqual([]);
	});

	it('the December line comes first as a month: lastDecember is a December in every case', () => {
		for (const at of ['2026-12-20', '2027-01-05', '2027-07-01', '2026-12-31', '2027-01-09']) {
			const december = lastDecember(new Date(`${at}T12:00:00Z`));
			expect(december.getUTCMonth()).toBe(11);
			expect(new Date(`${at}T12:00:00Z`).getTime() - december.getTime()).toBeGreaterThanOrEqual(
				39 * 24 * 60 * 60 * 1000
			);
		}
	});

	it('the signed-off document has an owner who is not the team owner, one change waiting for them and one sent back', async () => {
		const id = SIGNED_OFF_DOCUMENT.id;
		const standing = (await ownerStanding(opened.db, id))!;
		expect(standing.signOff).toBe(true);
		expect(standing.ownerAccountId).toBe(await idOf(SIGNED_OFF_DOCUMENT.owner));
		expect(standing.ownerAccountId).not.toBe(await idOf(DEMO_ACCOUNT.email));
		const rows = await opened.db.select().from(submission).where(eq(submission.documentId, id));
		const byStatus = (status: string) => rows.filter((r) => r.status === status);
		const waiting = byStatus('waiting');
		expect(waiting).toHaveLength(1);
		expect(waiting[0]!.ownerDueAt).not.toBeNull();
		expect(waiting[0]!.accountId).toBe(await idOf('writer@kairan.test'));
		const back = byStatus('back');
		expect(back.map((r) => r.accountId)).toEqual([await idOf('trainer@kairan.test')]);
		expect(back[0]!.backWhy).toBe('objected');
		const pending = (await documentPending(opened.db, standing.ownerAccountId!, id))!;
		expect(pending.owner).toBeTruthy();
	});

	it('a draft was overtaken by a change that became official, and says what moved', async () => {
		const ben = await idOf(OVERTAKEN_DOCUMENT.drafter);
		const [mine] = await opened.db
			.select()
			.from(draft)
			.where(and(eq(draft.documentId, OVERTAKEN_DOCUMENT.id), eq(draft.accountId, ben)));
		expect(mine?.baseEventId).not.toBeNull();
		const since = (await draftSince(opened.db, ben, OVERTAKEN_DOCUMENT.id))!;
		expect(since.since.steps).toHaveLength(1);
		expect(since.since.steps[0]!.official?.why).toBe('Visitors keep blocking the gate.');
		// Both changed the step, so the draft asks for a choice.
		expect(since.clashes).toHaveLength(1);
	});

	it('the lapsed steps lapsed by themselves: the board notes were made 150 days back and asked about', async () => {
		const [made] = await opened.db
			.select()
			.from(document)
			.where(eq(document.id, FRESHNESS_DOCUMENT.id));
		expect(NOW.getTime() - made!.createdAt.getTime()).toBe(150 * 24 * 60 * 60 * 1000);
		const owner = await idOf(DEMO_ACCOUNT.email);
		const page = (await asksFor(opened.db, owner, FRESHNESS_DOCUMENT.id, NOW))!;
		expect(page.sections).toHaveLength(4);
		expect(page.sections.every((s) => s.days === 150 && s.asked?.you)).toBe(true);
		// The December document's steps are asked about too, and the line that changed is not the owner's.
		const december = (await asksFor(opened.db, owner, DECEMBER_DOCUMENT.id, NOW))!;
		expect(december.sections.length).toBeGreaterThan(0);
	});

	it.each(['2026-12-15', '2027-01-20', '2027-02-20', '2027-06-01'])(
		'seeded on %s, the December steps have lapsed and the line still reads as December',
		async (day) => {
			const when = new Date(`${day}T09:00:00Z`);
			const own = await openLocal('memory://');
			try {
				await seedDemoAccount(own.db, when);
				const owner = (
					await own.db
						.select({ id: account.id })
						.from(account)
						.where(eq(account.email, DEMO_ACCOUNT.email))
				)[0]!.id;
				const page = await asksFor(own.db, owner, DECEMBER_DOCUMENT.id, when);
				expect(page!.sections.length).toBeGreaterThan(0);
				const line = (
					await own.db.select().from(section).where(eq(section.documentId, DECEMBER_DOCUMENT.id))
				).find((x) => x.text.includes(DECEMBER_LINE.words))!;
				const record = (await lineRecord(own.db, owner, DECEMBER_DOCUMENT.id, line.id))!;
				const changed = record.entries.find((e) => e.reason === DECEMBER_LINE.reason)!;
				expect(changed.at.getUTCMonth()).toBe(11);
				expect(changed.at.getUTCFullYear()).toBe(lastDecember(when).getUTCFullYear());
				expect(when.getTime() - changed.at.getTime()).toBeGreaterThanOrEqual(
					30 * 24 * 60 * 60 * 1000
				);
			} finally {
				await own.close();
			}
		}
	);

	it('seeding again adds nothing: no account, document, entry, change or draft', async () => {
		const count = async () => [
			await opened.db.$count(account),
			await opened.db.$count(document),
			await opened.db.$count(event),
			await opened.db.$count(submission),
			await opened.db.$count(draft)
		];
		const before = await count();
		await seedDemoAccount(opened.db, new Date(NOW.getTime() + 60_000));
		expect(await count()).toEqual(before);
	});
});

describe('TSK-1E2A52 TSK-B58243 the Phase 5 demo: a month of checks, a limit, an open reset link', () => {
	let opened: Opened;
	const now = new Date('2026-12-20T09:00:00Z');
	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(opened.db, now);
		await seedDemoAccount(opened.db, now);
	});
	afterAll(() => opened.close());
	const ownerId = async () =>
		(
			await opened.db
				.select({ id: account.id })
				.from(account)
				.where(eq(account.email, DEMO_ACCOUNT.email))
		)[0]!.id;

	it('has finished practice checks in both months, the limit just above this month, and a cap that is not reached', async () => {
		const owner = await ownerId();
		const org = (await memberOf(opened.db, owner))!.organizationId;
		const usage = await monthUsage(opened.db, org, now);
		for (const month of [usage.thisMonth, usage.lastMonth]) {
			expect(month.entries).toBeGreaterThan(0);
			expect(month.usd).toBeGreaterThan(0);
			expect(month.rows.every((r) => r.practice)).toBe(true);
		}
		expect(usage.thisMonth.entries).toBe(3);
		expect(usage.lastMonth.entries).toBeGreaterThanOrEqual(4);
		const cap = await capOf(opened.db, org);
		expect(cap).toBe(Math.ceil(usage.thisMonth.usd * 100) + COSTS_HEADROOM_CENTS);
		expect(cap / 100).toBeGreaterThan(usage.thisMonth.usd);
		const state = await limitState(opened.db, org, now, DEFAULT_CEILINGS);
		expect([state.onKairan, state.onTeamKey]).toEqual([null, null]);
		// Only the team's own document was checked early: the rest of the demo still waits for the worker.
		const waiting = await opened.db.$count(checkEntry, eq(checkEntry.status, 'waiting'));
		expect(waiting).toBeGreaterThan(10);
	});

	it('has one open reset link for the viewer, none for anyone else, and seeding again changes nothing', async () => {
		const owner = await ownerId();
		const viewer = (
			await opened.db
				.select({ id: account.id })
				.from(account)
				.where(eq(account.email, RESET_MEMBER))
		)[0]!.id;
		const links = (await resetLinkFor(opened.db, owner, now))!;
		expect(links.map((l) => [l.accountId, l.expired])).toEqual([[viewer, false]]);
		const count = async () => [
			await opened.db.$count(checkEntry),
			await opened.db.$count(event),
			await opened.db.$count(accessReset)
		];
		const before = await count();
		await seedDemoAccount(opened.db, new Date(now.getTime() + 60_000));
		expect(await count()).toEqual(before);
	});
});
