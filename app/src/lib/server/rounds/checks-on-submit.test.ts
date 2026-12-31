/** TSK-F61FD0 a submit queues a clash check, and with no worker everything works as before. */
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { kick, setKicker } from '#lib/server/checks/kick.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { checkEntry, submission } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { advanceDocument, MAX_OPEN_CHANGES, openAsDraft } from './index.ts';
import { at, shops, T0, TEXT } from './shop.fixture.ts';

const TWICE = TEXT.replace('Count the till', 'Count the till twice');
const AT_5 = TEXT.replace('Count the till', 'Count the till at 5');

describe('a submit queues exactly one check', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	afterEach(() => setKicker(null));
	const { shop, submit, only, changes } = shops(db);
	const entries = (documentId: string) =>
		db().select().from(checkEntry).where(eq(checkEntry.documentId, documentId));

	it('a waiting change queues one check with its steps, its revision and no payer', async () => {
		const s = await shop(['Editor', 'Viewer']);
		expect(await submit(s, s.people[0]!, TWICE, 'It was wrong on Friday.', T0)).toMatchObject({
			ok: true,
			waiting: true
		});
		const change = await only(s);
		const [entry, ...more] = await entries(s.id);
		expect(more).toEqual([]);
		expect(entry).toMatchObject({
			kind: 'check',
			status: 'waiting',
			organizationId: s.orgId,
			submissionId: change.id,
			revision: change.revision,
			paidBy: null,
			enqueuedAt: T0
		});
		expect(entry!.changes).toEqual([
			expect.objectContaining({
				id: 'c1',
				type: 'edit',
				before: '2. Count the till\n',
				after: '2. Count the till twice\n',
				reason: 'It was wrong on Friday.'
			})
		]);
	});

	it('revising a waiting change queues one more, for its new revision', async () => {
		const s = await shop(['Editor', 'Viewer']);
		const who = s.people[0]!;
		await submit(s, who, TWICE, 'First.', T0);
		const first = await only(s);
		expect(await openAsDraft(db(), who, s.id, first.id, at(1))).toEqual({ ok: true });
		expect(await submit(s, who, AT_5, 'Second.', at(2))).toMatchObject({ waiting: true });
		const [one, two, ...more] = (await entries(s.id)).sort((a, b) => a.revision! - b.revision!);
		expect(more).toEqual([]);
		expect([one!.revision, two!.revision]).toEqual([first.revision, first.revision + 1]);
		expect(two!.submissionId).toBe(first.id);
		expect(two!.changes).toEqual([expect.objectContaining({ after: '2. Count the till at 5\n' })]);
		expect((await changes(s)).map((c) => c.revision)).toEqual([2]);
	});

	it('a refused submit queues nothing', async () => {
		const s = await shop(['Editor', 'Viewer']);
		expect(await submit(s, s.people[0]!, TWICE, '   ', T0)).toMatchObject({ ok: false });
		expect(await entries(s.id)).toEqual([]);
		expect(await changes(s)).toEqual([]);
	});

	it('a submit refused inside its transaction leaves no entry', async () => {
		const s = await shop(['Editor', 'Viewer']);
		const who = s.people[0]!;
		for (let i = 1; i <= MAX_OPEN_CHANGES; i++)
			await submit(
				s,
				who,
				TEXT.replace('Count the till', `Count the till ${i} times`),
				`No ${i}.`,
				T0
			);
		expect(await entries(s.id)).toHaveLength(MAX_OPEN_CHANGES);
		let kicked = 0;
		setKicker(() => ++kicked);
		const refused = await submit(
			s,
			who,
			TEXT.replace('Count the till', 'Count it again'),
			'One more.',
			T0
		);
		expect(refused).toMatchObject({ ok: false });
		expect(await entries(s.id)).toHaveLength(MAX_OPEN_CHANGES);
		expect(await changes(s)).toHaveLength(MAX_OPEN_CHANGES);
		expect(kicked).toBe(0);
	}, 60_000);

	it('a direct change is checked too: one entry with no submission, for the new version', async () => {
		const s = await shop(['Editor'], { gated: false });
		let kicked = 0;
		setKicker(() => ++kicked);
		expect(await submit(s, s.people[0]!, TWICE, 'Fixed.', T0)).toEqual({ ok: true, version: 2 });
		const [entry, ...more] = await entries(s.id);
		expect(more).toEqual([]);
		expect(entry).toMatchObject({
			kind: 'check',
			status: 'waiting',
			submissionId: null,
			revision: 2,
			organizationId: s.orgId,
			paidBy: null
		});
		const [till] = await sectionsOf(db(), s.id).then((x) =>
			x.filter((l) => l.text.includes('till'))
		);
		expect(entry!.changes).toEqual([
			{
				id: 'c1',
				type: 'edit',
				sectionId: till!.id,
				before: '2. Count the till\n',
				after: '2. Count the till twice\n',
				reason: 'Fixed.'
			}
		]);
		expect(kicked).toBe(1);
	});

	it('the owner edit is checked too, and a rename alone is not', async () => {
		const s = await shop(['Editor']);
		let kicked = 0;
		setKicker(() => ++kicked);
		const base = { text: TWICE, baseVersion: 1, reason: 'Fixed.' };
		expect(await ownerEdit(db(), s.owner, s.id, base, T0)).toEqual({ ok: true, version: 2 });
		const [entry, ...more] = await entries(s.id);
		expect(more).toEqual([]);
		expect(entry).toMatchObject({ submissionId: null, revision: 2, status: 'waiting' });
		expect(entry!.changes).toEqual([expect.objectContaining({ type: 'edit', reason: 'Fixed.' })]);
		expect(kicked).toBe(1);
		const renamed = await ownerEdit(
			db(),
			s.owner,
			s.id,
			{ text: TWICE, baseVersion: 2, title: 'Shop rules, new' },
			at(1)
		);
		expect(renamed).toEqual({ ok: true, version: 2 });
		expect(await entries(s.id)).toHaveLength(1);
		expect(kicked).toBe(1);
	});

	it('settling what people already agreed to queues no check of its own', async () => {
		const s = await shop(['Editor', 'Viewer']);
		await submit(s, s.people[0]!, TWICE, 'Quietly.', T0);
		await advanceDocument(db(), s.id, at(49));
		expect((await entries(s.id)).filter((e) => e.kind === 'check')).toHaveLength(1);
	});

	it('kick() is called once the change is written, and is not waited for', async () => {
		const s = await shop(['Editor', 'Viewer']);
		const seen: Promise<number>[] = [];
		// Never resolves: a submit must not wait for it.
		setKicker(() => {
			seen.push(db().$count(checkEntry, eq(checkEntry.documentId, s.id)));
			return new Promise(() => {});
		});
		expect(await submit(s, s.people[0]!, TWICE, 'Now.', T0)).toMatchObject({ waiting: true });
		expect(seen).toHaveLength(1);
		expect(await seen[0]).toBe(1);
		expect(await only(s)).toMatchObject({ status: 'waiting' });
	});

	it('a kicker that throws does not fail the submit', async () => {
		const s = await shop(['Editor', 'Viewer']);
		setKicker(() => {
			throw new Error('down');
		});
		expect(await submit(s, s.people[0]!, TWICE, 'Now.', T0)).toMatchObject({ waiting: true });
		await expect(kick()).resolves.toBeUndefined();
	});

	it('with no worker, a change still goes out and becomes official at its deadline', async () => {
		const s = await shop(['Editor', 'Viewer']);
		await submit(s, s.people[0]!, TWICE, 'Quietly.', T0);
		await advanceDocument(db(), s.id, at(49));
		expect(await db().select({ status: submission.status }).from(submission)).toContainEqual({
			status: 'agreed'
		});
		expect((await entries(s.id)).map((e) => [e.kind, e.status])).toEqual([
			['check', 'waiting'],
			['pass', 'waiting']
		]);
	});
});
