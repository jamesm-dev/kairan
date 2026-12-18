import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DiffLine } from '#lib/documents/diff.ts';
import { ACTIVITY_DOCUMENT, DEMO_ACCOUNT, seedDemoAccount } from '#lib/server/accounts/demo.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { record } from '#lib/server/db/record.ts';
import { account, document } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { seedDemo } from './demo.ts';
import { OWNER_EDITED } from '#lib/server/editor/owner.ts';
import { removeMember } from '#lib/server/team/index.ts';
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
