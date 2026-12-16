import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_DOCUMENT_BYTES } from '#lib/documents/markdown/index.ts';
import { openDocument, permissionsOn } from '#lib/server/access/index.ts';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { document, draft, event, organization } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { downloadDocument } from '#lib/server/documents/download/index.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import {
	NOT_FOUND,
	addToDepartment,
	createDepartment,
	createInvite,
	createTeam,
	joinWithInvite,
	teamOverview
} from '#lib/server/team/index.ts';
import { createDocument, openEditor, reviewDraft, saveDraft, submitDraft } from './index.ts';
import { openOwnerEditor, ownerEdit } from './owner.ts';

const T0 = new Date('2026-12-16T09:00:00Z');
const at = (n: number) => new Date(T0.getTime() + n * 1000);
const BASE = '## Closing\n\n1. Count the till\n2. Lock the door\n3. Set the alarm\n';

describe('TSK-A65361 the team owner edits a document directly', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let n = 0;
	let owner: string;
	let label: string;
	let editor: string;
	let approver: string;
	let viewer: string;
	let otherOwner: string;
	let nobody: string;
	let hr: string;

	const person = async () => {
		const email = `own${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: 'correct horse battery', confirm: 'correct horse battery' },
			T0,
			`o-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	const roleId = async (name: string) =>
		(await teamOverview(db(), owner, T0))!.roles.find((r) => r.name === name)!.id;
	const join = async (roleName: string) => {
		const id = await person();
		const link = await createInvite(db(), owner, await roleId(roleName), T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), id, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return id;
	};
	/** A document in HR, which the owner is not in: they read it, and no role lets them edit it. */
	const make = async (title: string) => {
		const made = await createDocument(
			db(),
			owner,
			{ title, text: BASE, departmentIds: [hr] },
			at(1)
		);
		if (!made.ok) throw new Error(made.problem);
		return made.id;
	};
	const text = async (id: string) => (await openOwnerEditor(db(), owner, id))!.text;
	const entries = (id: string) =>
		db().select().from(event).where(eq(event.documentId, id)).orderBy(asc(event.id));
	const version = async (id: string) =>
		(await db().select({ v: document.version }).from(document).where(eq(document.id, id)))[0]!.v;

	beforeAll(async () => {
		opened = await openLocal('memory://');
		owner = await person();
		const made = await createTeam(db(), owner, 'Owners A', T0);
		if (!made.ok) throw new Error(made.problem);
		label = made.member.label;
		editor = await join('Editor');
		approver = await join('Approver');
		viewer = await join('Viewer');
		const dept = await createDepartment(
			db(),
			owner,
			{ name: 'HR', roleId: await roleId('Editor') },
			T0
		);
		if (!dept.ok) throw new Error(dept.problem);
		hr = dept.departmentId;
		await addToDepartment(db(), owner, hr, editor, T0);
		await addToDepartment(db(), owner, hr, approver, T0);
		otherOwner = await person();
		if (!(await createTeam(db(), otherOwner, 'Owners B', T0)).ok) throw new Error('no team');
		nobody = await person();
	});
	afterAll(() => opened.close());

	it('makes the text official at once, recorded with their label, the time and each changed step', async () => {
		const id = await make('Closing the shop');
		expect((await permissionsOn(db(), owner, id)).has('doc:edit')).toBe(false);
		const before = (await entries(id)).length;
		const start = (await openOwnerEditor(db(), owner, id))!;
		expect(start).toMatchObject({ text: BASE, version: 1 });
		expect(start.links.map((l) => l.id)).toContain(id);

		const next = BASE.replace('Lock the door', 'Lock both doors') + '4. Put the bins out\n';
		expect(
			await ownerEdit(
				db(),
				owner,
				id,
				{ text: next, baseVersion: 1, reason: '  Two doors now  ' },
				at(5)
			)
		).toEqual({ ok: true, version: 2 });
		expect(await text(id)).toBe(next);
		expect(await version(id)).toBe(2);

		const written = (await entries(id)).slice(before);
		expect(written.map((e) => [e.type, e.before, e.after])).toEqual([
			['document.owner_edited', null, null],
			['section.edited', '2. Lock the door\n', '2. Lock both doors\n'],
			['section.added', null, '4. Put the bins out\n']
		]);
		for (const e of written) {
			expect(e).toMatchObject({ actorLabel: label, reason: 'Two doors now', viaAgent: false });
			expect(e.at.getTime()).toBe(at(5).getTime());
		}
	});

	it('records "Edited directly by the owner" when no reason is given', async () => {
		const id = await make('No reason');
		for (const [i, reason] of [undefined, '', '   '].entries()) {
			const done = await ownerEdit(
				db(),
				owner,
				id,
				{ text: `${BASE}\nNote ${i}.\n`, baseVersion: i + 1, reason },
				at(10 + i)
			);
			expect(done.ok).toBe(true);
			expect((await entries(id)).at(-1)!.reason).toBe('Edited directly by the owner');
		}
	});

	it('TSK-707A42 is refused to everyone but the owner of the document’s own team, as if it did not exist', async () => {
		const id = await make('Only the owner');
		const before = await entries(id);
		const input = { text: 'Mine now.\n', baseVersion: 1 };
		// An editor and an approver who may edit it by draft, a viewer, another team's owner, nobody.
		expect((await permissionsOn(db(), editor, id)).has('doc:edit')).toBe(true);
		for (const who of [editor, approver, viewer, otherOwner, nobody, 'not an id']) {
			expect(await openOwnerEditor(db(), who, id)).toBeNull();
			expect(await ownerEdit(db(), who, id, input, at(20))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
		}
		for (const odd of ['00000000-0000-4000-8000-00000000dead', 'nope', '']) {
			expect(await openOwnerEditor(db(), owner, odd)).toBeNull();
			expect(await ownerEdit(db(), owner, odd, input, at(20))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
		}
		expect(await entries(id)).toEqual(before);
		expect(await text(id)).toBe(BASE);
		expect(await version(id)).toBe(1);
	});

	it('stops working for someone who no longer owns the team', async () => {
		const id = await make('A new owner');
		const own = (to: string, from: string) =>
			db()
				.update(organization)
				.set({ ownerAccountId: to })
				.where(eq(organization.ownerAccountId, from));
		await own(editor, owner);
		try {
			expect(await openOwnerEditor(db(), owner, id)).toBeNull();
			expect(
				await ownerEdit(db(), owner, id, { text: 'Still mine.\n', baseVersion: 1 }, at(25))
			).toEqual({ ok: false, problem: NOT_FOUND });
			expect(await version(id)).toBe(1);
		} finally {
			await own(owner, editor);
		}
	});

	it('TSK-F9C04F leaves everyone’s draft exactly as it was, and it can no longer land on the older text', async () => {
		const id = await make('A draft waits');
		const mine = BASE.replace('Count the till', 'Count the till twice');
		expect((await saveDraft(db(), editor, id, { text: mine, baseVersion: 1 }, at(30))).ok).toBe(
			true
		);
		const own = and(eq(draft.documentId, id), eq(draft.accountId, editor));
		const [saved] = await db().select().from(draft).where(own);

		const direct = BASE.replace('Count the till', 'Count the till with a colleague');
		expect((await ownerEdit(db(), owner, id, { text: direct, baseVersion: 1 }, at(31))).ok).toBe(
			true
		);

		expect(await db().select().from(draft).where(own)).toEqual([saved]);
		expect((await openEditor(db(), editor, id))!).toMatchObject({
			official: direct,
			stale: true,
			draft: { text: mine, baseVersion: 1 }
		});
		expect((await reviewDraft(db(), editor, id))!.stale).toBe(true);
		const submitted = await submitDraft(
			db(),
			editor,
			id,
			{ reason: 'Twice is safer', baseVersion: 1, savedAt: at(30).toISOString() },
			at(32)
		);
		expect(submitted.ok).toBe(false);
		expect(await text(id)).toBe(direct);
	});

	it('writes nothing when the document moved on, says where it is, and saves over it when asked again', async () => {
		const id = await make('Moved on');
		const theirs = BASE.replace('Set the alarm', 'Set the alarm and test it');
		await saveDraft(db(), editor, id, { text: theirs, baseVersion: 1 }, at(40));
		expect(
			(
				await submitDraft(
					db(),
					editor,
					id,
					{ reason: 'It failed once', baseVersion: 1, savedAt: at(40).toISOString() },
					at(41)
				)
			).ok
		).toBe(true);

		const before = await entries(id);
		const mine = BASE.replace('Lock the door', 'Lock both doors');
		const first = await ownerEdit(db(), owner, id, { text: mine, baseVersion: 1 }, at(42));
		expect(first).toMatchObject({ ok: false, version: 2 });
		expect(await text(id)).toBe(theirs);
		expect(await entries(id)).toEqual(before);

		expect(await ownerEdit(db(), owner, id, { text: mine, baseVersion: 2 }, at(43))).toEqual({
			ok: true,
			version: 3
		});
		expect(await text(id)).toBe(mine);
		// What it undid is in the record, like everything else it changed.
		expect((await entries(id)).slice(before.length).map((e) => [e.type, e.after])).toEqual([
			['document.owner_edited', null],
			['section.edited', '2. Lock both doors\n'],
			['section.edited', '3. Set the alarm\n']
		]);
	});

	it('lets one of two saves at the same moment through, and tells the other', async () => {
		const id = await make('Two tabs');
		const answers = await Promise.all(
			['one', 'two'].map((word) =>
				ownerEdit(db(), owner, id, { text: `${BASE}\nTab ${word}.\n`, baseVersion: 1 }, at(50))
			)
		);
		expect(answers.filter((a) => a.ok)).toHaveLength(1);
		expect(answers.find((a) => !a.ok)).toMatchObject({ ok: false, version: 2 });
		expect(await version(id)).toBe(2);
		expect((await entries(id)).filter((e) => e.type === 'document.owner_edited')).toHaveLength(1);
	});

	it('refuses in words: nothing changed, a reason too long, text too long, no text at all', async () => {
		const id = await make('Refusals');
		const before = await entries(id);
		const say = async (input: Parameters<typeof ownerEdit>[3]) => {
			const answer = await ownerEdit(db(), owner, id, input, at(60));
			return answer.ok ? 'ok' : answer.problem;
		};
		expect(await say({ text: BASE, baseVersion: 1 })).toBe('Nothing has changed.');
		expect(await say({ text: `${BASE}\n\n`, baseVersion: 1 })).toBe('Nothing has changed.');
		expect(await say({ text: 'New.\n', baseVersion: 1, reason: 'x'.repeat(501) })).toMatch(
			/under 500 characters/
		);
		expect(await say({ text: 'x'.repeat(MAX_DOCUMENT_BYTES + 1), baseVersion: 1 })).toMatch(
			/too long/
		);
		expect(await say({ text: 7 as unknown as string, baseVersion: 1 })).toMatch(/no text/);
		expect(await say({ text: 'New.\n', baseVersion: Number.NaN })).toMatch(/changed while/);
		expect(await entries(id)).toEqual(before);
	});

	describe('TSK-7B20D9 the title too', () => {
		const titleOf = async (id: string) =>
			(await db().select({ t: document.title }).from(document).where(eq(document.id, id)))[0]!.t;
		const rename = (id: string, title: string, when: Date, more = {}) =>
			ownerEdit(db(), owner, id, { text: BASE, baseVersion: 1, title, ...more }, when);

		it('is official at once and recorded as theirs, old and new, and leaves the text’s version alone', async () => {
			const id = await make('Till count');
			const before = (await entries(id)).length;
			expect(await rename(id, '  Counting   the till ', at(70), { reason: 'Clearer' })).toEqual({
				ok: true,
				version: 1
			});
			expect(await titleOf(id)).toBe('Counting the till');
			const written = (await entries(id)).slice(before);
			expect(written.map((e) => [e.type, e.before, e.after, e.reason, e.actorLabel])).toEqual([
				['document.owner_edited', null, null, 'Clearer', label],
				['document.renamed', 'Till count', 'Counting the till', 'Clearer', label]
			]);
			const [latest] = (await documentHistory(db(), owner, id))!.entries;
			expect(latest).toMatchObject({ title: 'Renamed it', asOwner: true, you: true });
			expect(latest!.steps.map((s) => s.kind)).toEqual(['title']);
		});

		it('changes with the text in one go, and nobody’s draft is out of date for a title alone', async () => {
			const id = await make('Both at once');
			const mine = BASE.replace('Count', 'Recount');
			await saveDraft(db(), editor, id, { text: mine, baseVersion: 1 }, at(71));
			expect((await rename(id, 'Only the title', at(72))).ok).toBe(true);
			expect((await openEditor(db(), editor, id))!).toMatchObject({
				stale: false,
				document: { title: 'Only the title', version: 1 }
			});

			const before = (await entries(id)).length;
			const text2 = BASE.replace('Lock the door', 'Lock both doors');
			expect(await rename(id, 'Title and text', at(73), { text: text2 })).toEqual({
				ok: true,
				version: 2
			});
			expect((await entries(id)).slice(before).map((e) => e.type)).toEqual([
				'document.owner_edited',
				'document.renamed',
				'section.edited'
			]);
			expect([await titleOf(id), await text(id)]).toEqual(['Title and text', text2]);
		});

		it('refuses a title that is empty, too long, or another document’s, and writes nothing', async () => {
			const id = await make('Plain');
			await make('Already here');
			const before = await entries(id);
			const say = async (title: string) => {
				const answer = await rename(id, title, at(74), { text: 'New text.\n' });
				return answer.ok ? 'ok' : answer.problem;
			};
			expect(await say('   ')).toBe('Give the document a title.');
			expect(await say('x'.repeat(101))).toMatch(/shorter title/);
			expect(await say('a/b')).toMatch(/Leave out these characters/);
			expect(await say('ALREADY here')).toBe('There is already a document called “ALREADY here”.');
			expect(await entries(id)).toEqual(before);
			expect([await titleOf(id), await text(id)]).toEqual(['Plain', BASE]);
			// Only its case changes: the document is not in its own way.
			expect(await say('PLAIN')).toBe('ok');
		});

		it('never undoes a new title it has not seen: the save is refused and says what it is now', async () => {
			const id = await make('Two windows');
			expect((await rename(id, 'Renamed elsewhere', at(75))).ok).toBe(true);
			const before = await entries(id);
			const stale = { text: 'Typed here.\n', baseTitle: 'Two windows' };
			expect(await rename(id, 'Two windows', at(76), stale)).toMatchObject({
				ok: false,
				version: 1,
				title: 'Renamed elsewhere'
			});
			expect(await entries(id)).toEqual(before);
			// Two saves at the same moment: one wins, the other is told.
			const both = await Promise.all(
				['First', 'Second'].map((t) => rename(id, t, at(77), { baseTitle: 'Renamed elsewhere' }))
			);
			expect(both.filter((a) => a.ok)).toHaveLength(1);
			expect(both.find((a) => !a.ok)).toMatchObject({ title: await titleOf(id) });
		});

		it('is refused to everyone else, and the title stays', async () => {
			const id = await make('Not yours');
			for (const who of [editor, approver, viewer, otherOwner, nobody])
				expect(
					await ownerEdit(db(), who, id, { text: BASE, baseVersion: 1, title: 'Mine now' }, at(78))
				).toEqual({ ok: false, problem: NOT_FOUND });
			expect(await titleOf(id)).toBe('Not yours');
		});

		it('TSK-E13324 keeps links working: pages and downloads follow the rename, the linking text stays', async () => {
			const id = await make('Alarm codes');
			const linking = await createDocument(
				db(),
				owner,
				{
					title: 'Closing list',
					text: 'See [[alarm codes]] and [[Alarm codes|the codes]].\n',
					departmentIds: []
				},
				at(79)
			);
			if (!linking.ok) throw new Error(linking.problem);
			const page = async (who: string) =>
				(await openDocument(db(), who, linking.id))!.document.html as string;
			expect((await rename(id, 'Alarm and codes', at(80))).ok).toBe(true);
			expect((await rename(id, 'Codes for the alarm', at(81))).ok).toBe(true);

			const html = await page(owner);
			expect(html).toContain(`href="/documents/${id}">Codes for the alarm</a>`);
			expect(html).toContain(`href="/documents/${id}">the codes</a>`);
			const file = (await downloadDocument(
				db(),
				owner,
				linking.id,
				'md',
				null,
				'https://kairan.test'
			))!;
			expect(String(file.body)).toContain(
				'See [[Codes for the alarm]] and [[Codes for the alarm|the codes]].'
			);
			expect((await openOwnerEditor(db(), owner, linking.id))!).toMatchObject({
				text: 'See [[alarm codes]] and [[Alarm codes|the codes]].\n'
			});
			// The viewer reads the list but not the document: no link, and not what it is called now.
			const theirs = await page(viewer);
			expect(theirs).not.toContain(id);
			expect(theirs).not.toContain('Codes for the alarm');

			// Nobody else's document takes a name those links still use; the document itself may.
			const again = await createDocument(
				db(),
				owner,
				{ title: 'Alarm Codes', text: 'Other.\n', departmentIds: [] },
				at(82)
			);
			expect(again.ok ? 'ok' : again.problem).toMatch(/used to be called “Alarm Codes”/);
			expect((await rename(linking.id, 'alarm codes', at(83))).ok).toBe(false);
			expect((await rename(id, 'Alarm codes', at(84))).ok).toBe(true);
			expect(await page(owner)).toContain(`href="/documents/${id}">Alarm codes</a>`);
		});

		it('TSK-E13324 an old name never leads past the document that has it now, though the reader cannot see that one', async () => {
			const open = async (title: string, text: string) => {
				const made = await createDocument(db(), owner, { title, text, departmentIds: [] }, at(90));
				if (!made.ok) throw new Error(made.problem);
				return made.id;
			};
			const gaveUp = await open('Night list', BASE);
			const linking = await open('Night shift', 'See [[Night list]].\n');
			expect((await rename(gaveUp, 'Evening list', at(91))).ok).toBe(true);
			const page = async (who: string) =>
				(await openDocument(db(), who, linking))!.document.html as string;
			expect(await page(viewer)).toContain(`href="/documents/${gaveUp}">Evening list</a>`);

			// Only older records hold this: the migration that made titles unique renamed the second of two.
			const hidden = await make('Night list for HR');
			await db().update(document).set({ title: 'Night list' }).where(eq(document.id, hidden));
			expect(await page(viewer)).not.toContain('/documents/');
			expect(await page(owner)).toContain(`href="/documents/${hidden}">Night list</a>`);
		});
	});
});
