import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DiffLine } from '#lib/documents/diff.ts';
import { ACTIVITY_DOCUMENT, DEMO_ACCOUNT, seedDemoAccount } from '#lib/server/accounts/demo.ts';
import { actingThrough, withEvidence } from '#lib/server/agents/acting.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { record } from '#lib/server/db/record.ts';
import {
	account,
	checkEntry,
	document,
	event,
	foundClash,
	foundClashSide,
	submissionStep
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { seedDemo } from './demo.ts';
import { OWNER_EDITED } from '#lib/server/editor/owner.ts';
import { CLAUDE_CHECKER_LABEL, PRACTICE_CHECKER_LABEL, STATUS } from '#lib/clashes.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { advanceDocument, labelsOf } from '#lib/server/rounds/index.ts';
import { CLASH_NOT_A_CLASH } from '#lib/server/rounds/events.ts';
import { acceptFound, notAClash } from '#lib/server/rounds/found.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { at, shops, TEXT, type Shop } from '#lib/server/rounds/shop.fixture.ts';
import {
	createInvite,
	joinWithInvite,
	removeMember,
	teamOverview
} from '#lib/server/team/index.ts';
import { documentHistory, HISTORY_PAGE, STEP_CHARACTERS, STEPS_SHOWN } from './history.ts';

const NOW = new Date('2026-12-15T09:00:00Z');
const HOUR = 60 * 60 * 1000;
const HOLIDAY = '00000000-0000-4000-8000-000000000101';

/** A diff as text: "-"/"+"/" " for the line, the changed words in [brackets]. */
const shown = (lines: DiffLine[]) =>
	lines.map(
		(l) =>
			({ same: ' ', removed: '-', added: '+' })[l.kind] +
			l.pieces.map((p) => (p.changed ? `[${p.text}]` : p.text)).join('')
	);

describe('TSK-BA34F3 the History beside a document', () => {
	let opened: Opened;
	const idOf = async (email: string) =>
		(await opened.db.select({ id: account.id }).from(account).where(eq(account.email, email)))[0]!
			.id;

	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(opened.db, NOW);
		await seedDemoAccount(opened.db, NOW);
	});
	afterAll(() => opened.close());

	it('TSK-D695CF tells the demo document as five people changed it, newest first', async () => {
		const owner = await idOf(DEMO_ACCOUNT.email);
		const history = (await documentHistory(opened.db, owner, ACTIVITY_DOCUMENT.id))!;
		expect(history.older).toBeNull();
		expect(history.title).toBe(ACTIVITY_DOCUMENT.title);
		const told = history.entries.map((e) => [e.who, e.title]);
		// The team owner sees emails, as on every page.
		expect(told).toEqual([
			['demo@kairan.test', 'Changed 1 step'],
			['lead@kairan.test', 'Changed 2 steps'],
			['writer@kairan.test', 'Changed 1 step'],
			['approver@kairan.test', 'Moved 1 step'],
			['editor@kairan.test', 'Changed 1 step and removed 1 step'],
			['trainer@kairan.test', 'Added 2 steps'],
			['writer@kairan.test', 'Changed 1 step'],
			['demo@kairan.test', 'Created it']
		]);
		// Five members' submitted changes, between the owner's creation and the owner's own edit.
		expect(new Set(told.slice(1, -1).map(([who]) => who)).size).toBe(5);
		const at = history.entries.map((e) => e.at.getTime());
		expect(at).toEqual([...at].sort((a, b) => b - a));
		expect(at.at(-1)).toBe(NOW.getTime() - 21 * 24 * HOUR);
		expect(history.entries.every((e) => !e.viaAgent)).toBe(true);
		// The owner made it, and edited it directly last: those two entries are theirs.
		expect(history.entries.map((e) => e.you)).toEqual([
			true,
			false,
			false,
			false,
			false,
			false,
			false,
			true
		]);

		expect(history.entries.map((e) => e.asOwner)).toEqual([true, ...Array<boolean>(7).fill(false)]);

		const [direct, lead, payroll, moved, editor, trainer, , created] = history.entries;
		expect(direct!.reason).toBe('Edited directly by the owner');
		expect(direct!.steps.map((s) => shown(s.lines))).toEqual([
			[
				'-7. Give a tour of the office',
				'+7. Give a tour of the office[, and show where the first aid kit is]'
			]
		]);
		expect(payroll!.reason).toBe(
			'Payroll closes on the 20th: anyone added later is paid a month late.'
		);
		expect(payroll!.steps).toHaveLength(1);
		expect(payroll!.steps[0]!.kind).toBe('edited');
		expect(shown(payroll!.steps[0]!.lines)).toEqual([
			'-4. Add the new starter to [the ]payroll [system]',
			'+4. Add the new starter to payroll [before the 20th of the month]'
		]);
		// Agreed to in a round, once its time was up: who said what shows with it, objections first.
		expect(lead!.at.getTime()).toBe(NOW.getTime() - 20 * HOUR);
		expect(lead!.answers).toEqual([
			{
				who: 'trainer@kairan.test',
				you: false,
				answer: 'object',
				reason: 'The training room is only free until 10:00, so half an hour later is tight.'
			},
			{ who: 'approver@kairan.test', you: false, answer: 'agree', reason: null },
			{ who: 'demo@kairan.test', you: true, answer: 'silent', reason: null }
		]);
		expect(history.entries.filter((e) => e.answers !== null)).toHaveLength(1);
		expect(lead!.steps.map((s) => shown(s.lines))).toEqual([
			['-5. Meet at reception at 9:[00]', '+5. Meet at reception at 9:[30]'],
			[
				'-16. Ask how the week went on Friday',
				'+16. Ask how the week went[, in a short call ]on Friday[ afternoon]'
			]
		]);
		// A move names the step it carried, unchanged, and the places it went from and to.
		expect(moved!.steps).toHaveLength(1);
		expect(moved!.steps[0]).toMatchObject({ kind: 'moved', from: 10, to: 8 });
		expect(shown(moved!.steps[0]!.lines)).toEqual([' 6. Go through the fire safety rules']);
		expect(editor!.steps.map((s) => s.kind)).toEqual(['removed', 'edited']);
		expect(shown(editor!.steps[0]!.lines)).toEqual(['-5. Book a desk near the team']);
		// Inserting renumbered the steps after it: those number-only edits are not changes to a reader.
		expect(trainer!.steps.map((s) => [s.kind, shown(s.lines)])).toEqual([
			['added', ['+14. Book the first training session for day three']],
			['added', ['+16. Pair the new starter with a buddy for the first month']]
		]);
		expect(trainer!.more).toBe(0);
		expect(trainer!.renumbered).toBeGreaterThan(0);

		// 3 headings and 15 steps: the first STEPS_SHOWN, then a count.
		expect(created!.reason).toBeNull();
		expect(created!.notes).toEqual(['Who can see it: Whole team → HR, People leads']);
		expect(created!.steps).toHaveLength(STEPS_SHOWN);
		expect(created!.steps.every((s) => s.kind === 'added')).toBe(true);
		expect(created!.more).toBe(18 - STEPS_SHOWN);
	});

	it('names people by label for everyone but the team owner, and marks their own changes', async () => {
		const history = (await documentHistory(
			opened.db,
			await idOf('editor@kairan.test'),
			ACTIVITY_DOCUMENT.id
		))!;
		const who = history.entries.map((e) => e.who);
		expect(who.every((w) => /^Member \d+$/.test(w))).toBe(true);
		expect(history.entries.filter((e) => e.you).map((e) => e.title)).toEqual([
			'Changed 1 step and removed 1 step'
		]);
		const writer = history.entries.filter((e) => e.reason?.startsWith('Payroll'));
		expect(writer).toHaveLength(1);
		expect(history.entries[6]!.who).toBe(writer[0]!.who);
		// Everyone who reads the document sees which change was the owner's own.
		expect(history.entries.map((e) => e.asOwner).indexOf(true)).toBe(0);
	});

	it('gives nothing to anyone who cannot read the document, whatever the reason', async () => {
		// The viewer is only in Sales; the other team's owner is in another team.
		for (const email of ['viewer@kairan.test', 'other@kairan.test'])
			expect(await documentHistory(opened.db, await idOf(email), ACTIVITY_DOCUMENT.id)).toBeNull();
		const owner = await idOf(DEMO_ACCOUNT.email);
		expect(
			await documentHistory(opened.db, owner, '00000000-0000-4000-8000-000000000999')
		).toBeNull();
		expect(await documentHistory(opened.db, 'nope', ACTIVITY_DOCUMENT.id)).toBeNull();
		expect(await documentHistory(opened.db, owner, 'not an id')).toBeNull();
	});

	it('takes the permissions the page already worked out, and still refuses without doc:read', async () => {
		const owner = await idOf(DEMO_ACCOUNT.email);
		const own = await documentHistory(opened.db, owner, ACTIVITY_DOCUMENT.id);
		const known = await documentHistory(opened.db, owner, ACTIVITY_DOCUMENT.id, {
			permissions: new Set(['doc:read'])
		});
		expect(known).toEqual(own);
		expect(
			await documentHistory(opened.db, owner, ACTIVITY_DOCUMENT.id, {
				permissions: new Set(['doc:edit'])
			})
		).toBeNull();
	});

	it('pages back a set number of actions at a time, never splitting one', async () => {
		const editor = await idOf('editor@kairan.test');
		const start = (await openEditor(opened.db, editor, HOLIDAY))!;
		let version = start.document.version;
		const base = start.official;
		for (let i = 1; i <= HISTORY_PAGE + 2; i++) {
			const at = new Date(NOW.getTime() + i * HOUR);
			const text = base.replace('in writing', `in writing (${i})`);
			expect(
				(await saveDraft(opened.db, editor, HOLIDAY, { text, baseVersion: version }, at)).ok
			).toBe(true);
			const done = await submitDraft(
				opened.db,
				editor,
				HOLIDAY,
				{ reason: `Change ${i}`, baseVersion: version, savedAt: at.toISOString() },
				at
			);
			expect(done.ok).toBe(true);
			if (done.ok) version = done.version;
		}
		const owner = await idOf(DEMO_ACCOUNT.email);
		const first = (await documentHistory(opened.db, owner, HOLIDAY))!;
		expect(first.entries).toHaveLength(HISTORY_PAGE);
		expect(first.entries[0]!.reason).toBe(`Change ${HISTORY_PAGE + 2}`);
		// A place in this document's own log: its creation (the document, a heading, three steps, its
		// placement in HR) and the two oldest changes come before the page's last entry.
		expect(first.older).toBe(8);
		const second = (await documentHistory(opened.db, owner, HOLIDAY, { older: first.older }))!;
		expect(second.entries.map((e) => e.reason ?? e.title)).toEqual([
			'Change 2',
			'Change 1',
			'Created it'
		]);
		expect(second.older).toBeNull();
		// A made-up starting point is only a place to count to, never more: past the end, or not a
		// whole number, it is the newest page.
		for (const older of [Number.NaN, -1, 1.5, 10_000]) {
			const odd = (await documentHistory(opened.db, owner, HOLIDAY, { older }))!;
			expect(odd.entries[0]!.reason).toBe(`Change ${HISTORY_PAGE + 2}`);
		}
	});

	it('shows an action that only renumbered the list as that, with no step changed', async () => {
		const editor = await idOf('editor@kairan.test');
		const opened1 = (await openEditor(opened.db, editor, HOLIDAY))!;
		const text = opened1.official.replace(/^2\. /m, '7. ');
		expect(text).not.toBe(opened1.official);
		const at = new Date(NOW.getTime() + 100 * HOUR);
		const version = opened1.document.version;
		expect(
			(await saveDraft(opened.db, editor, HOLIDAY, { text, baseVersion: version }, at)).ok
		).toBe(true);
		const done = await submitDraft(
			opened.db,
			editor,
			HOLIDAY,
			{ reason: 'Tidy the numbers', baseVersion: version, savedAt: at.toISOString() },
			at
		);
		expect(done.ok).toBe(true);
		const [latest] = (await documentHistory(opened.db, await idOf(DEMO_ACCOUNT.email), HOLIDAY))!
			.entries;
		expect(latest).toMatchObject({ title: 'Renumbered the steps', more: 0, renumbered: 0 });
		expect(latest!.steps).toHaveLength(1);
		expect(shown(latest!.steps[0]!.lines).join()).toMatch(/^-\[2\]\..*,\+\[7\]\./);
	});

	it('names someone who left by their label, even for the team owner', async () => {
		const owner = await idOf(DEMO_ACCOUNT.email);
		expect((await removeMember(opened.db, owner, await idOf('lead@kairan.test'), NOW)).ok).toBe(
			true
		);
		const { entries } = (await documentHistory(opened.db, owner, ACTIVITY_DOCUMENT.id))!;
		const who = entries.map((e) => e.who);
		// The change they had waiting went back to them as they left (ADR-0026), under their label too.
		expect(entries[0]).toMatchObject({
			title: 'Asked for a change that was sent back',
			notes: ['Its author left the team.']
		});
		expect(who[0]).toMatch(/^Member \d+$/);
		expect(who[2]).toBe(who[0]);
		expect(who[3]).toBe('writer@kairan.test');
	});
});

describe('TSK-BA34F3 what one page of History may cost', () => {
	it('stays quick and small, however long and many the changes are', async () => {
		const own = await openLocal('memory://');
		try {
			await seedDemo(own.db, NOW);
			await seedDemoAccount(own.db, NOW);
			const [owner] = await own.db
				.select({ id: account.id })
				.from(account)
				.where(eq(account.email, DEMO_ACCOUNT.email));
			const [holiday] = await own.db
				.select({ organizationId: document.organizationId })
				.from(document)
				.where(eq(document.id, HOLIDAY));
			// The worst the caps allow: steps of 16 lines of 600 one-character words, more steps in an
			// action than are shown, more actions than a page.
			const line = (k: number) =>
				Array.from({ length: 600 }, (_, i) => ((i + k) % 3 === 0 ? '.' : ',')).join('');
			const step = (k: number) =>
				Array.from({ length: 16 }, (_, j) => line(k + j)).join('\n') + '\n';
			for (let a = 0; a <= HISTORY_PAGE; a++) {
				const at = new Date(NOW.getTime() + (a + 1) * HOUR);
				await record(
					own.db,
					Array.from({ length: STEPS_SHOWN + 1 }, (_, k) => ({
						documentId: HOLIDAY,
						organizationId: holiday!.organizationId!,
						sectionId: randomUUID(),
						type: 'section.edited',
						actorLabel: 'Member 3',
						viaAgent: false,
						at,
						before: step(k),
						after: step(k + 1),
						reason: `Long ${a}`
					})),
					() => Promise.resolve()
				);
			}
			const started = performance.now();
			const page = (await documentHistory(own.db, owner!.id, HOLIDAY))!;
			const took = performance.now() - started;
			expect(page.entries).toHaveLength(HISTORY_PAGE);
			expect(page.entries[0]).toMatchObject({ title: 'Changed 13 steps', more: 1 });
			expect(page.entries[0]!.steps).toHaveLength(STEPS_SHOWN);
			expect(page.entries.every((e) => e.steps.every((s) => s.partial))).toBe(true);
			// Each side cut to STEP_CHARACTERS, and words marked only while the page's budget lasts.
			expect(JSON.stringify(page).length).toBeLessThan(
				2 * HISTORY_PAGE * STEPS_SHOWN * 2 * STEP_CHARACTERS
			);
			// Without the caps this page took about 30 seconds on a laptop; with them about 0.2. The limit
			// leaves room for GitHub's two-core machine, which has run such work up to 14 times slower.
			expect(took).toBeLessThan(10_000);
		} finally {
			await own.close();
		}
	});

	it('TSK-A65361 marks an owner edit as that on every page it fills', async () => {
		const own = await openLocal('memory://');
		try {
			await seedDemo(own.db, NOW);
			await seedDemoAccount(own.db, NOW);
			const [owner] = await own.db
				.select({ id: account.id })
				.from(account)
				.where(eq(account.email, DEMO_ACCOUNT.email));
			const [holiday] = await own.db
				.select({ organizationId: document.organizationId })
				.from(document)
				.where(eq(document.id, HOLIDAY));
			// More entries than one page reads, after the mark an owner edit writes first.
			const by = {
				documentId: HOLIDAY,
				organizationId: holiday!.organizationId!,
				actorLabel: 'Member 1',
				viaAgent: false,
				at: new Date(NOW.getTime() + HOUR),
				reason: 'Rewritten'
			};
			await record(
				own.db,
				[
					{ ...by, type: OWNER_EDITED },
					...Array.from({ length: 3_000 }, (_, k) => ({
						...by,
						sectionId: randomUUID(),
						type: 'section.edited',
						before: `${k}. Old`,
						after: `${k}. New`
					}))
				],
				() => Promise.resolve()
			);
			const first = (await documentHistory(own.db, owner!.id, HOLIDAY))!;
			expect(first.entries[0]).toMatchObject({ reason: 'Rewritten', asOwner: true });
			const second = (await documentHistory(own.db, owner!.id, HOLIDAY, { older: first.older }))!;
			expect(second.entries.map((e) => [e.reason, e.asOwner])).toEqual([
				['Rewritten', true],
				[null, false]
			]);
		} finally {
			await own.close();
		}
	});

	it('reads the words of only the actions it shows, however many large ones the log holds', async () => {
		const own = await openLocal('memory://');
		try {
			await seedDemo(own.db, NOW);
			await seedDemoAccount(own.db, NOW);
			const [owner] = await own.db
				.select({ id: account.id })
				.from(account)
				.where(eq(account.email, DEMO_ACCOUNT.email));
			const [holiday] = await own.db
				.select({ organizationId: document.organizationId })
				.from(document)
				.where(eq(document.id, HOLIDAY));
			// Large steps of text that packs small on disk, so many of them fit in little room: reading
			// all their words on every page view would cost seconds.
			const [activity] = await own.db
				.select({ organizationId: document.organizationId })
				.from(document)
				.where(eq(document.id, ACTIVITY_DOCUMENT.id));
			const big = 'Ask the manager first. '.repeat(4_000);
			const actions = 400;
			const add = async (documentId: string, organizationId: string, to: number) => {
				for (let a = 0; a < to; a++)
					await record(
						own.db,
						[
							{
								documentId,
								organizationId,
								sectionId: randomUUID(),
								type: 'section.edited',
								actorLabel: 'Member 3',
								viaAgent: false,
								at: new Date(NOW.getTime() + (a + 1) * HOUR),
								before: `${a}. ${big}`,
								after: `${a}. ${big}Then HR.`,
								reason: `Big ${a}`
							}
						],
						() => Promise.resolve()
					);
			};
			// The same kind of page, on one document with a page of large actions in its log and on
			// another with 400. Each is timed in turn, the quickest of five kept, so a busy moment on the
			// machine (the push runs every test file at once) slows both and never only one.
			await add(ACTIVITY_DOCUMENT.id, activity!.organizationId!, HISTORY_PAGE);
			await add(HOLIDAY, holiday!.organizationId!, actions);
			const view = async (documentId: string) => {
				const started = performance.now();
				const page = (await documentHistory(own.db, owner!.id, documentId))!;
				return { page, ms: performance.now() - started };
			};
			let few = await view(ACTIVITY_DOCUMENT.id);
			let many = await view(HOLIDAY);
			for (let i = 1; i < 5; i++) {
				const f = await view(ACTIVITY_DOCUMENT.id);
				if (f.ms < few.ms) few = f;
				const m = await view(HOLIDAY);
				if (m.ms < many.ms) many = m;
			}
			expect(few.page.entries[0]).toMatchObject({ reason: `Big ${HISTORY_PAGE - 1}` });
			expect(many.page.entries).toHaveLength(HISTORY_PAGE);
			expect(many.page.entries[0]).toMatchObject({
				reason: `Big ${actions - 1}`,
				title: 'Changed 1 step'
			});
			expect(many.page.older).toBe(actions - HISTORY_PAGE + 6);
			// Reading only what it shows, the page costs about the same with 20 or 400 (39 and 43 ms on a
			// laptop). Checking the words of the whole log, as it once did, made it ten times slower with
			// 400 (34 and 384 ms).
			expect(many.ms).toBeLessThan(3 * few.ms);
		} finally {
			await own.close();
		}
	});
});

describe('TSK-C47CB4 the checker in History', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit } = shops(db);

	/** A team with no gate, so an editor's change is official at once ("direct"). */
	const direct = async () => {
		const s = await shop(['Editor'], { gated: false });
		const editor = s.people[0]!;
		const when = at(2);
		expect(
			await submit(s, editor, TEXT.replace('Open', 'Open up'), 'Clearer.', when)
		).toMatchObject({
			ok: true
		});
		// Submitting queues its own check; these tests choose the entries they want.
		await db().delete(checkEntry).where(eq(checkEntry.documentId, s.id));
		return { s, editor, when };
	};
	const checked = (s: Shop, when: Date, over: Partial<typeof checkEntry.$inferInsert> = {}) =>
		db()
			.insert(checkEntry)
			.values({
				kind: 'check',
				documentId: s.id,
				organizationId: s.orgId,
				status: 'waiting',
				notBefore: when,
				enqueuedAt: when,
				...over
			})
			.returning();

	it('says where a direct change stands with the checker, only when it is asked to', async () => {
		const { s, when } = await direct();
		const first = async (checker?: 'off' | 'practice' | 'claude') =>
			(await documentHistory(db(), s.owner, s.id, { checker }))!.entries[0]!;
		// No entry of the checker for it: nothing to say, whichever checker is in use.
		expect((await first('claude')).check).toBeNull();
		await checked(s, when);
		expect(await first()).toMatchObject({ title: 'Changed 1 step', check: null });
		expect((await first('claude')).check).toBe('Not checked for clashes yet');
		expect((await first('off')).check).toBe('The clash checker is off');
		await db().update(checkEntry).set({ status: 'taken' }).where(eq(checkEntry.documentId, s.id));
		expect((await first('claude')).check).toBe('Checking');
		await db()
			.update(checkEntry)
			.set({ status: 'done', checker: 'practice', finishedAt: when })
			.where(eq(checkEntry.documentId, s.id));
		expect((await first('practice')).check).toBe('Checked by the practice checker');
		await db().update(checkEntry).set({ checker: 'claude' }).where(eq(checkEntry.documentId, s.id));
		expect((await first('claude')).check).toBe('Checked for clashes');
	});

	it('TSK-78C2C6 says why a direct change was never checked, once its check ended for good', async () => {
		const { s, when } = await direct();
		const first = async () =>
			(await documentHistory(db(), s.owner, s.id, { checker: 'claude' }))!.entries[0]!;
		await checked(s, when);
		const ended = (error: string) =>
			db()
				.update(checkEntry)
				.set({ status: 'failed', error, finishedAt: when })
				.where(eq(checkEntry.documentId, s.id));
		await ended('too_large');
		expect((await first()).check).toBe(STATUS.tooLarge);
		await ended('answer_unusable');
		expect((await first()).check).toBe(STATUS.unusable);
		// Any other failure says what it said before.
		await ended('checker_failed');
		expect((await first()).check).toBe('Not checked for clashes yet');
	});

	it('says nothing about the creation, and a moved step is looked up like any direct change', async () => {
		const { s, editor, when } = await direct();
		await checked(s, when);
		const moved = at(3);
		const done = await submit(
			s,
			editor,
			'1. Count the till\n2. Open up the shop\n3. Lock the door\n',
			'Order.',
			moved
		);
		expect(done.ok).toBe(true);
		await db()
			.delete(checkEntry)
			.where(and(eq(checkEntry.documentId, s.id), eq(checkEntry.enqueuedAt, moved)));
		await checked(s, moved);
		const { entries } = (await documentHistory(db(), s.owner, s.id, { checker: 'claude' }))!;
		expect(entries.map((e) => e.check)).toEqual([
			'Not checked for clashes yet',
			'Not checked for clashes yet',
			null
		]);
		expect(entries.at(-1)!.title).toBe('Created it');
	});

	it('gives an agreed change no status of the owner edit made at the same instant', async () => {
		const s = await shop(['Editor']);
		const editor = s.people[0]!;
		expect(
			await submit(s, editor, TEXT.replace('Open', 'Open up'), 'Clearer.', at(0))
		).toMatchObject({
			waiting: true
		});
		await advanceDocument(db(), s.id, at(100));
		// The moment the agreed change became official, and the moment the document was created.
		const moment = async (type: string) =>
			(
				await db()
					.select({ at: event.at })
					.from(event)
					.where(and(eq(event.documentId, s.id), eq(event.type, type)))
			)[0]!.at;
		const later = await moment('change.agreed');
		const created = await moment('document.created');
		const edited = await ownerEdit(
			db(),
			s.owner,
			s.id,
			{ text: TEXT.replace('Open', 'Open up').replace('Lock', 'Bolt'), baseVersion: 2 },
			later
		);
		expect(edited.ok).toBe(true);
		await db().delete(checkEntry).where(eq(checkEntry.documentId, s.id));
		// Entries with no change behind them at both moments: the owner's edit (same instant as the agreed
		// change) and the creation. Neither may be shown on the other entries.
		await checked(s, later);
		await checked(s, created);
		const { entries } = (await documentHistory(db(), s.owner, s.id, { checker: 'claude' }))!;
		// Newest first: the owner's edit, the agreed change, the creation. Only the direct one has a status.
		expect(entries.map((e) => e.title)).toEqual(['Changed 1 step', 'Changed 1 step', 'Created it']);
		expect(entries.map((e) => [e.asOwner, e.check])).toEqual([
			[true, 'Not checked for clashes yet'],
			[false, null],
			[false, null]
		]);
	});

	it('shows "not a clash" with its title and reason, and keeps the rest of the checker quiet', async () => {
		const { s, editor, when } = await direct();
		const label = (await labelsOf(db(), s.orgId, [editor])).get(editor)!;
		const said = at(3);
		const row = (type: string, reason: string | null = null) => ({
			documentId: s.id,
			organizationId: s.orgId,
			type,
			actorLabel: label,
			viaAgent: false,
			at: said,
			reason
		});
		await record(
			db(),
			[
				{ ...row('clash.asked'), actorLabel: 'Kairan clash checker' },
				{ ...row('clash.found'), actorLabel: 'Kairan clash checker' },
				{ ...row(CLASH_NOT_A_CLASH, 'These are two different tills.') }
			],
			async () => {}
		);
		await record(
			db(),
			[
				{ ...row('suggestion.ignored'), at: at(4) },
				{ ...row('change.checked'), at: at(4) }
			],
			async () => {}
		);
		const { entries } = (await documentHistory(db(), s.owner, s.id))!;
		expect(entries.map((e) => e.title)).toEqual([
			'Said a clash the checker found was not one',
			'Changed 1 step',
			'Created it'
		]);
		expect(entries[0]).toMatchObject({
			reason: 'These are two different tills.',
			steps: [],
			you: false
		});
		expect(when.getTime()).toBeLessThan(said.getTime());
	});

	it('says "practice" in the title when the practice checker found the clash', async () => {
		const { s, editor } = await direct();
		const label = (await labelsOf(db(), s.orgId, [editor])).get(editor)!;
		const said = (before: string, reason: string, when: Date) =>
			record(
				db(),
				[
					{
						documentId: s.id,
						organizationId: s.orgId,
						type: CLASH_NOT_A_CLASH,
						actorLabel: label,
						viaAgent: false,
						at: when,
						before,
						reason
					}
				],
				async () => {}
			);
		await said(CLAUDE_CHECKER_LABEL, 'Two tills.', at(5));
		await said(PRACTICE_CHECKER_LABEL, 'Two doors.', at(6));
		const { entries } = (await documentHistory(db(), s.owner, s.id))!;
		expect(entries.slice(0, 2).map((e) => [e.title, e.reason])).toEqual([
			['Said a clash the practice checker found was not one', 'Two doors.'],
			['Said a clash the checker found was not one', 'Two tills.']
		]);
	});
});

describe('TSK-6A5C61 work done through an assistant in History', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, say, only } = shops(db);

	it("names the key to every reader and shows the person's own words only to that person", async () => {
		const s = await shop(['Editor', 'Editor'], { gated: false });
		const [ana, ben] = s.people as [string, string];
		const label = (await labelsOf(db(), s.orgId, [ana])).get(ana)!;
		const words = 'Yes, please send that change in.';
		await actingThrough(
			{
				accountId: ana,
				organizationId: s.orgId,
				label,
				tokenId: 'key-1',
				tokenName: 'Laptop helper'
			},
			() =>
				withEvidence(words, async () => {
					expect(
						await submit(s, ana, TEXT.replace('Open', 'Open up'), 'Clearer.', at(2))
					).toMatchObject({ ok: true });
				})
		);
		const newest = async (viewer: string) =>
			(await documentHistory(db(), viewer, s.id))!.entries.find((e) => e.reason === 'Clearer.')!;

		const mine = await newest(ana);
		expect(mine).toMatchObject({
			viaAgent: true,
			agentName: 'Laptop helper',
			you: true,
			evidence: words
		});
		for (const viewer of [ben, s.owner]) {
			const seen = await newest(viewer);
			expect(seen).toMatchObject({ viaAgent: true, agentName: 'Laptop helper', evidence: null });
			expect(JSON.stringify(seen)).not.toContain(words);
		}
		// What nobody did through a key says nothing of one.
		const created = (await documentHistory(db(), ana, s.id))!.entries.at(-1)!;
		expect(created).toMatchObject({ viaAgent: false, agentName: null, evidence: null });
	});

	it('marks an answer given through an assistant for every reader, with the words only for the one who said them', async () => {
		const s = await shop(['Editor', 'Approver', 'Viewer']);
		const [author, approver, viewer] = s.people as [string, string, string];
		await submit(s, author, TEXT.replace('Open', 'Open up'), 'Clearer.', at(2));
		const label = (await labelsOf(db(), s.orgId, [approver])).get(approver)!;
		const words = 'Yes, agree to that change for me.';
		await actingThrough(
			{
				accountId: approver,
				organizationId: s.orgId,
				label,
				tokenId: 'key-2',
				tokenName: 'Phone helper'
			},
			() => withEvidence(words, () => say(s, approver, 'agree', at(3)))
		);
		// Its time is up: the change is agreed, and History tells what each person said.
		await advanceDocument(db(), s.id, at(60));
		const answersFor = async (viewerId: string) =>
			(await documentHistory(db(), viewerId, s.id))!.entries.flatMap((e) => e.answers ?? []);
		const mine = await answersFor(approver);
		expect(mine.find((a) => a.you)).toMatchObject({
			answer: 'agree',
			agentName: 'Phone helper',
			evidence: words
		});
		for (const reader of [author, viewer, s.owner]) {
			const seen = await answersFor(reader);
			const given = seen.find((a) => a.answer === 'agree' && a.agentName);
			expect(given).toMatchObject({ agentName: 'Phone helper', you: false });
			expect(JSON.stringify(seen)).not.toContain(words);
		}
	});

	it("never gives a removed member's label to someone new, so words kept for one label stay theirs", async () => {
		const s = await shop(['Editor', 'Editor']);
		const [gone] = s.people as [string, string];
		const before = (await labelsOf(db(), s.orgId, [gone])).get(gone)!;
		expect(await removeMember(db(), s.owner, gone, at(5))).toMatchObject({ ok: true });
		const [made] = await db()
			.insert(account)
			.values({ email: `late-${randomUUID()}@example.com`, passwordHash: 'none', createdAt: at(5) })
			.returning({ id: account.id });
		const role = (await teamOverview(db(), s.owner, at(5)))!.roles.find(
			(r) => r.name === 'Editor'
		)!;
		const link = await createInvite(db(), s.owner, role.id, at(5));
		if (!link.ok) throw new Error(link.problem);
		expect(await joinWithInvite(db(), made!.id, link.token, at(5))).toMatchObject({ ok: true });
		const after = (await labelsOf(db(), s.orgId, [made!.id])).get(made!.id)!;
		expect(after).not.toBe(before);
	});

	it('keeps the mark of the assistant that sent a gated change in once another person agrees to it', async () => {
		const s = await shop(['Editor', 'Approver', 'Viewer']);
		const [author, approver, viewer] = s.people as [string, string, string];
		const label = (await labelsOf(db(), s.orgId, [author])).get(author)!;
		const words = 'Yes, send in the clearer wording for me.';
		await actingThrough(
			{ accountId: author, organizationId: s.orgId, label, tokenId: 'key-3', tokenName: 'Ben key' },
			() =>
				withEvidence(words, () =>
					submit(s, author, TEXT.replace('Open', 'Open up'), 'Clearer.', at(2))
				)
		);
		// The approver agrees the web way: the steps are applied inside that request, with no mark of their own.
		await say(s, approver, 'agree', at(3));
		await advanceDocument(db(), s.id, at(60));
		const agreed = async (who: string) =>
			(await documentHistory(db(), who, s.id))!.entries.find((e) => e.title === 'Changed 1 step')!;
		expect(await agreed(author)).toMatchObject({
			viaAgent: true,
			agentName: 'Ben key',
			evidence: words
		});
		for (const reader of [approver, viewer, s.owner]) {
			const seen = await agreed(reader);
			expect(seen).toMatchObject({ viaAgent: true, agentName: 'Ben key', evidence: null });
			expect(JSON.stringify(seen)).not.toContain(words);
		}
	});

	it('shows no mark on a gated change sent in on the web and then agreed', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [author, approver] = s.people as [string, string];
		await submit(s, author, TEXT.replace('Open', 'Open up'), 'Clearer.', at(2));
		await actingThrough(
			{
				accountId: approver,
				organizationId: s.orgId,
				label: (await labelsOf(db(), s.orgId, [approver])).get(approver)!,
				tokenId: 'key-4',
				tokenName: 'Ana key'
			},
			() => say(s, approver, 'agree', at(3))
		);
		await advanceDocument(db(), s.id, at(60));
		const entry = (await documentHistory(db(), author, s.id))!.entries.find(
			(e) => e.title === 'Changed 1 step'
		)!;
		// Ana's key agreed, but the change was not sent in through a key: no mark is borrowed from her request.
		expect(entry).toMatchObject({ viaAgent: false, agentName: null, evidence: null });
	});

	/** Entries written beside a change, by the same or another person, as the services write them. */
	const beside = (
		s: { id: string; orgId: string },
		change: { id: string },
		label: string,
		type: string,
		when: Date,
		agentName: string | null = null,
		evidence: string | null = null
	) =>
		record(
			db(),
			[
				{
					documentId: s.id,
					organizationId: s.orgId,
					type,
					actorLabel: label,
					submissionId: change.id,
					viaAgent: agentName !== null,
					agentName,
					evidence,
					at: when
				}
			],
			async () => {}
		);
	const sentThroughKey = async (revisedBy: 'key' | 'hand' | null, firstByKey: boolean) => {
		const s = await shop(['Editor', 'Approver', 'Editor']);
		const [author, approver, other] = s.people as [string, string, string];
		const labels = await labelsOf(db(), s.orgId, [author, other]);
		const mine = labels.get(author)!;
		const act = (fn: () => Promise<unknown>) =>
			actingThrough(
				{
					accountId: author,
					organizationId: s.orgId,
					label: mine,
					tokenId: 'k',
					tokenName: 'Ben key'
				},
				() => withEvidence('Yes, send that in for me.', fn)
			);
		const send = () => submit(s, author, TEXT.replace('Open', 'Open up'), 'Clearer.', at(2));
		if (firstByKey) await act(send);
		else await send();
		const change = await only(s);
		if (revisedBy === 'key')
			await beside(
				s,
				change,
				mine,
				'change.revised',
				at(2.5),
				'Ben key',
				'Yes, send that in for me.'
			);
		if (revisedBy === 'hand') await beside(s, change, mine, 'change.revised', at(2.5));
		await say(s, approver, 'agree', at(3));
		await advanceDocument(db(), s.id, at(60));
		return { s, author, other, change, labels };
	};
	const agreedEntry = async (s: { id: string }, who: string) =>
		(await documentHistory(db(), who, s.id))!.entries.find((e) => e.title === 'Changed 1 step')!;

	it("never lends the sending assistant's mark to another member's entry about the same change", async () => {
		const { s, author, other, change, labels } = await sentThroughKey(null, true);
		await beside(s, change, labels.get(other)!, 'clash.accepted', at(70));
		const { entries } = (await documentHistory(db(), author, s.id))!;
		const theirs = entries.find((e) => e.title === 'Accepted another version of a step')!;
		expect(theirs).toMatchObject({ viaAgent: false, agentName: null, evidence: null });
		expect(await agreedEntry(s, author)).toMatchObject({ viaAgent: true, agentName: 'Ben key' });
		// Theirs is the newer entry, and the agreed one still keeps its mark.
		expect(entries.map((e) => e.title).indexOf(theirs.title)).toBeLessThan(
			entries.map((e) => e.title).indexOf('Changed 1 step')
		);
	});

	for (const decision of ['not a clash', 'accept theirs'] as const)
		it(`keeps the mark off the author's own decision by hand on a clash found with their key's change: ${decision}`, async () => {
			const s = await shop(['Editor', 'Approver']);
			const [author, approver] = s.people as [string, string];
			const label = (await labelsOf(db(), s.orgId, [author])).get(author)!;
			// Two steps, so accepting the other version of one still leaves a change to agree to.
			await actingThrough(
				{ accountId: author, organizationId: s.orgId, label, tokenId: 'k', tokenName: 'Ben key' },
				() =>
					withEvidence('Yes, send that in for me.', () =>
						submit(
							s,
							author,
							TEXT.replace('Open', 'Open up').replace('Count the till', 'Count the till twice'),
							'Clearer.',
							at(2)
						)
					)
			);
			const change = await only(s);
			const step = (
				await db().select().from(submissionStep).where(eq(submissionStep.submissionId, change.id))
			).find((x) => (x.after ?? '').includes('twice'))!;
			const lock = (await sectionsOf(db(), s.id)).find((x) => x.text.includes('Lock the door'))!;
			const [check] = await db()
				.insert(checkEntry)
				.values({
					kind: 'check',
					documentId: s.id,
					organizationId: s.orgId,
					submissionId: change.id,
					status: 'done',
					notBefore: at(2),
					enqueuedAt: at(2)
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
					sectionId: step.sectionId,
					text: step.after!,
					quote: 'Count the till twice',
					otherSubmissionId: null,
					otherSectionId: lock.id,
					otherText: lock.text,
					otherQuote: 'Lock the door',
					why: 'They disagree.',
					status: 'open'
				})
				.returning();
			await db()
				.insert(foundClashSide)
				.values([{ clashId: f!.id, accountId: author, role: 'change' }]);
			const c = (await documentPending(db(), author, s.id, { now: at(2.5) }))!.clashes.find(
				(x) => x.found
			)!;
			const input = { clashId: c.id, seen: c.seen };
			// Ben decides on the web, by hand.
			const done =
				decision === 'not a clash'
					? await notAClash(db(), author, s.id, { ...input, reason: 'Different things.' }, at(2.5))
					: await acceptFound(db(), author, s.id, input, at(2.5));
			expect(done).toMatchObject({ ok: true });
			await say(s, approver, 'agree', at(3));
			await advanceDocument(db(), s.id, at(60));
			const { entries } = (await documentHistory(db(), author, s.id))!;
			const byHand = entries.find((e) =>
				decision === 'not a clash'
					? /was not one$/.test(e.title)
					: e.title === 'Accepted another version of a step'
			)!;
			expect(byHand).toMatchObject({ viaAgent: false, agentName: null, evidence: null });
			expect(entries.find((e) => e.title.startsWith('Changed '))).toMatchObject({
				viaAgent: true,
				agentName: 'Ben key'
			});
		});

	it('lets the newest sending entry decide: revised by hand loses the mark, revised through the key gains it', async () => {
		const byHand = await sentThroughKey('hand', true);
		expect(await agreedEntry(byHand.s, byHand.author)).toMatchObject({
			viaAgent: false,
			agentName: null
		});
		const byKey = await sentThroughKey('key', false);
		expect(await agreedEntry(byKey.s, byKey.author)).toMatchObject({
			viaAgent: true,
			agentName: 'Ben key'
		});
	});
});
