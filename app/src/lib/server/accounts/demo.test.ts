import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDocument, listDocumentsFor, readExample } from '#lib/server/access/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { seedDemo } from '#lib/server/documents/demo.ts';
import {
	account,
	checkEntry,
	document,
	event,
	foundClash,
	foundClashSide,
	section
} from '#lib/server/db/schema.ts';
import { asksFor } from '#lib/server/freshness/index.ts';
import { waitingOn } from '#lib/server/rounds/index.ts';
import { eq } from 'drizzle-orm';
import { drainAll } from '#lib/server/checks/worker.ts';
import { lastEditorOf } from '#lib/server/documents/last-editor.ts';
import { openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { documentPending, waitingFor } from '#lib/server/rounds/pending.ts';
import {
	ACTIVITY_DOCUMENT,
	DEMO_ACCOUNT,
	FRESHNESS_DOCUMENT,
	ONBOARDING_DOCUMENT,
	ONBOARDING_LINE,
	seedDemoAccount
} from './demo.ts';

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
			// Written three weeks back, so first; five people changed it since (history.test.ts).
			[doc(107), 'New starter checklist', 16],
			// The gated onboarding document the clash checker is tried on, two weeks back.
			[doc(108), 'Day one handover', 5],
			[doc(101), 'Holiday requests', 3],
			[doc(102), 'Price list', 3],
			[doc(103), 'Expense claims', 3],
			[doc(104), 'Office opening hours', 2],
			[doc(105), 'Discount approvals', 3],
			[doc(106), 'Board meeting notes', 3]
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
