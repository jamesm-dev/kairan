import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { event, newDraft } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import {
	NOT_FOUND,
	createInvite,
	createTeam,
	joinWithInvite,
	memberOf,
	removeMember,
	teamOverview
} from '#lib/server/team/index.ts';
import { createDocument } from './index.ts';
import { openOwnerEditor, ownerEdit } from './owner.ts';
import {
	MAX_NEW_DRAFTS,
	discardNewDraft,
	freeTitle,
	importNewDraft,
	listNewDrafts,
	openNewDraft,
	saveNewDraft
} from './new-drafts.ts';

const T0 = new Date('2026-12-16T09:00:00Z');
const markdownFile = (name: string, body: string) => ({
	name,
	type: 'text/markdown',
	bytes: new TextEncoder().encode(body)
});

describe('ADR-0017 TSK-74B8E4 TSK-BD7756 drafts of new documents', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let n = 0;
	let tick = 0;
	const at = () => new Date(T0.getTime() + ++tick * 1000);

	const account = async () => {
		const made = await createAccount(
			db(),
			{
				email: `drafts${++n}@example.com`,
				password: 'correct horse battery',
				confirm: 'correct horse battery'
			},
			T0,
			`d-${++n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	const team = async (name: string) => {
		const owner = await account();
		const made = await createTeam(db(), owner, name, T0);
		if (!made.ok) throw new Error(made.problem);
		const roleId = async (roleName: string) =>
			(await teamOverview(db(), owner, T0))!.roles.find((r) => r.name === roleName)!.id;
		return { owner, roleId };
	};
	type Team = Awaited<ReturnType<typeof team>>;
	const join = async (t: Team, roleName: string) => {
		const id = await account();
		const link = await createInvite(db(), t.owner, await t.roleId(roleName), T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), id, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return id;
	};
	const save = async (actor: string, title: string, text: string, id?: string | null) => {
		const saved = await saveNewDraft(db(), actor, { id, title, text }, at());
		if (!saved.ok) throw new Error(saved.problem);
		return saved.id;
	};
	const events = () => db().$count(event);

	let w: { A: Team; B: Team; editor: string; viewer: string; other: string };
	beforeAll(async () => {
		opened = await openLocal('memory://');
		const A = await team('Drafts A');
		const B = await team('Drafts B');
		w = {
			A,
			B,
			editor: await join(A, 'Editor'),
			viewer: await join(A, 'Viewer'),
			other: await join(B, 'Editor')
		};
	});
	afterAll(() => opened.close());

	it('saves, updates and opens a draft for its author only, writing no event', async () => {
		const before = await events();
		const id = await save(w.editor, 'Fire drill', '1. Walk out\n');
		expect(id).toMatch(/^[0-9a-f-]{36}$/);
		expect(await save(w.editor, 'Fire drill', '1. Walk out\n2. Count\n', id)).toBe(id);
		expect(await openNewDraft(db(), w.editor, id)).toMatchObject({
			id,
			title: 'Fire drill',
			text: '1. Walk out\n2. Count\n',
			notes: []
		});
		// Nobody else learns it exists: another member, the owner, another team.
		for (const someone of [w.A.owner, w.viewer, w.other]) {
			expect(await openNewDraft(db(), someone, id)).toBeNull();
			expect((await listNewDrafts(db(), someone)).map((d) => d.id)).not.toContain(id);
		}
		expect(await events()).toBe(before);
	});

	it('saving over a draft that is gone starts a new one, so nothing typed is lost', async () => {
		const id = await save(w.editor, 'Gone', 'Text\n');
		expect((await discardNewDraft(db(), w.editor, id)).ok).toBe(true);
		const again = await save(w.editor, 'Gone', 'Text, still\n', id);
		expect(again).not.toBe(id);
		expect((await openNewDraft(db(), w.editor, again))?.text).toBe('Text, still\n');
		// Someone else's id is not theirs to write: they get a draft of their own.
		const theirs = await save(w.A.owner, 'Mine', 'x\n', again);
		expect(theirs).not.toBe(again);
		expect((await openNewDraft(db(), w.editor, again))?.title).toBe('Gone');
	});

	it('an empty title and text keep nothing', async () => {
		const id = await save(w.editor, 'Soon empty', 'x\n');
		const saved = await saveNewDraft(db(), w.editor, { id, title: '  ', text: '\n' }, at());
		expect(saved).toMatchObject({ ok: true, id: null });
		expect(await openNewDraft(db(), w.editor, id)).toBeNull();
		expect(await saveNewDraft(db(), w.editor, { title: '', text: '' }, at())).toMatchObject({
			ok: true,
			id: null
		});
	});

	it('refuses a person who cannot create documents, and text that is too big', async () => {
		expect(await saveNewDraft(db(), w.viewer, { title: 'No', text: 'x' }, at())).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		const big = await saveNewDraft(
			db(),
			w.editor,
			{ title: 'Big', text: 'x'.repeat(200_001) },
			at()
		);
		expect(big.ok).toBe(false);
		expect(
			(await saveNewDraft(db(), w.editor, { title: 'x'.repeat(1_001), text: '' }, at())).ok
		).toBe(false);
	});

	it('lists the latest first, and creating the document removes its draft in the same change', async () => {
		const first = await save(w.editor, 'Older', 'a\n');
		const second = await save(w.editor, 'Newer', 'b\n');
		const list = await listNewDrafts(db(), w.editor);
		expect(list.findIndex((d) => d.id === second)).toBeLessThan(
			list.findIndex((d) => d.id === first)
		);
		const made = await createDocument(
			db(),
			w.editor,
			{ title: 'Newer', text: 'b\n', departmentIds: [], draftId: second },
			at()
		);
		if (!made.ok) throw new Error(made.problem);
		expect(await openNewDraft(db(), w.editor, second)).toBeNull();
		expect(await openNewDraft(db(), w.editor, first)).not.toBeNull();
		// Another person's draft id does nothing to it.
		const ownerDraft = await save(w.A.owner, 'Owner draft', 'o\n');
		const other = await createDocument(
			db(),
			w.editor,
			{ title: 'Not the owner draft', text: '', departmentIds: [], draftId: ownerDraft },
			at()
		);
		expect(other.ok).toBe(true);
		expect(await openNewDraft(db(), w.A.owner, ownerDraft)).not.toBeNull();
	});

	it(`keeps at most ${MAX_NEW_DRAFTS} drafts per person`, async () => {
		const person = await join(w.A, 'Editor');
		const have = (await listNewDrafts(db(), person)).length;
		for (let i = have; i < MAX_NEW_DRAFTS; i++) await save(person, `Many ${i}`, '');
		const refused = await saveNewDraft(db(), person, { title: 'One more', text: '' }, at());
		expect(refused.ok ? '' : refused.problem).toContain('Create or discard');
		const imported = await importNewDraft(db(), person, markdownFile('x.md', '# X\n\ny\n'), at());
		expect(imported.ok).toBe(false);
	});

	it('removing a member removes their drafts of new documents', async () => {
		const leaving = await join(w.A, 'Editor');
		const id = await save(leaving, 'Left behind', 'x\n');
		const removed = await removeMember(db(), w.A.owner, leaving, at());
		expect(removed.ok).toBe(true);
		expect(await db().$count(newDraft, eq(newDraft.id, id!))).toBe(0);
	});

	describe('importing a file (TSK-BD7756, rule 8)', () => {
		it('makes a draft with the title and Markdown, marked as imported', async () => {
			const made = await importNewDraft(
				db(),
				w.editor,
				markdownFile('anything.md', '# Opening the shop\n\n1. Unlock\n2. Lights on\n'),
				at()
			);
			if (!made.ok) throw new Error(made.problem);
			expect(await openNewDraft(db(), w.editor, made.id)).toMatchObject({
				title: 'Opening the shop',
				text: '1. Unlock\n2. Lights on\n',
				notes: []
			});
			expect((await listNewDrafts(db(), w.editor)).find((d) => d.id === made.id)).toMatchObject({
				imported: true
			});
		});

		it('refuses what it cannot read, in words', async () => {
			const made = await importNewDraft(
				db(),
				w.editor,
				{ name: 'tool.exe', type: 'application/octet-stream', bytes: new Uint8Array([0x4d, 0x5a]) },
				at()
			);
			expect(made.ok ? '' : made.problem).toContain('Kairan can import');
		});

		it('gives a taken title the next free number: 2.0, then 3.0, counting own drafts', async () => {
			const made = await createDocument(
				db(),
				w.editor,
				{ title: 'Holiday requests', text: '', departmentIds: [] },
				at()
			);
			if (!made.ok) throw new Error(made.problem);
			const file = markdownFile('h.md', '# Holiday requests\n\nAsk early.\n');
			const titles: string[] = [];
			for (let i = 0; i < 2; i++) {
				const imported = await importNewDraft(db(), w.editor, file, at());
				if (!imported.ok) throw new Error(imported.problem);
				titles.push((await openNewDraft(db(), w.editor, imported.id))!.title);
			}
			expect(titles).toEqual(['Holiday requests 2.0', 'Holiday requests 3.0']);
			// Another team's titles are not counted.
			const elsewhere = await importNewDraft(db(), w.other, file, at());
			if (!elsewhere.ok) throw new Error(elsewhere.problem);
			expect((await openNewDraft(db(), w.other, elsewhere.id))!.title).toBe('Holiday requests');
		});

		it('counts on from a title that already has a number, ignoring case, and never cuts the number', async () => {
			const member = (await memberOf(db(), w.editor))!;
			const made = await createDocument(
				db(),
				w.editor,
				{ title: 'Policy 2.0', text: '', departmentIds: [] },
				at()
			);
			if (!made.ok) throw new Error(made.problem);
			expect(await freeTitle(db(), member, w.editor, 'POLICY 2.0')).toBe('POLICY 3.0');
			expect(await freeTitle(db(), member, w.editor, 'Policy 9.0')).toBe('Policy 9.0');
			const long = 'L'.repeat(100);
			const made2 = await createDocument(
				db(),
				w.editor,
				{ title: long, text: '', departmentIds: [] },
				at()
			);
			if (!made2.ok) throw new Error(made2.problem);
			const next = await freeTitle(db(), member, w.editor, long);
			expect(next.endsWith(' 2.0')).toBe(true);
			expect(new TextEncoder().encode(next).length).toBeLessThanOrEqual(100);
		});

		it('numbers a title another document gave up in a rename, so the draft can be created', async () => {
			const made = await createDocument(
				db(),
				w.A.owner,
				{ title: 'Closing checklist', text: '1. Lock up.\n', departmentIds: [] },
				at()
			);
			if (!made.ok) throw new Error(made.problem);
			const before = (await openOwnerEditor(db(), w.A.owner, made.id))!;
			expect(
				await ownerEdit(
					db(),
					w.A.owner,
					made.id,
					{ text: before.text, baseVersion: before.version, title: 'Closing up' },
					at()
				)
			).toEqual({ ok: true, version: before.version });
			// Links written with the old title still lead to that document, so the import may not take it.
			const imported = await importNewDraft(
				db(),
				w.editor,
				markdownFile('c.md', '# Closing checklist\n\n1. Count the till.\n'),
				at()
			);
			if (!imported.ok) throw new Error(imported.problem);
			const draft = (await openNewDraft(db(), w.editor, imported.id))!;
			expect(draft.title).toBe('Closing checklist 2.0');
			const created = await createDocument(
				db(),
				w.editor,
				{ title: draft.title, text: draft.text, departmentIds: [] },
				at()
			);
			expect(created.ok ? 'created' : created.problem).toBe('created');
		});
	});
});
