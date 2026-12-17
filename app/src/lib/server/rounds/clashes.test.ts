import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { account, event, membership, submission, submissionStep } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { openEditor, saveDraft } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { NOT_FOUND, removeMember } from '#lib/server/team/index.ts';
import { advanceDocument, openAsDraft, setRounds, takeBack } from './index.ts';
import { documentPending, waitingFor } from './pending.ts';
import { combineVersions, keepVersion, takeVersion } from './settling.ts';
import { at, shops, T0, TEXT, type Shop } from './shop.fixture.ts';

const TWICE = TEXT.replace('Count the till', 'Count the till twice');
const AT_5 = TEXT.replace('Count the till', 'Count the till at 5');
const TWICE_AT_5 = TEXT.replace('Count the till', 'Count the till twice, at 5');

describe('TSK-496B7B two waiting changes to the same step', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes, say, log, textOf } = shops(db);

	const view = async (s: Shop, viewer: string, now: Date) =>
		(await documentPending(db(), viewer, s.id, { now }))!;
	/** What the only clash on it looks like to `viewer`, as a form would send it back. */
	const clash = async (s: Shop, viewer: string, now: Date) => {
		const { clashes } = await view(s, viewer, now);
		expect(clashes).toHaveLength(1);
		const [c] = clashes;
		return { ...c!, input: { sectionId: c!.id, seen: c!.seen } };
	};
	const take = async (s: Shop, who: string, whose: string, now: Date) => {
		const { input } = await clash(s, who, now);
		const taken = (await changes(s)).find((c) => c.accountId === whose && c.status === 'waiting')!;
		return takeVersion(db(), who, s.id, { ...input, take: taken.id }, now);
	};
	const keep = async (s: Shop, who: string, now: Date) =>
		keepVersion(db(), who, s.id, (await clash(s, who, now)).input, now);
	const combine = async (s: Shop, who: string, words: string, now: Date) => {
		const { input, yours } = await clash(s, who, now);
		return combineVersions(db(), who, s.id, { ...input, change: yours!.change, words }, now);
	};
	const states = async (s: Shop) => (await changes(s)).map((c) => c.status);
	/** A shop where every change goes out at once. */
	const quick = async (roles: string[]) => {
		const s = await shop(roles);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		return s;
	};
	/** One where the first two people want the till counted differently; both went out at once. */
	const clashing = async (roles = ['Editor', 'Editor', 'Viewer'], second = AT_5) => {
		const s = await quick(roles);
		const [one, two] = s.people as [string, string];
		await submit(s, one, TWICE, 'It was wrong on Friday.', T0);
		await submit(s, two, second, 'Closing is at 6.', at(1));
		return { s, one, two, other: s.people[2]! };
	};

	it('shows every version to everyone who reads it, old against new, and who has not answered', async () => {
		const { s, one, two, other } = await clashing();
		const seen = await view(s, other, at(2));
		expect([seen.clashCount, seen.clashesForYou]).toEqual([1, 0]);
		const c = seen.clashes[0]!;
		expect(c).toMatchObject({ yours: null, forYou: false, held: false, stuck: false, more: 0 });
		expect(
			c.versions.map((v) => [
				v.who,
				v.reason,
				v.kept,
				v.lines.map((l) => l.pieces.flatMap((p) => (p.changed ? [p.text.trim()] : [])))
			])
		).toEqual([
			['Member 2', 'It was wrong on Friday.', false, [[], ['twice']]],
			['Member 3', 'Closing is at 6.', false, [[], ['at 5']]]
		]);
		expect(seen.waiting.map((w) => w.clashes)).toEqual([true, true]);

		// Its authors see their own last, with their words to write others from.
		const mine = await clash(s, one, at(2));
		expect(mine.versions.map((v) => v.you)).toEqual([false, true]);
		expect(mine.yours).toMatchObject({ words: 'Count the till twice', kept: false });
		expect(mine.forYou).toBe(true);
		expect((await clash(s, two, at(2))).forYou).toBe(true);
		// The owner sees emails, as everywhere, and nothing waits for them yet.
		const owners = await clash(s, s.owner, at(2));
		expect(owners.versions[0]!.who).toMatch(/@example\.com$/);
		expect(owners.forYou).toBe(false);
	});

	it('is none when they say the same, touch other steps, are one person’s, or no longer fit', async () => {
		const s = await quick(['Editor', 'Editor']);
		const [one, two] = s.people as [string, string];
		await submit(s, one, TWICE, 'It was wrong on Friday.', T0);
		await submit(s, two, TWICE, 'I agree with that.', at(1));
		await submit(s, two, TEXT.replace('Lock the door', 'Lock both doors'), 'Two.', at(2));
		expect((await view(s, one, at(2))).clashes).toEqual([]);
		await submit(s, one, AT_5, 'Or this.', at(3));
		expect((await view(s, one, at(3))).clashCount).toBe(1);

		const own = await shop(['Editor', 'Editor']);
		await submit(own, own.people[0]!, TWICE, 'It was wrong on Friday.', T0);
		await submit(own, own.people[0]!, AT_5, 'Or this.', at(1));
		expect((await view(own, own.people[0]!, at(1))).clashes).toEqual([]);

		const { s: edited, one: author } = await clashing();
		const now = TEXT.replace('Count the till', 'Count the till and the safe');
		await ownerEdit(db(), edited.owner, edited.id, { text: now, baseVersion: 1 }, at(2));
		const after = await view(edited, author, at(2));
		expect(after.clashes).toEqual([]);
		expect(after.waiting.map((w) => [w.since, w.clashes])).toEqual([
			['owner', false],
			['owner', false]
		]);
	});

	it('silence never settles it: agreed to and past their time, both wait until a person does', async () => {
		const { s, one, two, other } = await clashing();
		await advanceDocument(db(), s.id, at(200));
		expect(await states(s)).toEqual(['waiting', 'waiting']);
		expect(await textOf(s)).toBe(TEXT);
		const [first] = await changes(s);
		expect(first!.heldAt).toEqual(at(48));
		expect((await log(s, first!.id)).map((e) => e.type)).toEqual([
			'change.submitted',
			'change.out',
			'change.held'
		]);
		// Doing it twice changes nothing more.
		expect(await advanceDocument(db(), s.id, at(201))).toBe(0);

		const seen = await view(s, s.owner, at(201));
		expect(seen.waiting.map((w) => w.held)).toEqual(['late', 'late']);
		// Too late to answer either change; the owner is asked to settle it.
		expect([seen.forYou, seen.clashesForYou, seen.waiting[0]!.yours]).toEqual([0, 1, undefined]);
		expect((await view(s, other, at(201))).clashesForYou).toBe(0);
		expect((await waitingFor(db(), s.owner, at(201))).settle).toEqual([
			{ id: s.id, title: 'Shop rules', clashes: 1 }
		]);

		// Settled, the other is official at once, at that time and not at its old deadline.
		expect(await take(s, one, two, at(210))).toEqual({ ok: true });
		expect(await textOf(s)).toBe(AT_5);
		expect(await states(s)).toEqual(['back', 'agreed']);
		const [, second] = await changes(s);
		expect((await log(s, second!.id)).find((e) => e.type === 'change.agreed')!.at).toEqual(at(210));
		expect((await waitingFor(db(), s.owner, at(210))).settle).toEqual([]);
	});

	it('an author accepts the other’s version: theirs is gone, the other stays in its round', async () => {
		const { s, one, two } = await clashing();
		expect((await waitingFor(db(), one, at(2))).settle).toEqual([
			{ id: s.id, title: 'Shop rules', clashes: 1 }
		]);
		expect(await take(s, one, two, at(2))).toEqual({ ok: true });
		const seen = await view(s, one, at(2));
		expect(seen.clashes).toEqual([]);
		// Nothing was left of it, by its author's own choice: it does not come back to them.
		expect([seen.count, seen.back.length]).toEqual([1, 0]);
		const [mine, theirs] = await changes(s);
		expect(mine).toMatchObject({
			status: 'back',
			backWhy: 'settled',
			handledAt: at(2),
			text: null
		});
		expect(theirs).toMatchObject({ status: 'waiting', revision: 1 });
		const dropped = (await log(s, mine!.id)).at(-1);
		expect(dropped).toMatchObject({
			type: 'clash.dropped',
			who: 'Member 2',
			before: '2. Count the till twice\n',
			after: '2. Count the till at 5\n'
		});

		const history = (await documentHistory(db(), two, s.id))!;
		expect(history.entries[0]).toMatchObject({
			who: 'Member 2',
			title: 'Accepted another version of a step',
			notes: ['Your version was taken.'],
			steps: [{ kind: 'version' }]
		});
		await advanceDocument(db(), s.id, at(100));
		expect(await textOf(s)).toBe(AT_5);
	});

	it('only the step is given up: the rest of the change goes on, with the answers it has', async () => {
		const s = await quick(['Editor', 'Editor', 'Approver']);
		const [one, two, approver] = s.people as [string, string, string];
		const more = '1. Open the shop at 9\n2. Count the till twice\n3. Lock the door\n4. Go home\n';
		await submit(s, one, more, 'It was wrong on Friday.', T0);
		await say(s, approver, 'agree', at(1));
		await submit(s, two, AT_5, 'Closing is at 6.', at(1));
		expect(await take(s, one, two, at(2))).toEqual({ ok: true });
		const [w] = (await view(s, approver, at(2))).waiting.filter((x) => x.who === 'Member 2');
		expect(w).toMatchObject({ wants: 'change 1 step and add 1 step', revision: 1, clashes: false });
		expect(w!.yours!.answer).toBe('agree');
		await advanceDocument(db(), s.id, at(100));
		expect(await textOf(s)).toBe(
			'1. Open the shop at 9\n2. Count the till at 5\n3. Lock the door\n4. Go home\n'
		);
		expect(await states(s)).toEqual(['agreed', 'agreed']);
	});

	it('both keep theirs: it stays open, the owner is asked, and settles it for everyone', async () => {
		const { s, one, two } = await clashing();
		expect(await keep(s, one, at(2))).toEqual({ ok: true });
		expect(await keep(s, one, at(2))).toMatchObject({ ok: false });
		// Keeping it is an answer like the others: it is in the record, once, with what was kept.
		const [mine] = await changes(s);
		expect((await log(s, mine!.id)).filter((e) => e.type === 'clash.kept')).toMatchObject([
			{ who: 'Member 2', at: at(2), after: '2. Count the till twice\n' }
		]);
		expect((await clash(s, two, at(2))).versions[0]).toMatchObject({ who: 'Member 2', kept: true });
		expect((await clash(s, one, at(2))).forYou).toBe(false);
		expect((await clash(s, s.owner, at(2))).forYou).toBe(false);
		expect(await keep(s, two, at(3))).toEqual({ ok: true });
		const tied = await clash(s, s.owner, at(3));
		expect([tied.stuck, tied.forYou]).toEqual([true, true]);
		expect((await waitingFor(db(), one, at(3))).settle).toEqual([]);
		await advanceDocument(db(), s.id, at(100));
		expect(await states(s)).toEqual(['waiting', 'waiting']);

		expect(await take(s, s.owner, one, at(101))).toEqual({ ok: true });
		expect(await textOf(s)).toBe(TWICE);
		expect(await states(s)).toEqual(['agreed', 'back']);
		// The one the owner did not take finds its change back, with why, and can start again from it.
		const seen = await view(s, two, at(101));
		expect(seen.back).toMatchObject([{ why: 'settled', wants: 'change 1 step' }]);
		expect((await documentHistory(db(), two, s.id))!.entries[1]).toMatchObject({
			who: 'Member 1',
			title: 'Settled a clash over a step',
			notes: ['The version of Member 2 was taken.']
		});
		expect(await openAsDraft(db(), two, s.id, seen.back[0]!.id, at(102))).toEqual({ ok: true });
	});

	it('a combined version is a revision: people are asked again, and the other author answers it', async () => {
		const { s, one, two } = await clashing();
		await say(s, s.owner, 'agree', at(2));
		expect(await keep(s, two, at(2))).toEqual({ ok: true });
		expect(await combine(s, one, 'Count the till twice, at 5', at(3))).toEqual({ ok: true });
		const [mine] = await changes(s);
		expect(mine).toMatchObject({ revision: 2, deadline: at(51), text: TWICE_AT_5 });
		// What was kept was kept against the version before it.
		const theirs = await clash(s, two, at(3));
		expect([theirs.forYou, theirs.yours!.kept]).toEqual([true, false]);
		expect(theirs.versions[0]!.reason).toBe('It combines the versions of a step that clashed.');
		expect((await log(s, mine!.id)).slice(-2).map((e) => [e.type, e.after])).toEqual([
			['clash.combined', '2. Count the till twice, at 5\n'],
			['change.revised', null]
		]);
		expect(await take(s, two, one, at(4))).toEqual({ ok: true });
		await advanceDocument(db(), s.id, at(52));
		expect(await textOf(s)).toBe(TWICE_AT_5);
	});

	it('a combined version is one step with new words, and refused in words otherwise', async () => {
		const { s, one } = await clashing();
		for (const [words, says] of [
			['  ', 'Write the version'],
			['Count the till twice', 'your version already'],
			['Count the till at 5', 'one of the versions already'],
			['Count the till', 'what the step says now'],
			['x'.repeat(200_001), 'too long']
		] as const) {
			const no = await combine(s, one, words, at(2));
			expect(no.ok ? '' : no.problem).toContain(says);
		}
		expect((await changes(s))[0]!.revision).toBe(1);
		// Lines of its own stay inside the step.
		expect(await combine(s, one, 'Count the till\n\n- twice\n- at 5', at(2))).toEqual({ ok: true });
		expect((await changes(s))[0]!.text).toBe(
			'1. Open the shop\n2. Count the till\n\n   - twice\n   - at 5\n3. Lock the door\n'
		);
		expect((await clash(s, one, at(2))).yours!.words).toBe('Count the till\n\n- twice\n- at 5');
	});

	it('takes the line breaks a browser sends without scripts', async () => {
		const { s, one } = await clashing();
		const words = 'Count the till\r\n\r\n- twice\r\n- at 5';
		expect(await combine(s, one, words, at(2))).toEqual({ ok: true });
		expect((await changes(s))[0]!.text).toBe(
			'1. Open the shop\n2. Count the till\n\n   - twice\n   - at 5\n3. Lock the door\n'
		);
	});

	it('taking a step out clashes with rewording it, and either can win', async () => {
		const gone = '1. Open the shop\n2. Lock the door\n';
		const { s, one, two } = await clashing(undefined, gone);
		expect((await clash(s, one, at(2))).versions.map((v) => v.removes)).toEqual([true, false]);
		expect((await clash(s, two, at(2))).yours!.words).toBe('Count the till');
		expect(await take(s, one, two, at(2))).toEqual({ ok: true });
		await advanceDocument(db(), s.id, at(100));
		expect(await textOf(s)).toBe(gone);

		const again = await clashing(undefined, gone);
		// The one who wanted it out writes words for it instead.
		expect(await combine(again.s, again.two, 'Count the till once', at(2))).toEqual({ ok: true });
		expect(await take(again.s, again.one, again.two, at(3))).toEqual({ ok: true });
		await advanceDocument(db(), again.s.id, at(100));
		expect(await textOf(again.s)).toBe(TEXT.replace('Count the till', 'Count the till once'));
	});

	it('wholly other words for a step are a version of it, given up or combined as one', async () => {
		const other = TEXT.replace('Count the till', 'Reconcile every register with the day report');
		const { s, one, two } = await clashing(undefined, other);
		const seen = await clash(s, one, at(2));
		expect(seen.versions[0]).toMatchObject({ who: 'Member 3', removes: false });
		expect((await clash(s, two, at(2))).yours!.words).toBe(
			'Reconcile every register with the day report'
		);
		expect(await take(s, two, one, at(2))).toEqual({ ok: true });
		expect((await view(s, two, at(2))).count).toBe(1);
		await advanceDocument(db(), s.id, at(100));
		expect(await textOf(s)).toBe(TWICE);

		// With a new step after it, only the version of the step is given up.
		const more = other.replace('3. Lock', '3. Sign the report\n4. Lock');
		const b = await clashing(undefined, more);
		expect(await take(b.s, b.two, b.one, at(2))).toEqual({ ok: true });
		await advanceDocument(db(), b.s.id, at(100));
		expect(await textOf(b.s)).toBe(
			'1. Open the shop\n2. Count the till twice\n3. Sign the report\n4. Lock the door\n'
		);
	});

	it('three versions of one step: an author settles their own part, the owner all of it', async () => {
		const s = await quick(['Editor', 'Editor', 'Editor']);
		const [one, two, three] = s.people as [string, string, string];
		await submit(s, one, TWICE, 'It was wrong on Friday.', T0);
		await submit(s, two, AT_5, 'Closing is at 6.', at(1));
		await submit(
			s,
			three,
			TEXT.replace('Count the till', 'Count the till with two'),
			'Safer.',
			at(2)
		);
		expect((await clash(s, one, at(2))).versions).toHaveLength(3);
		expect(await keep(s, one, at(3))).toEqual({ ok: true });
		expect(await take(s, two, three, at(3))).toEqual({ ok: true });
		// What was kept against three still stands against the one that is left.
		const left = await clash(s, one, at(3));
		expect([left.versions.length, left.forYou]).toEqual([2, false]);
		expect(await take(s, s.owner, three, at(4))).toEqual({ ok: true });
		expect((await view(s, one, at(4))).clashes).toEqual([]);
		await advanceDocument(db(), s.id, at(100));
		expect(await textOf(s)).toBe(TEXT.replace('Count the till', 'Count the till with two'));
	});

	it('is over by itself when one is taken back, sent back, or revised away from the step', async () => {
		const a = await clashing();
		await advanceDocument(db(), a.s.id, at(60));
		await takeBack(db(), a.two, a.s.id, (await changes(a.s))[1]!.id, at(61));
		expect(await textOf(a.s)).toBe(TWICE);

		const b = await clashing(['Editor', 'Editor', 'Approver']);
		await say(b.s, b.other, 'object', at(2));
		await say(b.s, b.s.owner, 'object', at(2));
		expect(await states(b.s)).toEqual(['waiting', 'back']);
		expect((await view(b.s, b.one, at(2))).clashes).toEqual([]);
		await advanceDocument(db(), b.s.id, at(60));
		expect(await textOf(b.s)).toBe(TWICE);
		expect((await changes(b.s))[0]!.heldAt).toBeNull();

		const c = await clashing();
		const mine = (await changes(c.s))[0]!;
		await openAsDraft(db(), c.one, c.s.id, mine.id, at(2));
		await submit(c.s, c.one, TEXT.replace('Lock the door', 'Lock both doors'), 'Not that.', at(2));
		expect((await view(c.s, c.one, at(2))).clashes).toEqual([]);
	});

	it('nobody answers versions they were not shown', async () => {
		const { s, one, two } = await clashing();
		const { input, yours } = await clash(s, one, at(2));
		const [mine, theirs] = await changes(s);
		expect(await combine(s, two, 'Count the till at 5 sharp', at(2))).toEqual({ ok: true });
		const says = {
			ok: false,
			problem: 'Another version came in since you looked at this. Read them again, then answer.'
		};
		expect(await keepVersion(db(), one, s.id, input, at(3))).toEqual(says);
		expect(await takeVersion(db(), one, s.id, { ...input, take: theirs!.id }, at(3))).toEqual(says);
		const words = 'Count the till twice, at 5';
		expect(
			await combineVersions(db(), one, s.id, { ...input, change: yours!.change, words }, at(3))
		).toEqual(says);
		expect((await log(s, mine!.id)).filter((e) => e.type.startsWith('clash.'))).toEqual([]);
	});

	it('only its authors and the owner answer it; to anyone else it is not there', async () => {
		const { s, one, two, other } = await clashing();
		const { input, yours } = await clash(s, one, at(2));
		const [mine, theirs] = await changes(s);
		const stranger = (await shop([])).owner;
		const nobody = { ok: false, problem: NOT_FOUND };
		const words = 'Count it somehow';
		for (const who of [other, stranger]) {
			expect(await keepVersion(db(), who, s.id, input, at(2))).toEqual(nobody);
			expect(await takeVersion(db(), who, s.id, { ...input, take: mine!.id }, at(2))).toEqual(
				nobody
			);
			expect(
				await combineVersions(db(), who, s.id, { ...input, change: mine!.id, words }, at(2))
			).toEqual(nobody);
		}
		// Another's change is not theirs to write in, and their own version is nothing to accept.
		expect(
			await combineVersions(db(), two, s.id, { ...input, change: yours!.change, words }, at(2))
		).toEqual(nobody);
		expect((await takeVersion(db(), two, s.id, { ...input, take: theirs!.id }, at(2))).ok).toBe(
			false
		);
		// The owner settles; keeping or writing a version is for who has one.
		expect(await keepVersion(db(), s.owner, s.id, input, at(2))).toEqual(nobody);
		expect(await documentPending(db(), stranger, s.id)).toBeNull();
		expect(
			await db()
				.select()
				.from(event)
				.where(and(eq(event.documentId, s.id), eq(event.type, 'clash.accepted')))
		).toEqual([]);
		// Nonsense from a form is refused in words, never an error.
		expect((await takeVersion(db(), one, s.id, { ...input, take: 'x' }, at(2))).ok).toBe(false);
		expect((await keepVersion(db(), one, s.id, { sectionId: 'x', seen: '' }, at(2))).ok).toBe(
			false
		);
	});

	it('TSK-707A42 a private draft is never a version, and someone removed takes theirs out of the clash', async () => {
		const s = await quick(['Editor', 'Editor']);
		const [one, two] = s.people as [string, string];
		await submit(s, one, TWICE, 'It was wrong on Friday.', T0);
		await saveDraft(db(), two, s.id, { text: AT_5, baseVersion: 1 }, at(1));
		expect((await view(s, one, at(1))).clashes).toEqual([]);

		// Their change goes back to them as they leave (ADR-0026): no clash is left, and the other waits on.
		const b = await clashing();
		expect(await removeMember(db(), b.s.owner, b.two, at(2))).toMatchObject({ ok: true });
		expect((await view(b.s, b.one, at(2))).clashes).toEqual([]);
		expect(await states(b.s)).toEqual(['waiting', 'back']);
		expect((await openEditor(db(), b.two, b.s.id)) === null).toBe(true);
	});

	it('TSK-2DAB7D a version given up for another goes with its author once their account is gone', async () => {
		const { s, one, two } = await clashing();
		// As if they left as it came in, and leaving missed it; then their account was deleted.
		await db()
			.update(membership)
			.set({ removedAt: at(1) })
			.where(eq(membership.accountId, two));
		await db()
			.update(account)
			.set({ deletedAt: at(1) })
			.where(eq(account.id, two));
		expect(await take(s, s.owner, one, at(2))).toEqual({ ok: true });
		const [theirs] = await db().select().from(submission).where(eq(submission.accountId, two));
		expect(theirs).toMatchObject({
			status: 'back',
			backWhy: 'settled',
			text: null,
			handledAt: at(2)
		});
		expect(await db().$count(submissionStep, eq(submissionStep.submissionId, theirs!.id))).toBe(0);
	});

	it('a step kept from before versions were told apart still clashes', async () => {
		const { s, one } = await clashing();
		await db().update(submissionStep).set({ makes: null });
		expect((await clash(s, one, at(2))).versions).toHaveLength(2);
		expect(await keep(s, one, at(2))).toEqual({ ok: true });
		expect((await clash(s, one, at(2))).forYou).toBe(false);
	});
});
