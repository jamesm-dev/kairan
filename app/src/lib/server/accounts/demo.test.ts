import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDocument, listDocumentsFor, readExample } from '#lib/server/access/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { seedDemo } from '#lib/server/documents/demo.ts';
import { account } from '#lib/server/db/schema.ts';
import { eq } from 'drizzle-orm';
import { documentPending, waitingFor } from '#lib/server/rounds/pending.ts';
import { ACTIVITY_DOCUMENT, DEMO_ACCOUNT, seedDemoAccount } from './demo.ts';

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
