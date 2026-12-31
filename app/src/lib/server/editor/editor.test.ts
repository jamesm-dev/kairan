import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_BLOCKS, MAX_DOCUMENT_BYTES, splitBlocks } from '#lib/documents/markdown/index.ts';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openDocument } from '#lib/server/access/index.ts';
import { setDocumentPlacement } from '#lib/server/access/manage.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { document, documentDepartment, draft, event, section } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import {
	NOT_FOUND,
	addToDepartment,
	createDepartment,
	createInvite,
	createTeam,
	joinWithInvite,
	teamOverview
} from '#lib/server/team/index.ts';
import {
	createDocument,
	createPlaces,
	discardDraft,
	openEditor,
	reviewDraft,
	saveDraft,
	submitDraft
} from './index.ts';

const T0 = new Date('2026-12-15T09:00:00Z');
const at = (n: number) => new Date(T0.getTime() + n * 1000);
const SAVED = T0.toISOString();
const STALE = 'This document changed since you started. Look at the changes again.';

const BASE = [
	'## Expense claims',
	'',
	'1. Photograph every receipt on the day',
	'2. File the claim before the end of the month',
	'3. Finance pays within ten working days',
	'',
	'A paragraph.',
	''
].join('\n');

describe('TSK-FA09F5 TSK-04D774 TSK-FF980F writing documents', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let n = 0;
	let tick = 0;

	const person = async () => {
		const email = `editor${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: 'correct horse battery', confirm: 'correct horse battery' },
			T0,
			`e-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	const team = async (name: string) => {
		const owner = await person();
		const made = await createTeam(db(), owner, name, T0);
		if (!made.ok) throw new Error(made.problem);
		const roleId = async (roleName: string) =>
			(await teamOverview(db(), owner, T0))!.roles.find((r) => r.name === roleName)!.id;
		return { owner, roleId, organizationId: made.member.organizationId };
	};
	const join = async (t: Awaited<ReturnType<typeof team>>, roleName: string) => {
		const id = await person();
		const link = await createInvite(db(), t.owner, await t.roleId(roleName), T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), id, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return id;
	};
	const dept = async (t: Awaited<ReturnType<typeof team>>, name: string, roleName: string) => {
		const made = await createDepartment(
			db(),
			t.owner,
			{ name, roleId: await t.roleId(roleName) },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		return made.departmentId;
	};
	const make = async (who: string, title: string, text: string, departmentId: string | null) => {
		const made = await createDocument(
			db(),
			who,
			{ title, text, departmentIds: departmentId ? [departmentId] : [] },
			at(++tick)
		);
		if (!made.ok) throw new Error(made.problem);
		return made.id;
	};
	const sectionsOf = (id: string) =>
		db().select().from(section).where(eq(section.documentId, id)).orderBy(asc(section.position));
	const official = async (id: string) => (await sectionsOf(id)).map((s) => s.text).join('');
	const entries = (id: string) =>
		db().select().from(event).where(eq(event.documentId, id)).orderBy(asc(event.id));
	const refused = (answer: { ok: boolean }, words?: unknown) => {
		expect(answer.ok).toBe(false);
		if (words !== undefined) expect(answer).toMatchObject({ problem: words });
	};

	let w: Awaited<ReturnType<typeof build>>;
	async function build() {
		const A = await team('Editors A');
		const B = await team('Editors B');
		const v = await join(A, 'Viewer');
		const e = await join(A, 'Editor');
		const e2 = await join(A, 'Editor');
		const hr = await dept(A, 'HR', 'Editor');
		const sales = await dept(A, 'Sales', 'Viewer');
		const ops = await dept(A, 'Ops', 'Editor');
		await addToDepartment(db(), A.owner, hr, e, T0);
		await addToDepartment(db(), A.owner, hr, v, T0); // a viewer in an editing department
		await addToDepartment(db(), A.owner, sales, e, T0); // an editor in a viewing department
		await addToDepartment(db(), A.owner, ops, e2, T0);
		const b = await join(B, 'Editor');
		const nobody = await person();
		return { A, B, v, e, e2, b, nobody, hr, sales, ops };
	}
	beforeAll(async () => {
		opened = await openLocal('memory://');
		w = await build();
	});
	afterAll(() => opened.close());

	it('createPlaces: the whole team only by a team role with doc:edit, and the departments that edit', async () => {
		const edits = ['doc:read', 'doc:edit'];
		// The team owner places documents in any department (ADR-0013 rule 11, ADR-0016).
		expect(await createPlaces(db(), w.A.owner)).toMatchObject({
			team: true,
			isOwner: true,
			departments: [
				{ id: w.hr, name: 'HR', permissions: edits },
				{ id: w.ops, name: 'Ops', permissions: edits },
				{ id: w.sales, name: 'Sales', permissions: ['doc:read'] }
			]
		});
		expect(await createPlaces(db(), w.e)).toMatchObject({
			team: true,
			isOwner: false,
			departments: [{ id: w.hr, name: 'HR', permissions: edits }]
		});
		expect(await createPlaces(db(), w.e2)).toMatchObject({
			team: true,
			departments: [{ id: w.ops, name: 'Ops', permissions: edits }]
		});
		// A viewer in HR (an editing department) may write there, and nowhere else.
		expect(await createPlaces(db(), w.v)).toMatchObject({
			team: false,
			departments: [{ id: w.hr, name: 'HR', permissions: edits }]
		});
		const none = {
			team: false,
			departments: [],
			people: [],
			roles: [],
			isOwner: false,
			solo: false
		};
		// An account in no team makes documents of its own, with nobody to choose (ADR-0044).
		expect(await createPlaces(db(), w.nobody)).toEqual({ ...none, solo: true });
		expect(await createPlaces(db(), 'nope')).toEqual(none);
	});

	it('createDocument: refusals, each in words and writing nothing', async () => {
		const before = [await db().$count(document), await db().$count(event)];
		const ok = { title: 'Refusals', text: 'x\n', departmentIds: [] };
		refused(await createDocument(db(), 'nope', ok, T0), NOT_FOUND);
		refused(
			await createDocument(db(), w.v, ok, T0),
			'Pick at least one department: your role cannot open a document to the whole team.'
		);
		// Not in the department, in a department whose role cannot edit, another team's, not an id.
		for (const departmentId of [w.ops, w.sales, '00000000-0000-4000-8000-00000000dead', 'nope'])
			refused(
				await createDocument(db(), w.e, { ...ok, departmentIds: [departmentId] }, T0),
				NOT_FOUND
			);
		refused(await createDocument(db(), w.b, { ...ok, departmentIds: [w.hr] }, T0), NOT_FOUND);
		for (const title of ['', '   ', 'a/b', 'CON', 'x'.repeat(200)])
			refused(await createDocument(db(), w.e, { ...ok, title }, T0));
		refused(
			await createDocument(db(), w.e, { ...ok, text: 'a'.repeat(MAX_DOCUMENT_BYTES + 1) }, T0),
			expect.stringContaining('too long')
		);
		refused(
			await createDocument(db(), w.e, { ...ok, text: 'p\n\n'.repeat(MAX_BLOCKS + 1) }, T0),
			expect.stringContaining('too many')
		);
		expect([await db().$count(document), await db().$count(event)]).toEqual(before);
	});

	it('createDocument: a title is taken in the team whatever the case, but free in another team', async () => {
		await make(w.e, 'Duplicates', 'x\n', null);
		for (const title of ['Duplicates', 'duplicates', 'DUPLICATES', '  duplicates  '])
			refused(
				await createDocument(db(), w.e2, { title, text: '', departmentIds: [] }, T0),
				'There is already a document called \u201cDuplicates\u201d.'.replace(
					'Duplicates',
					title.trim()
				)
			);
		// Even in a department, and for the owner: the rule is the team's.
		refused(
			await createDocument(
				db(),
				w.A.owner,
				{ title: 'duplicates', text: '', departmentIds: [] },
				T0
			)
		);
		expect(
			(await createDocument(db(), w.b, { title: 'Duplicates', text: '', departmentIds: [] }, T0)).ok
		).toBe(true);
	});

	it('createDocument: in the whole team, or in a department the person is in', async () => {
		const id = await make(w.e, 'Made for everyone', BASE, null);
		const [row] = await db().select().from(document).where(eq(document.id, id));
		expect(row).toMatchObject({
			title: 'Made for everyone',
			organizationId: w.A.organizationId,
			version: 1
		});
		expect(await official(id)).toBe(BASE);
		const sections = await sectionsOf(id);
		expect(sections.map((s) => s.position)).toEqual(sections.map((_, i) => i));
		expect(sections.map((s) => s.kind)).toEqual(splitBlocks(BASE).map((b) => b.kind));
		expect(await db().$count(documentDepartment, eq(documentDepartment.documentId, id))).toBe(0);
		// Every state change has its entry: the document, then each section it was made with.
		const made = await entries(id);
		expect(made).toMatchObject([
			{
				type: 'document.created',
				after: 'Made for everyone',
				organizationId: w.A.organizationId,
				documentId: id,
				actorLabel: 'Member 3',
				viaAgent: false
			},
			...sections.map((s) => ({
				type: 'section.added',
				sectionId: s.id,
				after: s.text,
				documentId: id,
				organizationId: w.A.organizationId,
				actorLabel: 'Member 3'
			}))
		]);
		expect(made.length).toBe(1 + splitBlocks(BASE).length);

		const inHr = await make(w.e, 'Made in HR', 'Only HR\n', w.hr);
		expect(
			await db().select().from(documentDepartment).where(eq(documentDepartment.documentId, inHr))
		).toMatchObject([{ departmentId: w.hr }]);
		expect((await entries(inHr)).map((e) => [e.type, e.before, e.after])).toEqual([
			['document.created', null, 'Made in HR'],
			['section.added', null, 'Only HR\n'],
			['document.placed', '', 'HR']
		]);
		// The viewer in HR may write there; the other editor, who is not in HR, cannot see it.
		expect((await openEditor(db(), w.v, inHr))?.official).toBe('Only HR\n');
		expect(await openEditor(db(), w.e2, inHr)).toBeNull();
		// An empty document has no sections, and the title is tidied.
		const empty = await make(w.e, '  Nothing   yet ', '', null);
		expect(await sectionsOf(empty)).toEqual([]);
		expect((await openEditor(db(), w.e, empty))?.document.title).toBe('Nothing yet');
		expect(await openEditor(db(), w.e, empty)).toMatchObject({ official: '', draft: null });
	});

	it('openEditor: the same null for everything the person may not edit', async () => {
		const open = await make(w.e, 'Open editor', 'Hello\n', null);
		const inHr = await make(w.e, 'Open editor in HR', 'HR\n', w.hr);
		const foreign = await make(w.b, 'Open editor foreign', 'B\n', null);
		const answers = [
			await openEditor(db(), w.v, open), // a viewer
			await openEditor(db(), w.A.owner, inHr), // the owner only reads a department's document
			await openEditor(db(), w.e2, inHr), // not in the department
			await openEditor(db(), w.e, foreign), // another team's
			await openEditor(db(), w.b, open),
			await openEditor(db(), w.nobody, open),
			await openEditor(db(), w.e, 'nope'),
			await openEditor(db(), w.e, '00000000-0000-4000-8000-00000000dead'),
			await openEditor(db(), 'nope', open)
		];
		expect(answers).toEqual(answers.map(() => null));
		expect(await openEditor(db(), w.e, open)).toMatchObject({
			document: { id: open, title: 'Open editor', version: 1 },
			official: 'Hello\n',
			draft: null,
			stale: false
		});
	});

	it('openEditor: lists the documents of the team the person can read, this one included', async () => {
		const here = await make(w.e, 'Links here', 'x\n', null);
		const readable = await make(w.e, 'Links readable', 'x\n', null);
		const hidden = await make(w.e, 'Links hidden', 'x\n', w.hr);
		const foreign = await make(w.b, 'Links hidden abroad', 'x\n', null);
		const view = (await openEditor(db(), w.e2, here))!;
		const ids = view.links.map((l) => l.id);
		expect(ids).toContain(readable);
		expect(ids).toContain(here);
		expect(ids).not.toContain(hidden);
		expect(ids).not.toContain(foreign);
		expect(view.links.find((l) => l.id === readable)).toEqual({
			id: readable,
			title: 'Links readable'
		});
	});

	it('saveDraft and discardDraft: private, no entry, refused without doc:edit or when too big', async () => {
		const id = await make(w.e, 'Drafts', 'Official\n', null);
		const entriesBefore = await entries(id);
		refused(await saveDraft(db(), w.v, id, { text: 'x', baseVersion: 1 }, T0), NOT_FOUND);
		refused(await saveDraft(db(), w.b, id, { text: 'x', baseVersion: 1 }, T0), NOT_FOUND);
		refused(await saveDraft(db(), w.e, 'nope', { text: 'x', baseVersion: 1 }, T0), NOT_FOUND);
		refused(
			await saveDraft(
				db(),
				w.e,
				id,
				{ text: 'a'.repeat(MAX_DOCUMENT_BYTES + 1), baseVersion: 1 },
				T0
			)
		);
		refused(
			await saveDraft(db(), w.e, id, { text: 'p\n\n'.repeat(MAX_BLOCKS + 1), baseVersion: 1 }, T0)
		);
		for (const baseVersion of [0, 2, 1.5, NaN])
			refused(await saveDraft(db(), w.e, id, { text: 'x', baseVersion }, T0));
		expect(await db().$count(draft, eq(draft.documentId, id))).toBe(0);

		expect(
			await saveDraft(db(), w.e, id, { text: 'Mine\r\nline\n', baseVersion: 1 }, at(5))
		).toEqual({
			ok: true
		});
		expect(await openEditor(db(), w.e, id)).toMatchObject({
			official: 'Official\n',
			draft: { text: 'Mine\nline\n', baseVersion: 1, savedAt: at(5) },
			stale: false
		});
		// Saving again replaces it.
		await saveDraft(db(), w.e, id, { text: 'Mine, again\n', baseVersion: 1 }, at(6));
		expect(await db().$count(draft, eq(draft.documentId, id))).toBe(1);

		// Another editor sees the official text and no draft; nothing of it shows anywhere.
		const theirs = await openEditor(db(), w.e2, id);
		expect(theirs).toMatchObject({ official: 'Official\n', draft: null, stale: false });
		expect(await reviewDraft(db(), w.e2, id)).toBeNull();
		refused(
			await submitDraft(db(), w.e2, id, { reason: 'Because', baseVersion: 1, savedAt: SAVED }, T0),
			'You have no draft of this document to submit.'
		);
		expect(await discardDraft(db(), w.e2, id)).toEqual({ ok: true });
		expect(await openEditor(db(), w.e, id)).toMatchObject({ draft: { text: 'Mine, again\n' } });
		// Their own pages: the document shows that its reader has a draft, and nobody else.
		expect((await openDocument(db(), w.e, id))?.hasDraft).toBe(true);
		expect((await openDocument(db(), w.e2, id))?.hasDraft).toBe(false);
		expect((await openDocument(db(), w.v, id))?.hasDraft).toBe(false);

		// Discard: refused without doc:edit, ok when there is nothing, and writes no entry.
		refused(await discardDraft(db(), w.v, id), NOT_FOUND);
		expect(await discardDraft(db(), w.e, id)).toEqual({ ok: true });
		expect(await discardDraft(db(), w.e, id)).toEqual({ ok: true });
		expect(await openEditor(db(), w.e, id)).toMatchObject({ draft: null });
		expect(await entries(id)).toEqual(entriesBefore);
	});

	it('reviewDraft: null without a draft or doc:edit, else the changes', async () => {
		const id = await make(w.e, 'Review', BASE, null);
		expect(await reviewDraft(db(), w.e, id)).toBeNull();
		await saveDraft(db(), w.e, id, { text: BASE, baseVersion: 1 }, T0);
		expect(await reviewDraft(db(), w.e, id)).toEqual({
			baseVersion: 1,
			savedAt: T0.toISOString(),
			changes: [],
			renumbered: [],
			replaces: [],
			stale: false
		});
		expect(await reviewDraft(db(), w.v, id)).toBeNull();
		expect(await reviewDraft(db(), w.b, id)).toBeNull();
		await saveDraft(
			db(),
			w.e,
			id,
			{ text: BASE.replace('end of', 'start of'), baseVersion: 1 },
			T0
		);
		const review = (await reviewDraft(db(), w.e, id))!;
		expect(review.stale).toBe(false);
		expect(review.changes).toMatchObject([
			{ type: 'edit', before: '2. File the claim before the end of the month\n' }
		]);
	});

	it('submitDraft: refusals write nothing', async () => {
		const id = await make(w.e, 'Submit refusals', BASE, null);
		const changed = BASE.replace('end of', 'start of');
		const state = async () => [
			await official(id),
			await db().$count(event, eq(event.documentId, id)),
			(await openEditor(db(), w.e, id))?.document.version
		];
		const before = await state();
		const submit = (who: string, reason: string, baseVersion = 1) =>
			submitDraft(db(), who, id, { reason, baseVersion, savedAt: SAVED }, T0);

		refused(await submit(w.v, 'Because'), NOT_FOUND);
		refused(await submit(w.b, 'Because'), NOT_FOUND);
		refused(await submit(w.e, 'Because'), 'You have no draft of this document to submit.');
		await saveDraft(db(), w.e, id, { text: changed, baseVersion: 1 }, T0);
		for (const reason of ['', '   ', 'x'.repeat(501), undefined as unknown as string])
			refused(await submit(w.e, reason), 'Say why you are making this change.');
		refused(await submit(w.e, 'Because', 2), STALE);
		refused(await submit(w.e, 'Because', 0), STALE);
		// Someone else's draft is theirs: this person has none.
		refused(await submit(w.e2, 'Because'), 'You have no draft of this document to submit.');
		// A draft equal to the official text, or differing only in blank lines at the end.
		await saveDraft(db(), w.e, id, { text: BASE, baseVersion: 1 }, T0);
		refused(await submit(w.e, 'Because'), 'Nothing has changed.');
		await saveDraft(db(), w.e, id, { text: `${BASE}\n\n`, baseVersion: 1 }, T0);
		refused(await submit(w.e, 'Because'), 'Nothing has changed.');
		expect(await state()).toEqual(before);
	});

	it('submitDraft: edit, add, remove and move become official, with an entry each', async () => {
		const id = await make(w.e, 'Submit changes', BASE, null);
		const base = await sectionsOf(id);
		const draftText = [
			'A paragraph.',
			'',
			'## Expense claims',
			'',
			'1. Photograph every receipt on the day',
			'2. File the claim before the 5th of the month',
			'',
			'Brand new closing words.',
			''
		].join('\n');
		await saveDraft(db(), w.e, id, { text: draftText, baseVersion: 1 }, T0);
		const review = (await reviewDraft(db(), w.e, id))!;
		expect(review.changes.map((c) => c.type).sort()).toEqual(
			['add', 'edit', 'edit', 'move', 'remove'].sort()
		);

		const done = await submitDraft(
			db(),
			w.e,
			id,
			{ reason: '  Receipts first.  ', baseVersion: 1, savedAt: SAVED },
			at(50)
		);
		expect(done).toEqual({ ok: true, version: 2 });

		expect(await official(id)).toBe(draftText);
		const now = await sectionsOf(id);
		expect(now.map((s) => s.position)).toEqual(now.map((_, i) => i));
		expect(now.map((s) => s.kind)).toEqual(splitBlocks(draftText).map((b) => b.kind));
		const byId = (rows: typeof base, i: number) => rows[i]!.id;
		// Edited and moved sections keep their id; the removed one is gone; the new one has a new id.
		expect(now[0]!.id).toBe(byId(base, 4)); // the paragraph, moved to the top
		expect(now[1]!.id).toBe(byId(base, 0)); // the heading
		expect(now[2]!.id).toBe(byId(base, 1));
		expect(now[3]!.id).toBe(byId(base, 2)); // edited in place
		expect(base.map((b) => b.id)).not.toContain(now[4]!.id);
		expect(now.map((s) => s.id)).not.toContain(byId(base, 3));

		const [row] = await db().select().from(document).where(eq(document.id, id));
		expect(row!.version).toBe(2);
		expect(await db().$count(draft, eq(draft.documentId, id))).toBe(0);
		expect(await openEditor(db(), w.e, id)).toMatchObject({
			draft: null,
			stale: false,
			document: { version: 2 }
		});

		const made = (await entries(id)).filter(
			(e) => e.type.startsWith('section.') && e.reason !== null
		);
		expect(made.map((e) => e.type).sort()).toEqual(
			[
				'section.added',
				'section.edited',
				'section.edited',
				'section.moved',
				'section.removed'
			].sort()
		);
		for (const e of made) {
			expect(e).toMatchObject({
				documentId: id,
				organizationId: w.A.organizationId,
				actorLabel: 'Member 3',
				reason: 'Receipts first.',
				at: at(50),
				viaAgent: false
			});
			expect(e.sectionId).not.toBeNull();
		}
		const of = (type: string) => made.filter((e) => e.type === type);
		expect(of('section.removed')).toMatchObject([
			{
				sectionId: byId(base, 3),
				before: '3. Finance pays within ten working days\n\n',
				after: null
			}
		]);
		expect(of('section.added')).toMatchObject([
			{ sectionId: now[4]!.id, before: null, after: 'Brand new closing words.\n' }
		]);
		expect(of('section.moved')).toMatchObject([
			{ sectionId: byId(base, 4), before: '4', after: '0' }
		]);
		expect(of('section.edited').find((e) => e.sectionId === byId(base, 2))).toMatchObject({
			before: '2. File the claim before the end of the month\n',
			after: '2. File the claim before the 5th of the month\n\n'
		});
	});

	it('submitDraft: a stale base is refused until the draft is saved again on the new version', async () => {
		const id = await make(w.e, 'Stale', BASE, null);
		await saveDraft(
			db(),
			w.e,
			id,
			{ text: BASE.replace('end of', 'start of'), baseVersion: 1 },
			T0
		);
		await saveDraft(db(), w.e2, id, { text: BASE.replace('ten', 'five'), baseVersion: 1 }, T0);
		expect(
			await submitDraft(
				db(),
				w.e2,
				id,
				{ reason: 'Faster pay', baseVersion: 1, savedAt: SAVED },
				T0
			)
		).toEqual({ ok: true, version: 2 });

		const mine = (await openEditor(db(), w.e, id))!;
		expect(mine).toMatchObject({
			stale: true,
			draft: { baseVersion: 1 },
			document: { version: 2 }
		});
		expect(await reviewDraft(db(), w.e, id)).toMatchObject({ baseVersion: 1, stale: true });
		refused(
			await submitDraft(db(), w.e, id, { reason: 'Mine', baseVersion: 1, savedAt: SAVED }, T0),
			STALE
		);
		refused(
			await submitDraft(db(), w.e, id, { reason: 'Mine', baseVersion: 2, savedAt: SAVED }, T0),
			STALE
		);
		// Saving without rebase keeps the old base; with it, the draft starts from the new version.
		await saveDraft(db(), w.e, id, { text: mine.draft!.text, baseVersion: 2 }, T0);
		expect((await openEditor(db(), w.e, id))!.draft!.baseVersion).toBe(1);
		await saveDraft(db(), w.e, id, { text: mine.draft!.text, baseVersion: 2, rebase: true }, T0);
		expect((await openEditor(db(), w.e, id))!.stale).toBe(false);
		expect(
			await submitDraft(db(), w.e, id, { reason: 'Mine', baseVersion: 2, savedAt: SAVED }, T0)
		).toEqual({
			ok: true,
			version: 3
		});
	});

	it('submitDraft: a draft saved again since it was reviewed is refused, writing nothing', async () => {
		const id = await make(w.e, 'Saved elsewhere', BASE, null);
		await saveDraft(
			db(),
			w.e,
			id,
			{ text: BASE.replace('end of', 'start of'), baseVersion: 1 },
			at(1)
		);
		const reviewed = (await reviewDraft(db(), w.e, id))!.savedAt;
		expect(reviewed).toBe(at(1).toISOString());
		// Another tab saves different text after the review.
		await saveDraft(db(), w.e, id, { text: BASE.replace('ten', 'five'), baseVersion: 1 }, at(2));
		const before = await entries(id);
		const moved = 'Your draft changed since you looked at the changes. Look at them again.';
		refused(
			await submitDraft(
				db(),
				w.e,
				id,
				{ reason: 'Mine', baseVersion: 1, savedAt: reviewed },
				at(3)
			),
			moved
		);
		refused(
			await submitDraft(
				db(),
				w.e,
				id,
				{ reason: 'Mine', baseVersion: 1, savedAt: undefined as never },
				at(3)
			),
			moved
		);
		expect(await entries(id)).toEqual(before);
		expect(await official(id)).toBe(BASE);
		// Reviewed again, it goes through.
		const again = (await reviewDraft(db(), w.e, id))!.savedAt;
		expect(
			await submitDraft(db(), w.e, id, { reason: 'Mine', baseVersion: 1, savedAt: again }, at(4))
		).toEqual({ ok: true, version: 2 });
	});

	it('submitDraft: of two people submitting from one version, one wins', async () => {
		const id = await make(w.e, 'Race', BASE, null);
		await saveDraft(
			db(),
			w.e,
			id,
			{ text: BASE.replace('end of', 'start of'), baseVersion: 1 },
			T0
		);
		await saveDraft(db(), w.e2, id, { text: BASE.replace('ten', 'five'), baseVersion: 1 }, T0);
		const results = await Promise.all([
			submitDraft(db(), w.e, id, { reason: 'One', baseVersion: 1, savedAt: SAVED }, T0),
			submitDraft(db(), w.e2, id, { reason: 'Two', baseVersion: 1, savedAt: SAVED }, T0)
		]);
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.filter((r) => !r.ok)).toMatchObject([{ problem: STALE }]);
		const [row] = await db().select().from(document).where(eq(document.id, id));
		expect(row!.version).toBe(2);
		const edited = (await entries(id)).filter((e) => e.type === 'section.edited');
		expect(edited).toHaveLength(1);
	});

	it('links in the official text resolve only to readable documents of the same team', async () => {
		const readable = await make(w.e, 'Link readable', 'x\n', null);
		const hidden = await make(w.e, 'Link hidden', 'x\n', w.hr);
		const foreign = await make(w.b, 'Link foreign', 'x\n', null);
		const source = await make(
			w.e,
			'Link source',
			'See [[Link readable]], [[link READABLE]], [[Link hidden]], [[Link foreign]] and [[Nothing here]].\n',
			null
		);
		const html = async (who: string) => (await openDocument(db(), who, source))!.document.html;
		// e2 is not in HR: the hidden document, another team's and an unknown one are plain text.
		const seen = await html(w.e2);
		expect(seen).toContain(`href="/documents/${readable}"`);
		expect(seen).not.toContain(hidden);
		expect(seen).not.toContain(foreign);
		expect(seen).toContain('Link hidden');
		expect(seen.match(/href="\/documents\//g)).toHaveLength(2);
		// e is in HR, so reads the hidden one too.
		const mine = await html(w.e);
		expect(mine).toContain(`href="/documents/${hidden}"`);
		expect(mine).not.toContain(foreign);
		const view = (await openDocument(db(), w.e2, source))!.document;
		expect(view).toMatchObject({ version: 1, steps: 0 });
		expect(view.markdown).toContain('[[Link hidden]]');
	});

	it('a document moved into a department the editor is not in no longer opens in the editor', async () => {
		const id = await make(w.e2, 'Moved away', 'x\n', null);
		expect(await openEditor(db(), w.e2, id)).not.toBeNull();
		const moved = await setDocumentPlacement(
			db(),
			w.A.owner,
			id,
			{ departmentIds: [w.hr], confirmed: true },
			T0
		);
		expect(moved.ok).toBe(true);
		expect(await openEditor(db(), w.e2, id)).toBeNull();
		refused(await saveDraft(db(), w.e2, id, { text: 'y', baseVersion: 1 }, T0), NOT_FOUND);
		expect(
			await db()
				.select({ id: draft.documentId })
				.from(draft)
				.where(and(eq(draft.documentId, id), eq(draft.accountId, w.e2)))
		).toEqual([]);
	});
});
