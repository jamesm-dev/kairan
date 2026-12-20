import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Permission } from '#lib/permissions.ts';
import { permissionsOn } from '#lib/server/access/index.ts';
import { setDocumentPlacement } from '#lib/server/access/manage.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { department, event, organization } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { documentHistory, STEP_CHARACTERS, STEPS_SHOWN } from '#lib/server/documents/history.ts';
import { setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { saveDraft } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { createDepartment, NOT_FOUND, NOT_OWNER, setGate } from '#lib/server/team/index.ts';
import { advanceDocument, openAsDraft, setRounds, takeBack } from './index.ts';
import { documentPending, PENDING_SHOWN, waitingFor } from './pending.ts';
import { at, shops, T0, TEXT } from './shop.fixture.ts';

const COUNTED = TEXT.replace('Count the till', 'Count the till twice');
const WHY = 'It was wrong on Friday.';

describe('Pending beside a document, and what waits for each person', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes, only, say } = shops(db);
	const pending = async (viewer: string, id: string) => (await documentPending(db(), viewer, id))!;

	it('takes the permissions the page already worked out, and still refuses without doc:read', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [author, approver] = s.people as [string, string];
		await submit(s, author, COUNTED, WHY, T0);
		const own = await documentPending(db(), approver, s.id, { now: at(1) });
		const known = await documentPending(db(), approver, s.id, {
			now: at(1),
			known: await permissionsOn(db(), approver, s.id)
		});
		expect(own).not.toBeNull();
		expect(known).toEqual(own);
		expect(
			await documentPending(db(), approver, s.id, {
				now: at(1),
				known: new Set<Permission>(['doc:edit', 'doc:approve'])
			})
		).toBeNull();
	});

	it('TSK-463F8B lists a waiting change with its author, reason, deadline, answers and comparison', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver', 'Viewer']);
		const [author, one, two, viewer] = s.people as [string, string, string, string];
		await submit(s, author, COUNTED, WHY, T0);
		await say(s, one, 'object', at(1), 'We count once.');

		const seen = await pending(two, s.id);
		expect(seen).toMatchObject({ count: 1, forYou: 1, back: [], manages: false });
		const [c] = seen.waiting;
		expect(c).toMatchObject({
			who: 'Member 2',
			you: false,
			wants: 'change 1 step',
			reason: WHY,
			at: T0,
			revised: null,
			goesOut: null,
			deadline: at(48),
			since: null,
			more: 0,
			yours: { answer: null, reason: null }
		});
		expect(c!.answers).toEqual([
			{ who: 'Member 3', you: false, answer: 'object', reason: 'We count once.' },
			{ who: 'Member 1', you: false, answer: 'silent', reason: null },
			{ who: 'Member 4', you: true, answer: 'silent', reason: null }
		]);
		expect(c!.standing).toEqual({ agree: 0, object: 1, silent: 2, total: 3, toSendBack: 2 });
		const changed = c!.steps[0]!.lines.map((l) => [
			l.kind,
			l.pieces.filter((p) => p.changed).map((p) => p.text.trim())
		]);
		expect(changed).toEqual([
			['removed', []],
			['added', ['twice']]
		]);

		// Who was asked answers; everyone else who reads it only looks.
		expect((await pending(one, s.id)).waiting[0]!.yours).toEqual({
			answer: 'object',
			reason: 'We count once.'
		});
		expect((await pending(one, s.id)).forYou).toBe(0);
		for (const id of [author, viewer])
			expect((await pending(id, s.id)).waiting[0]!.yours).toBeUndefined();
		expect((await pending(author, s.id)).waiting[0]!.you).toBe(true);
		// The owner sees emails, as everywhere.
		expect((await pending(s.owner, s.id)).waiting[0]!.who).toMatch(/@example\.com$/);
	});

	it('says when a change that waits for its round goes out', async () => {
		const s = await shop(['Editor', 'Approver']);
		await submit(s, s.people[0]!, COUNTED, WHY, T0);
		await submit(s, s.people[0]!, `${TEXT}4. Go home\n`, 'People stayed.', at(3));
		const { waiting } = await pending(s.people[1]!, s.id);
		expect(waiting.map((c) => [c.wants, c.goesOut, c.deadline])).toEqual([
			['change 1 step', null, at(48)],
			['add 1 step', at(24), null]
		]);
		expect(waiting[1]).toMatchObject({ answers: [], yours: undefined });
	});

	it('TSK-870788 shows why a change was revised', async () => {
		const s = await shop(['Editor', 'Approver']);
		const author = s.people[0]!;
		await submit(s, author, COUNTED, WHY, T0);
		await openAsDraft(db(), author, s.id, (await only(s)).id, at(1));
		await submit(
			s,
			author,
			COUNTED.replace('twice', 'three times'),
			'Twice was not enough.',
			at(2)
		);
		expect((await pending(s.people[1]!, s.id)).waiting).toMatchObject([
			{ reason: WHY, revised: { at: at(2), reason: 'Twice was not enough.' }, deadline: at(50) }
		]);
	});

	it('TSK-F9C04F marks a step the owner changed since, and one anyone else did, and nothing else', async () => {
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [one, two] = s.people as [string, string];
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		await submit(s, one, COUNTED, WHY, T0);
		await submit(s, two, TEXT.replace('Lock the door', 'Lock both doors'), 'There are two.', at(1));
		// The owner puts a step in front: every number moves, and no step they wait on has changed.
		await ownerEdit(
			db(),
			s.owner,
			s.id,
			{
				text: '1. Lights on\n2. Open the shop\n3. Count the till\n4. Lock the door\n',
				baseVersion: 1
			},
			at(2)
		);
		expect((await pending(one, s.id)).waiting.map((c) => c.since)).toEqual([null, null]);
		await ownerEdit(
			db(),
			s.owner,
			s.id,
			{
				text: '1. Lights on\n2. Open the shop\n3. Count the till and the slips\n4. Lock the door\n',
				baseVersion: 2
			},
			at(3)
		);
		const { waiting } = await pending(one, s.id);
		expect(waiting.map((c) => [c.since, c.steps.map((x) => x.since)])).toEqual([
			['owner', ['owner']],
			[null, [undefined]]
		]);
		// A change agreed to first marks the one behind it: one person wrote both on the same step. Two
		// people's would clash instead.
		await advanceDocument(db(), s.id, at(49));
		const now =
			'1. Lights on\n2. Open the shop\n3. Count the till and the slips\n4. Lock both doors\n';
		await submit(s, one, now.replace('Lights on', 'Lights on at 8'), 'Earlier.', at(50));
		await submit(s, one, now.replace('Lights on', 'All lights on'), 'All of them.', at(51));
		expect((await pending(one, s.id)).waiting.map((c) => c.since)).toEqual([null, null]);
		await advanceDocument(db(), s.id, at(98));
		expect((await pending(one, s.id)).waiting.map((c) => c.since)).toEqual(['other']);
	});

	it('TSK-707A42 never shows a private draft, nor anything to someone who cannot read the document', async () => {
		const s = await shop(['Editor', 'Approver', 'Viewer']);
		const [author, one, viewer] = s.people as [string, string, string];
		await saveDraft(db(), author, s.id, { text: 'My secret plan.\n', baseVersion: 1 }, T0);
		for (const id of [author, one, viewer, s.owner])
			expect(await pending(id, s.id)).toMatchObject({ count: 0, waiting: [], back: [] });
		await submit(s, one, COUNTED, WHY, at(1));
		const other = await shop([]);
		for (const id of [other.owner, 'not-an-id', '00000000-0000-4000-8000-000000000000'])
			expect(await documentPending(db(), id, s.id)).toBeNull();
		// Placed where they are not, it is gone for them, waiting changes included.
		const made = await createDepartment(
			db(),
			s.owner,
			{ name: 'Back office', roleId: await s.roleId('Approver') },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		await setDocumentPlacement(
			db(),
			s.owner,
			s.id,
			{ departmentIds: [made.departmentId], confirmed: true },
			at(2)
		);
		expect(await documentPending(db(), viewer, s.id)).toBeNull();
		expect((await waitingFor(db(), s.owner, at(3))).answer).toEqual([]);
	});

	it('shows a change that went back to its author alone', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver']);
		const [author, one, two] = s.people as [string, string, string];
		await submit(s, author, COUNTED, WHY, T0);
		for (const id of [one, two]) await say(s, id, 'object', at(1), 'We count once.');
		await advanceDocument(db(), s.id, at(48));
		const { back } = await pending(author, s.id);
		expect(back).toMatchObject([{ why: 'objected', reason: WHY, wants: 'change 1 step' }]);
		expect(back[0]!.answers.map((a) => [a.answer, a.reason])).toEqual([
			['object', 'We count once.'],
			['object', 'We count once.'],
			['silent', null]
		]);
		for (const id of [one, s.owner]) expect((await pending(id, s.id)).back).toEqual([]);
		expect(await waitingFor(db(), author, at(49))).toEqual({
			answer: [],
			settle: [],
			back: [{ id: s.id, title: 'Shop rules', changes: 1 }]
		});
	});

	it('TSK-FE30AE tells each person what waits for their answer, until they give it or its time is up', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver']);
		const [author, one, two] = s.people as [string, string, string];
		await submit(s, author, COUNTED, WHY, T0);
		const asked = { id: s.id, title: 'Shop rules', changes: 1, deadline: at(48) };
		expect((await waitingFor(db(), one, at(1))).answer).toEqual([asked]);
		await say(s, one, 'agree', at(1));
		expect((await waitingFor(db(), one, at(2))).answer).toEqual([]);
		expect((await waitingFor(db(), two, at(2))).answer).toEqual([asked]);
		expect((await waitingFor(db(), author, at(2))).answer).toEqual([]);
		expect((await waitingFor(db(), two, at(48))).answer).toEqual([]);
	});

	it('shows those waiting for the reader first, and never more than a page of them', async () => {
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [author, other, one] = s.people as [string, string, string];
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 168 }, T0);
		for (let i = 0; i < PENDING_SHOWN + 2; i++)
			await submit(s, i % 2 ? author : other, `${TEXT}4. Extra ${i}\n`, `Reason ${i}`, at(i / 10));
		await say(s, one, 'agree', at(3), '');
		const seen = await pending(one, s.id);
		expect(seen.count).toBe(PENDING_SHOWN + 2);
		expect(seen.forYou).toBe(PENDING_SHOWN + 1);
		expect(seen.waiting).toHaveLength(PENDING_SHOWN);
		expect(seen.waiting.every((c) => c.yours?.answer === null)).toBe(true);
		expect((await changes(s)).length).toBe(PENDING_SHOWN + 2);
	}, 20_000);

	it('shows one change whole, every step of it, when the list cuts it short', async () => {
		const s = await shop(['Editor', 'Approver', 'Viewer']);
		const [author, one, viewer] = s.people as [string, string, string];
		const long = `4. ${'Look around. '.repeat(STEP_CHARACTERS / 10)}The end\n`;
		const many = Array.from({ length: STEPS_SHOWN }, (_, i) => `${i + 5}. Extra ${i}\n`).join('');
		await submit(s, author, TEXT + long + many, WHY, T0);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		await submit(s, author, COUNTED, 'Another.', at(1));
		const [first, second] = await changes(s);

		const [listed] = (await pending(one, s.id)).waiting;
		expect(listed).toMatchObject({ id: first!.id, more: 1 });
		expect(listed!.steps).toHaveLength(STEPS_SHOWN);
		expect(listed!.steps[0]).toMatchObject({ partial: true });
		expect(JSON.stringify(listed!.steps[0])).not.toContain('The end');

		const whole = (await documentPending(db(), one, s.id, { only: first!.id }))!;
		expect(whole.waiting.map((c) => c.id)).toEqual([first!.id]);
		expect(whole).toMatchObject({ count: 2, forYou: 2 });
		const [all] = whole.waiting;
		expect(all).toMatchObject({ more: 0, yours: { answer: null } });
		expect(all!.steps).toHaveLength(STEPS_SHOWN + 1);
		expect(all!.steps.some((step) => step.partial)).toBe(false);
		expect(JSON.stringify(all!.steps[0])).toContain('The end');

		// One that went back is whole for its author, and for nobody else.
		await takeBack(db(), author, s.id, second!.id, at(2));
		const back = async (id: string) =>
			(await documentPending(db(), id, s.id, { only: second!.id }))!.back.map((c) => c.id);
		expect(await back(author)).toEqual([second!.id]);
		expect(await back(viewer)).toEqual([]);
		for (const only of ['', 'not-an-id', s.id])
			expect(await documentPending(db(), author, s.id, { only })).toMatchObject({
				waiting: [],
				back: []
			});
		const outsider = await shop([]);
		expect(await documentPending(db(), outsider.owner, s.id, { only: first!.id })).toBeNull();
	});

	it('lists a number that is part of the words, next to another change, and sends it back when it moved', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [author, one] = s.people as [string, string];
		const mix = '1.5 ml per litre\n\nOpen the shpo\n\n16. December is short\n';
		await ownerEdit(db(), s.owner, s.id, { text: mix, baseVersion: 1 }, T0);
		const draft = mix.replace('1.5', '9.5').replace('shpo', 'shop').replace('16.', '17.');
		await submit(s, author, draft, WHY, at(1));
		const seen = async () => (await pending(one, s.id)).waiting[0]!;
		expect(await seen()).toMatchObject({ wants: 'change 3 steps', renumbered: 0, since: null });
		expect((await seen()).steps[0]!.lines.map((l) => l.pieces.map((p) => p.text).join(''))).toEqual(
			['1.5 ml per litre', '9.5 ml per litre']
		);
		await ownerEdit(
			db(),
			s.owner,
			s.id,
			{ text: mix.replace('1.5', '3.5'), baseVersion: 2 },
			at(2)
		);
		expect((await seen()).since).toBe('owner');
		// Only the date, and by the owner too.
		const dated = mix.replace('16.', '18.');
		await ownerEdit(db(), s.owner, s.id, { text: dated, baseVersion: 3 }, at(3));
		expect((await seen()).steps.map((step) => step.since)).toEqual([undefined, undefined, 'owner']);
		await advanceDocument(db(), s.id, at(60));
		expect(await only(s)).toMatchObject({ status: 'back', backWhy: 'changed' });
		// History says what the owner changed, the number and nothing else.
		const [, both, edit] = (await documentHistory(db(), one, s.id))!.entries;
		expect(both).toMatchObject({ title: 'Changed 2 steps', asOwner: true });
		expect(edit).toMatchObject({ title: 'Changed 1 step', asOwner: true, renumbered: 0 });
		expect(edit!.steps[0]!.lines).toHaveLength(2);
	});

	it('says how many other steps a change only gives a new number', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [author, one] = s.people as [string, string];
		const first = '1. Put the lights on\n2. Open the shop\n3. Count the till\n4. Lock the door\n';
		await submit(s, author, first, WHY, T0);
		expect((await pending(one, s.id)).waiting[0]).toMatchObject({
			wants: 'add 1 step',
			renumbered: 3
		});
		// When that is all it does, those are its steps.
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, at(1));
		await submit(s, author, TEXT.replace('3. Lock', '7. Lock'), 'Counted on.', at(1));
		expect((await pending(one, s.id)).waiting[1]).toMatchObject({
			wants: 'change 1 step',
			renumbered: 0
		});
	});

	it('TSK-A9F569 History shows an agreed change with who objected and why, and who did not answer', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver', 'Approver']);
		const [author, one, two] = s.people as [string, string, string];
		await submit(s, author, COUNTED, WHY, T0);
		await say(s, one, 'object', at(1), 'We count once.');
		await say(s, two, 'agree', at(1));
		const before = (await documentHistory(db(), one, s.id))!.entries;
		expect(before.map((e) => e.title)).toEqual(['Created it']);
		await advanceDocument(db(), s.id, at(60));

		const { entries } = (await documentHistory(db(), one, s.id))!;
		expect(entries).toHaveLength(2);
		expect(entries[0]).toMatchObject({
			at: at(48),
			who: 'Member 2',
			title: 'Changed 1 step',
			reason: WHY,
			asOwner: false,
			answers: [
				{ who: 'Member 3', you: true, answer: 'object', reason: 'We count once.' },
				{ who: 'Member 4', you: false, answer: 'agree', reason: null },
				{ who: 'Member 1', you: false, answer: 'silent', reason: null },
				{ who: 'Member 5', you: false, answer: 'silent', reason: null }
			]
		});
		expect(entries[0]!.steps).toHaveLength(1);
		expect(entries[1]!.answers).toBeNull();
	});

	it('History says a change was sent back, and leaves out one its author took back', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver']);
		const [author, one, two] = s.people as [string, string, string];
		await submit(s, author, COUNTED, WHY, T0);
		await takeBack(db(), author, s.id, (await only(s)).id, at(1));
		await submit(s, author, COUNTED, WHY, at(30));
		for (const id of [one, two]) await say(s, id, 'object', at(31), 'We count once.');
		await advanceDocument(db(), s.id, at(80));
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 24 }, at(81));
		const { entries } = (await documentHistory(db(), one, s.id))!;
		expect(entries.map((e) => [e.title, e.notes])).toEqual([
			[
				'Changed how changes are agreed to',
				['From now on, each change goes out at once, with 24 hours to answer']
			],
			['Asked for a change that was sent back', ['More than half of the people asked objected.']],
			['Created it', []]
		]);
	});

	it('two changes of one person, agreed at the same moment for the same reason, stay two entries', async () => {
		const s = await shop(['Editor', 'Approver']);
		const author = s.people[0]!;
		await submit(s, author, COUNTED, WHY, T0);
		await submit(s, author, `${TEXT}4. Go home\n`, WHY, at(1));
		await submit(s, author, TEXT.replace('Open the shop', 'Open the shop at 9'), WHY, at(2));
		await advanceDocument(db(), s.id, at(24));
		await advanceDocument(db(), s.id, at(80));
		const { entries } = (await documentHistory(db(), author, s.id))!;
		expect(entries.map((e) => e.title)).toEqual([
			'Changed 1 step',
			'Added 1 step',
			'Changed 1 step',
			'Created it'
		]);
	});

	it('TSK-CB387D TSK-707A42 only the owner of the team switches its gates, and each switch is recorded', async () => {
		const s = await shop(['Approver'], { gated: false });
		const made = await createDepartment(
			db(),
			s.owner,
			{ name: 'Tills', roleId: await s.roleId('Approver') },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		const other = await shop([]);
		const here = { departmentId: made.departmentId, on: true };
		expect(await setGate(db(), s.people[0]!, here, at(1))).toEqual({
			ok: false,
			problem: NOT_OWNER
		});
		expect(await setGate(db(), other.owner, here, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await setGate(db(), s.owner, { departmentId: 'nope', on: true }, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await setGate(db(), s.owner, here, at(1))).toEqual({ ok: true });
		expect(await setGate(db(), s.owner, here, at(2))).toEqual({ ok: true });
		expect(await setGate(db(), s.owner, { departmentId: null, on: true }, at(3))).toEqual({
			ok: true
		});
		expect(await setGate(db(), s.owner, { departmentId: null, on: false }, at(4))).toEqual({
			ok: true
		});
		const [d] = await db()
			.select({ gated: department.gated })
			.from(department)
			.where(eq(department.id, made.departmentId));
		const [o] = await db()
			.select({ gated: organization.gated })
			.from(organization)
			.where(eq(organization.id, s.orgId));
		expect([d!.gated, o!.gated]).toEqual([true, false]);
		const rows = await db()
			.select({ who: event.actorLabel, at: event.at, before: event.before, after: event.after })
			.from(event)
			.where(and(eq(event.organizationId, s.orgId), eq(event.type, 'gate.switched')))
			.orderBy(asc(event.id));
		expect(rows).toEqual([
			{
				who: 'Member 1',
				at: at(1),
				before: 'Tills: changes are official at once',
				after: 'Tills: changes wait for agreement'
			},
			{
				who: 'Member 1',
				at: at(3),
				before: 'Documents open to the whole team: changes are official at once',
				after: 'Documents open to the whole team: changes wait for agreement'
			},
			{
				who: 'Member 1',
				at: at(4),
				before: 'Documents open to the whole team: changes wait for agreement',
				after: 'Documents open to the whole team: changes are official at once'
			}
		]);
	});

	it('counts a change that waits for the owner as waiting for the owner, not for an answer', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: false });
		const [author, owner] = s.people as [string, string];
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		expect(await setOwner(db(), s.owner, s.id, { ownerId: owner }, T0)).toEqual({ ok: true });
		expect(await setSignOff(db(), s.owner, s.id, { on: true }, T0)).toEqual({ ok: true });
		await submit(s, author, COUNTED, WHY, T0);
		// It waits for their decision: it counts for them, for nobody else, and is no answer.
		expect((await documentPending(db(), owner, s.id, { now: at(2) }))!.forYou).toBe(1);
		expect((await documentPending(db(), author, s.id, { now: at(2) }))!.forYou).toBe(0);
		expect((await documentPending(db(), s.owner, s.id, { now: at(2) }))!.forYou).toBe(0);
		expect((await waitingFor(db(), owner, at(2))).answer).toEqual([]);
	});
});
