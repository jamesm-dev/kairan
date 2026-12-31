import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setDocumentPlacement } from '#lib/server/access/manage.ts';
import { openLocal } from '#lib/server/db/local.ts';
import {
	account,
	department,
	draft,
	event,
	membership,
	organization,
	submissionAnswer,
	submissionStep
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { openEditor, saveDraft } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { tick } from '#lib/server/jobs/jobs.ts';
import {
	addToDepartment,
	createDepartment,
	NOT_FOUND,
	NOT_OWNER,
	removeFromDepartment,
	removeMember,
	setMemberRole
} from '#lib/server/team/index.ts';
import {
	advanceAll,
	advanceDocument,
	answerChange,
	catchUp,
	catchUpTeam,
	gateOf,
	letGo,
	MAX_OPEN_CHANGES,
	openAsDraft,
	setRounds,
	takeBack
} from './index.ts';
import { at, shops, T0, TEXT } from './shop.fixture.ts';

describe('Approval Rounds: waiting for agreement, with a controlled clock', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const { shop, textOf, versionOf, submit, changes, only, say, log } = shops(db);
	const COUNTED = TEXT.replace('Count the till', 'Count the till twice');

	it('TSK-CB387D is off until switched on: a submitted change is official at once', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: false });
		expect(await submit(s, s.people[0]!, COUNTED, 'It was wrong on Friday.', T0)).toEqual({
			ok: true,
			version: 2
		});
		expect(await textOf(s)).toBe(COUNTED);
		expect(await changes(s)).toHaveLength(0);
	});

	it('TSK-CB387D gates a document in departments when any of them is, and an open one by the team', async () => {
		const s = await shop([]);
		expect((await gateOf(db(), s.id)).gated).toBe(true);
		const made: string[] = [];
		for (const name of ['One', 'Two']) {
			const d = await createDepartment(
				db(),
				s.owner,
				{ name, roleId: await s.roleId('Approver') },
				T0
			);
			if (!d.ok) throw new Error(d.problem);
			made.push(d.departmentId);
		}
		await setDocumentPlacement(db(), s.owner, s.id, { departmentIds: made, confirmed: true }, T0);
		// In departments, the team's own switch no longer speaks for it.
		expect((await gateOf(db(), s.id)).gated).toBe(false);
		await db().update(department).set({ gated: true }).where(eq(department.id, made[1]!));
		expect((await gateOf(db(), s.id)).gated).toBe(true);
	});

	it('TSK-27FC31 goes out at once on a quiet document, with 48 hours; the next ones wait a day and go together', async () => {
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [first, second] = s.people as [string, string];
		expect(await submit(s, first, COUNTED, 'It was wrong on Friday.', T0)).toEqual({
			ok: true,
			version: 1,
			waiting: true
		});
		expect(await textOf(s)).toBe(TEXT);
		expect(await only(s)).toMatchObject({ outAt: at(0), deadline: at(48), status: 'waiting' });
		expect(await openEditor(db(), first, s.id)).toMatchObject({ draft: null });

		await submit(s, second, `${TEXT}4. Go home\n`, 'People stayed.', at(3));
		await submit(s, first, TEXT.replace('Open the shop', 'Open the shop at 9'), 'Asked.', at(5));
		await advanceDocument(db(), s.id, at(23.9));
		expect((await changes(s)).map((c) => c.outAt)).toEqual([at(0), null, null]);
		await advanceDocument(db(), s.id, at(24));
		expect((await changes(s)).map((c) => [c.outAt, c.deadline])).toEqual([
			[at(0), at(48)],
			[at(24), at(72)],
			[at(24), at(72)]
		]);

		// They all touch other steps, so at their deadlines all three are in the text.
		await advanceDocument(db(), s.id, at(80));
		expect(await textOf(s)).toBe(
			'1. Open the shop at 9\n2. Count the till twice\n3. Lock the door\n4. Go home\n'
		);
		expect((await changes(s)).map((c) => c.status)).toEqual(['agreed', 'agreed', 'agreed']);
		expect(await versionOf(s.id)).toBe(4);
	});

	it('TSK-27FC31 the owner sets both times for one document, and nobody else does', async () => {
		const s = await shop(['Editor', 'Approver']);
		expect(
			await setRounds(db(), s.people[1]!, s.id, { everyHours: 0, answerHours: 24 }, T0)
		).toEqual({ ok: false, problem: NOT_OWNER });
		const other = await shop([]);
		expect(
			await setRounds(db(), other.owner, s.id, { everyHours: 0, answerHours: 24 }, T0)
		).toEqual({ ok: false, problem: NOT_FOUND });
		expect(
			await setRounds(db(), s.owner, s.id, { everyHours: 5, answerHours: 24 }, T0)
		).toMatchObject({ ok: false });
		await submit(s, s.people[0]!, COUNTED, 'First.', T0);
		await submit(s, s.people[0]!, `${TEXT}4. Go home\n`, 'Second.', at(1));
		// What was waiting for its round goes out now, under the new times.
		expect(await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 24 }, at(2))).toEqual(
			{ ok: true }
		);
		expect((await changes(s)).map((c) => c.deadline)).toEqual([at(48), at(26)]);
		const [row] = await db()
			.select({ before: event.before, after: event.after })
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'document.rounds')));
		expect(row).toEqual({
			before: 'changes go out at most once a day, with 48 hours to answer',
			after: 'each change goes out at once, with 24 hours to answer'
		});
	});

	it('TSK-7E49FD at the deadline silence is recorded as silence, and the change is official', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver']);
		await submit(s, s.people[0]!, COUNTED, 'It was wrong on Friday.', T0);
		expect(await say(s, s.people[1]!, 'agree', at(5))).toEqual({ ok: true });
		await advanceDocument(db(), s.id, at(47.99));
		expect((await only(s)).status).toBe('waiting');
		// Noticed two hours late, it still closed at its deadline.
		await advanceDocument(db(), s.id, at(50));
		const c = await only(s);
		expect(c).toMatchObject({ status: 'agreed', settledAt: at(50), text: null });
		expect(await textOf(s)).toBe(COUNTED);
		const entries = await log(s, c.id);
		expect(entries.map((e) => [e.type, e.who, e.at])).toEqual([
			['change.submitted', 'Member 2', at(0)],
			['change.out', 'Kairan', at(0)],
			['change.answered', 'Member 3', at(5)],
			['change.silent', expect.stringMatching(/^Member [14]$/), at(48)],
			['change.silent', expect.stringMatching(/^Member [14]$/), at(48)],
			['change.agreed', 'Member 2', at(48)],
			['section.edited', 'Member 2', at(48)]
		]);
		expect(entries.filter((e) => e.type === 'change.silent').map((e) => e.after)).toEqual([
			'no response, counted as agreeing',
			'no response, counted as agreeing'
		]);
		expect(entries.at(-1)).toMatchObject({
			before: '2. Count the till\n',
			after: '2. Count the till twice\n',
			reason: 'It was wrong on Friday.'
		});
	});

	it('TSK-CE07DF only those asked answer, an objection needs a reason, and an answer can change until it closes', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver', 'Viewer']);
		const [author, one, two, viewer] = s.people as [string, string, string, string];
		await submit(s, author, COUNTED, 'It was wrong on Friday.', T0);
		expect(await say(s, one, 'object', at(1), '  ')).toEqual({
			ok: false,
			problem: 'Say why you object.'
		});
		expect(await say(s, author, 'agree', at(1))).toEqual({
			ok: false,
			problem: 'You were not asked about this change.'
		});
		expect(await say(s, viewer, 'agree', at(1))).toMatchObject({ ok: false });
		const outsider = await shop([]);
		expect(await say(s, outsider.owner, 'agree', at(1))).toEqual({ ok: false, problem: NOT_FOUND });

		expect(await say(s, one, 'object', at(2), 'We count once.')).toEqual({ ok: true });
		expect(await say(s, one, 'object', at(2), 'We count once.')).toEqual({ ok: true });
		expect(await say(s, one, 'agree', at(3))).toEqual({ ok: true });
		const c = await only(s);
		expect(
			(await log(s, c.id))
				.filter((e) => e.type === 'change.answered')
				.map((e) => [e.before, e.after, e.reason])
		).toEqual([
			[null, 'object', 'We count once.'],
			['object', 'agree', null]
		]);
		await say(s, two, 'object', at(4), 'No.');
		// The owner approves here too, and was asked: the last one to answer closes it.
		expect((await only(s)).status).toBe('waiting');
		await say(s, s.owner, 'agree', at(5));
		expect(await only(s)).toMatchObject({ status: 'agreed', settledAt: at(5) });
		expect(
			await answerChange(
				db(),
				two,
				s.id,
				{ submissionId: c.id, revision: 1, answer: 'agree' },
				at(6)
			)
		).toMatchObject({
			ok: false,
			problem: expect.stringContaining('not waiting any more') as string
		});
	});

	it('TSK-D9FE79 more than half objecting sends it back; exactly half does not', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver', 'Approver']);
		const [author, one, two, three] = s.people as [string, string, string, string];
		await submit(s, author, COUNTED, 'It was wrong on Friday.', T0);
		await say(s, one, 'object', at(1));
		await say(s, two, 'object', at(1));
		await advanceDocument(db(), s.id, at(48));
		expect((await only(s)).status).toBe('agreed');

		await submit(s, author, TEXT, 'Back to once.', at(50));
		for (const id of [one, two, three]) await say(s, id, 'object', at(51), 'Twice is right.');
		await advanceDocument(db(), s.id, at(98));
		const c = await only(s);
		expect(c).toMatchObject({ status: 'back', backWhy: 'objected', text: TEXT });
		expect(await textOf(s)).toBe(COUNTED);
		expect((await log(s, c.id)).at(-1)).toMatchObject({
			type: 'change.back',
			after: 'objected',
			reason: 'Back to once.'
		});
	});

	it('TSK-8F9B55 a round closes on time with nobody on the site, and closing it twice changes nothing', async () => {
		const s = await shop(['Editor', 'Approver']);
		await submit(s, s.people[0]!, COUNTED, 'It was wrong on Friday.', T0);
		const run = (hours: number) =>
			tick(
				db(),
				() => Promise.resolve(),
				() => at(hours)
			);
		await run(47.75);
		expect((await only(s)).status).toBe('waiting');
		await run(48);
		expect((await only(s)).status).toBe('agreed');
		const before = await db().$count(event);
		await run(48.25);
		await Promise.all([advanceAll(db(), at(49)), advanceDocument(db(), s.id, at(49))]);
		expect(await db().$count(event)).toBe(before);
		expect(await versionOf(s.id)).toBe(2);
	});

	it('a page opened by someone who cannot read the document settles nothing on it', async () => {
		const s = await shop(['Editor', 'Approver']);
		await submit(s, s.people[0]!, COUNTED, 'It was wrong on Friday.', T0);
		const outsider = await shop([]);
		for (const who of [outsider.owner, undefined]) await catchUp(db(), who, s.id, at(48));
		expect((await only(s)).status).toBe('waiting');
		await catchUp(db(), s.people[1], s.id, at(48));
		expect((await only(s)).status).toBe('agreed');
	});

	it("a team zip first settles what is due on the team's documents, and nobody else's", async () => {
		const s = await shop(['Editor', 'Approver']);
		await submit(s, s.people[0]!, COUNTED, 'It was wrong on Friday.', T0);
		const outsider = await shop([]);
		for (const who of [outsider.owner, undefined]) await catchUpTeam(db(), who, at(48));
		expect((await only(s)).status).toBe('waiting');
		await catchUpTeam(db(), s.people[1], at(47));
		expect((await only(s)).status).toBe('waiting');
		await catchUpTeam(db(), s.people[1], at(48));
		expect((await only(s)).status).toBe('agreed');
	});

	it('TSK-8F9B55 two closers at once settle it once', async () => {
		const s = await shop(['Editor', 'Approver']);
		await submit(s, s.people[0]!, COUNTED, 'It was wrong on Friday.', T0);
		const done = await Promise.all(
			Array.from({ length: 5 }, () => advanceDocument(db(), s.id, at(48)))
		);
		expect(done.reduce((a, b) => a + b, 0)).toBe(1);
		const c = await only(s);
		expect((await log(s, c.id)).filter((e) => e.type === 'change.agreed')).toHaveLength(1);
	});

	it('is official at once when nobody else may approve', async () => {
		const s = await shop(['Editor']);
		// The owner is the only approver: their own change asks nobody.
		expect(await submit(s, s.owner, COUNTED, 'Mine.', T0)).toEqual({ ok: true, version: 2 });
		// Anyone else's asks them.
		expect(await submit(s, s.people[0]!, TEXT, 'Theirs.', at(1))).toMatchObject({ waiting: true });
	});

	it('counts only those who were asked and may still approve, and records who dropped out', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver', 'Approver']);
		const [author, one, two, three] = s.people as [string, string, string, string];
		await submit(s, author, COUNTED, 'It was wrong on Friday.', T0);
		const late = await s.join('Approver');
		expect(await say(s, late, 'object', at(1))).toEqual({
			ok: false,
			problem: 'You were not asked about this change.'
		});
		await say(s, one, 'object', at(1));
		await say(s, two, 'agree', at(1));
		expect(await setMemberRole(db(), s.owner, one, await s.roleId('Viewer'), at(2))).toEqual({
			ok: true
		});
		expect(await removeMember(db(), s.owner, three, at(2))).toEqual({ ok: true });
		await say(s, s.owner, 'agree', at(3));
		const c = await only(s);
		expect(c).toMatchObject({ status: 'agreed', settledAt: at(3) });
		expect(
			(await log(s, c.id)).filter((e) => e.type === 'change.left_out').map((e) => e.who)
		).toEqual(expect.arrayContaining(['Member 3', 'Member 5']));
		const left = await db()
			.select({ id: submissionAnswer.accountId })
			.from(submissionAnswer)
			.where(and(eq(submissionAnswer.submissionId, c.id), eq(submissionAnswer.leftOut, true)));
		expect(left.map((r) => r.id).sort()).toEqual([one, three].sort());
	});

	it('asks those who may approve now when nobody who was asked is left', async () => {
		const s = await shop(['Editor', 'Viewer', 'Viewer', 'Viewer'], { gated: false });
		const [author, one, two, three] = s.people as [string, string, string, string];
		const made = await createDepartment(
			db(),
			s.owner,
			{ name: 'Tills', roleId: await s.roleId('Approver') },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		const tills = made.departmentId;
		for (const id of [author, one]) await addToDepartment(db(), s.owner, tills, id, T0);
		const placed = { departmentIds: [tills], confirmed: true };
		await setDocumentPlacement(db(), s.owner, s.id, placed, T0);
		await db().update(department).set({ gated: true }).where(eq(department.id, tills));
		await submit(s, author, COUNTED, 'It was wrong on Friday.', T0);

		// The one person asked leaves the department, and two others join it.
		await removeFromDepartment(db(), s.owner, tills, one, at(10));
		for (const id of [two, three]) await addToDepartment(db(), s.owner, tills, id, at(10));
		await advanceDocument(db(), s.id, at(11));
		const c = await only(s);
		expect(c).toMatchObject({ status: 'waiting', outAt: at(0), deadline: at(59) });
		expect((await log(s, c.id)).map((e) => [e.type, e.who, e.at])).toEqual([
			['change.submitted', 'Member 2', at(0)],
			['change.out', 'Kairan', at(0)],
			['change.left_out', 'Member 3', at(11)],
			['change.out', 'Kairan', at(11)]
		]);
		expect(await advanceDocument(db(), s.id, at(58))).toBe(0);
		for (const id of [two, three]) expect(await say(s, id, 'object', at(58))).toEqual({ ok: true });
		expect(await only(s)).toMatchObject({ status: 'back', backWhy: 'objected' });

		// With nobody left to ask, it is official, as it is when nobody could be asked to begin with.
		await submit(s, author, COUNTED, 'Again.', at(60));
		for (const id of [two, three]) await removeFromDepartment(db(), s.owner, tills, id, at(61));
		await advanceDocument(db(), s.id, at(85));
		expect((await only(s)).status).toBe('agreed');
	});

	it('holds at most so many changes of one person, waiting or back with them', async () => {
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [one, two] = s.people as [string, string];
		const more = (n: number) => `${TEXT}4. Go home ${n}\n`;
		for (let n = 0; n < MAX_OPEN_CHANGES; n++)
			expect(await submit(s, one, more(n), 'One more.', at(n / 100))).toMatchObject({ ok: true });
		const full = {
			ok: false,
			problem: expect.stringContaining(`You have ${MAX_OPEN_CHANGES} changes`) as string
		};
		expect(await submit(s, one, more(99), 'One too many.', at(1))).toEqual(full);
		// What they typed is still their draft, and nobody else is held up.
		expect((await openEditor(db(), one, s.id))!.draft!.text).toBe(more(99));
		expect(await submit(s, two, more(98), 'Mine.', at(1))).toMatchObject({ waiting: true });

		const [first] = await changes(s);
		await takeBack(db(), one, s.id, first!.id, at(2));
		expect(await submit(s, one, more(99), 'One too many.', at(2))).toEqual(full);
		await letGo(db(), one, s.id, first!.id, at(2));
		expect(await submit(s, one, more(99), 'Now it fits.', at(2))).toMatchObject({ waiting: true });
	});

	it('a list that cannot count any further sends a change back, and never locks the document', async () => {
		const s = await shop(['Editor', 'Approver']);
		const author = s.people[0]!;
		const numbered = '999999998. Open the shop\n\n# Closing\n';
		const add = (step: string) => numbered.replace('shop\n', `shop\n999999999. ${step}\n`);
		await ownerEdit(db(), s.owner, s.id, { text: numbered, baseVersion: 1 }, T0);
		expect(await submit(s, author, add('Lights on'), 'It was dark.', at(1))).toMatchObject({
			waiting: true
		});
		const closing = add('Lock the door');
		expect(
			await ownerEdit(db(), s.owner, s.id, { text: closing, baseVersion: 2 }, at(2))
		).toMatchObject({ ok: true });

		await advanceDocument(db(), s.id, at(49));
		expect(await only(s)).toMatchObject({ status: 'back', backWhy: 'changed' });
		expect(await textOf(s)).toBe(closing);
		expect(await ownerEdit(db(), s.owner, s.id, { text: TEXT, baseVersion: 3 }, at(50))).toEqual({
			ok: true,
			version: 4
		});
	});

	it('TSK-8F9B55 a document that fails holds up neither the others nor the check, and the log says nothing of its text', async () => {
		const [broken, fine] = [await shop(['Editor', 'Approver']), await shop(['Editor', 'Approver'])];
		const secret = TEXT.replace('Count the till', 'The safe code is 4711');
		await submit(broken, broken.people[0]!, secret, 'Nobody knew it.', T0);
		await submit(fine, fine.people[0]!, COUNTED, 'It was wrong on Friday.', T0);
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await db().execute(
			sql`alter table kairan.section add constraint broken check (text not like '%4711%') not valid`
		);
		try {
			let checked = 0;
			const run = tick(
				db(),
				() => Promise.resolve(void checked++),
				() => at(400)
			);
			const error = await run.then(
				() => null,
				(e: unknown) => e as Error
			);
			expect(error?.message).toBe('Documents that could not be brought up to date: 1.');
			expect(error?.cause).toBeUndefined();
			expect(checked).toBe(1);
			expect((await only(fine)).status).toBe('agreed');
			expect((await only(broken)).status).toBe('waiting');
			await catchUp(db(), broken.owner, broken.id, at(401));
			// The two failures, and the scheduled run naming its failed part (jobs.ts).
			expect(logged).toHaveBeenCalledTimes(3);
			const lines = JSON.stringify(logged.mock.calls);
			expect(lines).toContain('violates check constraint');
			expect(lines).toContain("The scheduled run's rounds part failed.");
			expect(lines).not.toMatch(/4711|Nobody knew/);
		} finally {
			logged.mockRestore();
			await db().execute(sql`alter table kairan.section drop constraint broken`);
		}
		await advanceDocument(db(), broken.id, at(402));
		expect(await textOf(broken)).toBe(secret);
	});

	it('TSK-F9C04F never lands on a step the owner changed since: it goes back when its round closes', async () => {
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [one, two] = s.people as [string, string];
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		await submit(s, one, COUNTED, 'It was wrong on Friday.', T0);
		await submit(s, two, `${TEXT}4. Go home\n`, 'People stayed.', at(1));
		const owners = TEXT.replace('Count the till', 'Count the till and the card slips');
		const edited = await ownerEdit(db(), s.owner, s.id, { text: owners, baseVersion: 1 }, at(5));
		expect(edited).toEqual({ ok: true, version: 2 });
		// Official at once, past the gate, and both changes still wait exactly as they were.
		expect((await changes(s)).map((c) => [c.status, c.text])).toEqual([
			['waiting', COUNTED],
			['waiting', `${TEXT}4. Go home\n`]
		]);
		await advanceDocument(db(), s.id, at(49));
		expect((await changes(s)).map((c) => [c.status, c.backWhy])).toEqual([
			['back', 'changed'],
			['agreed', null]
		]);
		expect(await textOf(s)).toBe(`${owners}4. Go home\n`);
	});

	it('of one person’s two changes to one step, the first submitted counts and the other goes back', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [one, two] = [s.people[0]!, s.people[0]!];
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		await submit(s, one, COUNTED, 'It was wrong on Friday.', T0);
		await submit(s, two, TEXT.replace('Count the till', 'Count the till at 5'), 'Closing.', at(1));
		await advanceDocument(db(), s.id, at(49));
		expect((await changes(s)).map((c) => c.status)).toEqual(['agreed', 'back']);
		expect(await versionOf(s.id)).toBe(2);
	});

	it('TSK-870788 a revised change asks everyone again, from the start, and keeps why it was revised', async () => {
		const s = await shop(['Editor', 'Approver', 'Approver']);
		const [author, one, two] = s.people as [string, string, string];
		await submit(s, author, COUNTED, 'It was wrong on Friday.', T0);
		const first = await only(s);
		await say(s, one, 'object', at(1), 'Say by whom.');
		expect(await openAsDraft(db(), one, s.id, first.id, at(2))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await openAsDraft(db(), author, s.id, first.id, at(2))).toEqual({ ok: true });
		const mine = (await openEditor(db(), author, s.id))!;
		expect(mine.draft).toMatchObject({ text: COUNTED, baseVersion: 1 });

		const better = TEXT.replace('Count the till', 'Count the till twice, with a colleague');
		expect(await submit(s, author, better, 'Said by whom.', at(10))).toMatchObject({
			waiting: true
		});
		expect(await changes(s)).toHaveLength(1);
		expect(await only(s)).toMatchObject({
			id: first.id,
			revision: 2,
			reason: 'It was wrong on Friday.',
			revisionReason: 'Said by whom.',
			deadline: at(58),
			text: better
		});
		const answers = await db()
			.select({ answer: submissionAnswer.answer })
			.from(submissionAnswer)
			.where(eq(submissionAnswer.submissionId, first.id));
		expect(answers.map((a) => a.answer)).toEqual([null, null, null]);
		expect(await db().$count(submissionStep, eq(submissionStep.submissionId, first.id))).toBe(1);
		// Nobody answers a text they have not seen.
		expect(
			await answerChange(
				db(),
				two,
				s.id,
				{ submissionId: first.id, revision: 1, answer: 'agree' },
				at(11)
			)
		).toMatchObject({ ok: false, problem: expect.stringContaining('revised since') as string });
		await advanceDocument(db(), s.id, at(57));
		expect((await only(s)).status).toBe('waiting');
		await advanceDocument(db(), s.id, at(58));
		expect(await textOf(s)).toBe(better);
	});

	it('TSK-2DAB7D a change whose author is removed goes back to them at once, and is never official', async () => {
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [author, other, one] = s.people as [string, string, string];
		await submit(s, author, COUNTED, 'It was wrong on Friday.', T0);
		await say(s, one, 'agree', at(1));
		// One more of theirs waits for the next round, and so does someone else's.
		await submit(s, author, TEXT.replace('Lock the door', 'Lock both doors'), 'Two doors.', at(2));
		await submit(s, other, `${TEXT}4. Go home\n`, 'People stayed.', at(2.5));
		const first = (await changes(s))[0]!;

		expect(await removeMember(db(), s.owner, author, at(3))).toEqual({ ok: true });
		const all = await changes(s);
		const theirs = all.filter((c) => c.accountId === author);
		expect(theirs.map((c) => [c.status, c.backWhy, c.settledAt])).toEqual([
			['back', 'left', at(3)],
			['back', 'left', at(3)]
		]);
		// Kept for them, as any change that went back is.
		expect(theirs.map((c) => [c.text, c.handledAt])).toEqual([
			[COUNTED, null],
			[TEXT.replace('Lock the door', 'Lock both doors'), null]
		]);
		expect(all.find((c) => c.accountId === other)!.status).toBe('waiting');
		expect((await log(s, first.id)).at(-1)).toMatchObject({
			type: 'change.back',
			who: 'Member 2',
			at: at(3),
			after: 'left',
			reason: 'It was wrong on Friday.'
		});
		const history = await documentHistory(db(), s.owner, s.id);
		expect(JSON.stringify(history)).toContain('Its author left the team.');

		// Nobody is asked about it any more, and nothing of it is official, however long anyone waits.
		const asked = { submissionId: first.id, revision: 1, answer: 'object' as const, reason: 'No.' };
		expect(await answerChange(db(), one, s.id, asked, at(4))).toMatchObject({ ok: false });
		await advanceDocument(db(), s.id, at(24));
		await advanceDocument(db(), s.id, at(100));
		expect(await textOf(s)).toBe(`${TEXT}4. Go home\n`);
		expect((await changes(s)).map((c) => c.status)).toEqual(['back', 'back', 'agreed']);
	});

	it('TSK-2DAB7D a removal and a round closing at the same moment settle a change once', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [author] = s.people as [string];
		await submit(s, author, COUNTED, 'It was wrong on Friday.', T0);
		await Promise.all([
			removeMember(db(), s.owner, author, at(48)),
			advanceDocument(db(), s.id, at(48)),
			advanceAll(db(), at(48))
		]);
		const c = await only(s);
		const outcomes = (await log(s, c.id)).filter(
			(e) => e.type === 'change.agreed' || e.type === 'change.back'
		);
		expect(outcomes).toEqual([
			expect.objectContaining({ type: c.status === 'agreed' ? 'change.agreed' : 'change.back' })
		]);
	});

	it('TSK-2DAB7D one whose author left as it came in goes back when its round closes', async () => {
		const removed = await shop(['Editor', 'Approver']);
		const deleted = await shop(['Editor', 'Approver']);
		for (const s of [removed, deleted]) {
			await submit(s, s.people[0]!, COUNTED, 'It was wrong on Friday.', T0);
			// As if they left in the same moment, and leaving missed it.
			await db()
				.update(membership)
				.set({ removedAt: at(1) })
				.where(eq(membership.accountId, s.people[0]!));
		}
		await db()
			.update(account)
			.set({ deletedAt: at(1) })
			.where(eq(account.id, deleted.people[0]!));
		for (const s of [removed, deleted]) {
			await advanceDocument(db(), s.id, at(48));
			expect(await textOf(s)).toBe(TEXT);
		}
		expect(await only(removed)).toMatchObject({ status: 'back', backWhy: 'left', text: COUNTED });
		// A deleted account's goes, as its drafts did.
		expect(await only(deleted)).toMatchObject({
			status: 'back',
			backWhy: 'left',
			text: null,
			handledAt: at(48)
		});
	});

	it('the author takes a change back, starts again from it, or lets it go', async () => {
		const s = await shop(['Editor', 'Approver']);
		const [author, one] = s.people as [string, string];
		await submit(s, author, COUNTED, 'It was wrong on Friday.', T0);
		const first = await only(s);
		expect(await takeBack(db(), one, s.id, first.id, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await takeBack(db(), author, s.id, first.id, at(1))).toEqual({ ok: true });
		expect(await only(s)).toMatchObject({ status: 'back', backWhy: 'taken' });
		expect(await takeBack(db(), author, s.id, first.id, at(1))).toMatchObject({ ok: false });

		// The text has moved on elsewhere since: the draft is the change made on it.
		const moved = TEXT.replace('Lock the door', 'Lock both doors');
		await ownerEdit(db(), s.owner, s.id, { text: moved, baseVersion: 1 }, at(2));
		expect(await openAsDraft(db(), author, s.id, first.id, at(3))).toEqual({ ok: true });
		expect((await openEditor(db(), author, s.id))!).toMatchObject({
			draft: { text: COUNTED.replace('Lock the door', 'Lock both doors'), baseVersion: 2 },
			stale: false
		});
		expect(await openAsDraft(db(), author, s.id, first.id, at(3))).toMatchObject({ ok: false });
		expect(await only(s)).toMatchObject({ handledAt: at(3), text: null });

		await submit(s, author, COUNTED.replace('Lock the door', 'Lock both doors'), 'Again.', at(30));
		const second = await only(s);
		expect(second.id).not.toBe(first.id);
		expect(await letGo(db(), author, s.id, second.id, at(31))).toMatchObject({ ok: false });
		await takeBack(db(), author, s.id, second.id, at(31));
		expect(await letGo(db(), one, s.id, second.id, at(32))).toMatchObject({ ok: false });
		expect(await letGo(db(), author, s.id, second.id, at(32))).toEqual({ ok: true });
		expect(await db().$count(draft, eq(draft.documentId, s.id))).toBe(0);
	});

	it('a draft in the way of a change that went back is never overwritten', async () => {
		const s = await shop(['Editor', 'Approver']);
		const author = s.people[0]!;
		await submit(s, author, COUNTED, 'It was wrong on Friday.', T0);
		await saveDraft(db(), author, s.id, { text: 'Something else.\n', baseVersion: 1 }, at(1));
		const c = await only(s);
		expect(await openAsDraft(db(), author, s.id, c.id, at(2))).toMatchObject({
			ok: false,
			problem: expect.stringContaining('You have a draft') as string
		});
		expect((await openEditor(db(), author, s.id))!.draft!.text).toBe('Something else.\n');
	});

	it('switched off with rounds open: they run to their deadline, and new changes are official at once', async () => {
		const s = await shop(['Editor', 'Approver']);
		await submit(s, s.people[0]!, COUNTED, 'It was wrong on Friday.', T0);
		await db().update(organization).set({ gated: false }).where(eq(organization.id, s.orgId));
		expect(await submit(s, s.people[0]!, `${TEXT}4. Go home\n`, 'At once.', at(1))).toEqual({
			ok: true,
			version: 2
		});
		expect((await only(s)).status).toBe('waiting');
		await advanceDocument(db(), s.id, at(48));
		expect(await textOf(s)).toBe(`${COUNTED}4. Go home\n`);
	});

	it('in a department, its members who may approve are asked', async () => {
		const s = await shop(['Editor', 'Viewer', 'Viewer'], { gated: false });
		const [author, member] = s.people as [string, string];
		const made = await createDepartment(
			db(),
			s.owner,
			{ name: 'Tills', roleId: await s.roleId('Approver') },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		for (const id of [author, member])
			await addToDepartment(db(), s.owner, made.departmentId, id, T0);
		await setDocumentPlacement(
			db(),
			s.owner,
			s.id,
			{ departmentIds: [made.departmentId], confirmed: true },
			T0
		);
		await db().update(department).set({ gated: true }).where(eq(department.id, made.departmentId));
		expect(await submit(s, author, COUNTED, 'It was wrong on Friday.', T0)).toMatchObject({
			waiting: true
		});
		const c = await only(s);
		const asked = await db()
			.select({ id: submissionAnswer.accountId })
			.from(submissionAnswer)
			.where(eq(submissionAnswer.submissionId, c.id));
		// The team owner only reads here: they are in none of its departments.
		expect(asked.map((a) => a.id)).toEqual([member]);
		// The author may approve here, so they count as agreeing: one objection of two is exactly half.
		await say(s, member, 'object', at(1));
		expect((await only(s)).status).toBe('agreed');
	});
});
