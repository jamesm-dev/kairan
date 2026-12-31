import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
	linkTargets,
	listArchivedFor,
	listDocumentsFor,
	openDocument
} from '#lib/server/access/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { document, draft, event } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument, openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { advanceDocument, openAsDraft, takeBack } from '#lib/server/rounds/index.ts';
import { waitingFor } from '#lib/server/rounds/pending.ts';
import { shops, T0, TEXT, at } from '#lib/server/rounds/shop.fixture.ts';
import { setDocumentPlacement } from '#lib/server/access/manage.ts';
import {
	addToDepartment,
	createDepartment,
	createRole,
	deleteDepartment,
	NOT_FOUND,
	teamOverview
} from '#lib/server/team/index.ts';
import { archiveDocument, ARCHIVED, restoreDocument, RESTORED, WAITING } from './archive.ts';
import { documentHistory } from './history.ts';
import { readDocument } from './read.ts';

// Lets a test run something just after the next access check, to play another person acting in between.
const between: { run: (() => Promise<void>) | null } = { run: null };
vi.mock('#lib/server/access/index.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/server/access/index.ts')>();
	return {
		...actual,
		permissionsOn: async (...args: Parameters<typeof actual.permissionsOn>) => {
			const found = await actual.permissionsOn(...args);
			const run = between.run;
			between.run = null;
			await run?.();
			return found;
		}
	};
});

describe('TSK-20EB87 archiving a document and bringing it back', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	const { shop, submit, only } = shops(db);

	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const entries = (id: string) =>
		db().select().from(event).where(eq(event.documentId, id)).orderBy(asc(event.id));
	const archivedAt = async (id: string) =>
		(await db().select({ at: document.archivedAt }).from(document).where(eq(document.id, id)))[0]!
			.at;

	/** A team with a keeper (doc:delete), a viewer and a document that links to a second one. */
	async function team() {
		const s = await shop(['Viewer'], { gated: false });
		const keeper = await keeperOf(s);
		return { ...s, keeper, viewer: s.people[0]! };
	}
	/** Someone whose role holds doc:delete (and so reads). */
	async function keeperOf(s: { owner: string; join: (role: string) => Promise<string> }) {
		const role = await createRole(
			db(),
			s.owner,
			{ name: 'Keeper', permissions: ['doc:read', 'doc:delete'] },
			T0
		);
		if (!role.ok) throw new Error(role.problem);
		return s.join('Keeper');
	}

	it('archives for someone holding doc:delete: out of every list, the record kept, and says why', async () => {
		const s = await team();
		const before = await entries(s.id);
		const text = (await readDocument(db(), s.id))!.markdown;
		expect(await listDocumentsFor(db(), s.keeper)).toHaveLength(1);

		expect(
			await archiveDocument(db(), s.keeper, s.id, { reason: '  Out of date  ' }, at(1))
		).toEqual({
			ok: true
		});
		expect((await archivedAt(s.id))?.getTime()).toBe(at(1).getTime());

		const written = (await entries(s.id)).slice(before.length);
		expect(written).toHaveLength(1);
		expect(written[0]).toMatchObject({
			type: ARCHIVED,
			viaAgent: false,
			organizationId: s.orgId,
			reason: 'Out of date'
		});
		expect(written[0]!.at.getTime()).toBe(at(1).getTime());
		// Gone from every list, for everyone, but not from the record or its address.
		for (const who of [s.owner, s.keeper, s.viewer]) {
			expect(await listDocumentsFor(db(), who)).toEqual([]);
			expect(await linkTargets(db(), who, s.orgId)).toEqual([]);
		}
		expect((await listArchivedFor(db(), s.keeper))!.map((d) => d.id)).toEqual([s.id]);
		expect(await listArchivedFor(db(), s.viewer)).toBeNull();
		expect(await listArchivedFor(db(), s.owner)).toBeNull();
		const page = (await openDocument(db(), s.viewer, s.id))!;
		expect(page.document.archivedAt).not.toBeNull();
		expect(page.document.markdown).toBe(text);
		expect(page.permissions).toEqual(['doc:read']);
		expect((await openDocument(db(), s.keeper, s.id))!.permissions).toContain('doc:delete');
		const history = (await documentHistory(db(), s.viewer, s.id))!;
		expect(history.entries[0]).toMatchObject({ title: 'Archived it', reason: 'Out of date' });
		// Already archived.
		expect((await archiveDocument(db(), s.keeper, s.id, {}, at(2))).ok).toBe(false);
	});

	it('brings it back with the same text and record, into every list', async () => {
		const s = await team();
		await archiveDocument(db(), s.keeper, s.id, {}, at(1));
		const after = (await entries(s.id)).length;
		expect(await restoreDocument(db(), s.keeper, s.id, { reason: 'Needed again' }, at(2))).toEqual({
			ok: true
		});
		expect(await archivedAt(s.id)).toBeNull();
		const written = (await entries(s.id)).slice(after);
		expect(written.map((e) => [e.type, e.reason])).toEqual([[RESTORED, 'Needed again']]);
		for (const who of [s.owner, s.keeper, s.viewer])
			expect((await listDocumentsFor(db(), who)).map((d) => d.id)).toEqual([s.id]);
		expect((await linkTargets(db(), s.keeper, s.orgId)).map((t) => t.id)).toEqual([s.id]);
		expect((await readDocument(db(), s.id))!.markdown).toBe(TEXT);
		expect(await listArchivedFor(db(), s.keeper)).toEqual([]);
		const history = (await documentHistory(db(), s.viewer, s.id))!;
		expect(history.entries.slice(0, 2).map((e) => e.title)).toEqual([
			'Brought it back',
			'Archived it'
		]);
		// Not archived any more.
		expect((await restoreDocument(db(), s.keeper, s.id, {}, at(3))).ok).toBe(false);
	});

	it('is refused without doc:delete: no change, no entry', async () => {
		const s = await team();
		const before = (await entries(s.id)).length;
		for (const who of [s.viewer, s.owner, s.people[0]!]) {
			const refused = await archiveDocument(db(), who, s.id, {}, at(1));
			expect(refused.ok).toBe(false);
		}
		expect((await archiveDocument(db(), s.keeper, 'nope', {}, at(1))).ok).toBe(false);
		expect(await archivedAt(s.id)).toBeNull();
		expect((await entries(s.id)).length).toBe(before);
		await archiveDocument(db(), s.keeper, s.id, {}, at(2));
		const after = (await entries(s.id)).length;
		for (const who of [s.viewer, s.owner])
			expect((await restoreDocument(db(), who, s.id, {}, at(3))).ok).toBe(false);
		expect(await archivedAt(s.id)).not.toBeNull();
		expect((await entries(s.id)).length).toBe(after);
	});

	it('refuses a reason that is too long', async () => {
		const s = await team();
		const long = await archiveDocument(db(), s.keeper, s.id, { reason: 'x'.repeat(501) }, at(1));
		expect(long.ok).toBe(false);
		expect(await archivedAt(s.id)).toBeNull();
	});

	it('is read-only while archived: no draft, no submission, no owner edit; open again once restored', async () => {
		const s = await shop(['Editor'], { gated: false });
		const keeper = await keeperOf(s);
		const editor = s.people[0]!;
		const more = `${TEXT}4. Sweep\n`;
		// A draft saved before, and the editor open.
		expect(await saveDraft(db(), editor, s.id, { text: more, baseVersion: 1 }, at(1))).toEqual({
			ok: true
		});
		expect(await openEditor(db(), editor, s.id)).not.toBeNull();
		const events = (await entries(s.id)).length;
		await archiveDocument(db(), keeper, s.id, {}, at(2));

		expect(await openEditor(db(), editor, s.id)).toBeNull();
		expect(
			await saveDraft(db(), editor, s.id, { text: `${more}5. Lock\n`, baseVersion: 1 }, at(3))
		).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(
			await submitDraft(
				db(),
				editor,
				s.id,
				{ reason: 'More', baseVersion: 1, savedAt: at(1).toISOString() },
				at(3)
			)
		).toEqual({ ok: false, problem: NOT_FOUND });
		expect((await ownerEdit(db(), s.owner, s.id, { text: more, baseVersion: 1 }, at(3))).ok).toBe(
			false
		);
		expect((await readDocument(db(), s.id))!.markdown).toBe(TEXT);
		expect((await entries(s.id)).length).toBe(events + 1);

		await restoreDocument(db(), keeper, s.id, {}, at(4));
		expect(await openEditor(db(), editor, s.id)).not.toBeNull();
		expect((await ownerEdit(db(), s.owner, s.id, { text: more, baseVersion: 1 }, at(5))).ok).toBe(
			true
		);
	});

	it('refuses a save or a submission that passed its check just before the archive committed', async () => {
		const s = await shop(['Editor'], { gated: false });
		const keeper = await keeperOf(s);
		const editor = s.people[0]!;
		const more = `${TEXT}4. Sweep\n`;
		const archive = async () => {
			expect((await archiveDocument(db(), keeper, s.id, {}, at(2))).ok).toBe(true);
		};
		const drafts = () => db().$count(draft, eq(draft.documentId, s.id));

		// A save: the check passes, the archive commits, the save writes nothing.
		between.run = archive;
		expect(await saveDraft(db(), editor, s.id, { text: more, baseVersion: 1 }, at(1))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await drafts()).toBe(0);
		await restoreDocument(db(), keeper, s.id, {}, at(3));

		// A submission: the same, with the text and the record left as they were.
		expect(await saveDraft(db(), editor, s.id, { text: more, baseVersion: 1 }, at(4))).toEqual({
			ok: true
		});
		const events = (await entries(s.id)).length;
		between.run = archive;
		expect(
			await submitDraft(
				db(),
				editor,
				s.id,
				{ reason: 'More', baseVersion: 1, savedAt: at(4).toISOString() },
				at(5)
			)
		).toEqual({ ok: false, problem: NOT_FOUND });
		expect((await readDocument(db(), s.id))!.markdown).toBe(TEXT);
		expect((await readDocument(db(), s.id))!.version).toBe(1);
		expect(await drafts()).toBe(1);
		// Only the archive itself was recorded.
		expect((await entries(s.id)).length).toBe(events + 1);
	});

	it('refuses with the same answer as for a missing document when the person may not, or it is not there', async () => {
		const s = await team();
		const missing = '00000000-0000-4000-8000-00000000dead';
		for (const [who, id] of [
			[s.viewer, s.id],
			[s.owner, s.id],
			[s.keeper, missing],
			[s.keeper, 'nope']
		] as const) {
			expect(await archiveDocument(db(), who, id, {}, at(1))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
			expect(await restoreDocument(db(), who, id, {}, at(1))).toEqual({
				ok: false,
				problem: NOT_FOUND
			});
		}
	});

	it('settles a change whose time was up before archiving, then archives', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: true });
		const keeper = await keeperOf(s);
		const editor = s.people[0]!;
		const sent = await submit(s, editor, `${TEXT}4. Sweep\n`, 'More', at(1));
		expect(sent).toMatchObject({ ok: true, waiting: true });
		// While it waits, archiving is refused.
		expect(await archiveDocument(db(), keeper, s.id, {}, at(2))).toEqual({
			ok: false,
			problem: WAITING
		});
		// Its time was up: it is settled first, and nothing waits any more.
		expect(await archiveDocument(db(), keeper, s.id, {}, at(100))).toEqual({ ok: true });
		expect((await only(s)).status).not.toBe('waiting');
		expect(await archivedAt(s.id)).not.toBeNull();
	});

	it('leaves a change that went back alone while archived: it cannot be opened, and can once restored', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: true });
		const keeper = await keeperOf(s);
		const author = s.people[0]!;
		await submit(s, author, `${TEXT}4. Sweep\n`, 'More', at(1));
		const change = await only(s);
		expect(await takeBack(db(), author, s.id, change.id, at(2))).toEqual({ ok: true });
		expect((await waitingFor(db(), author, at(3))).back.map((d) => d.id)).toEqual([s.id]);

		expect((await archiveDocument(db(), keeper, s.id, {}, at(4))).ok).toBe(true);
		// Out of the Dashboard's lists too.
		expect(await waitingFor(db(), author, at(5))).toEqual({ answer: [], settle: [], back: [] });
		expect(await openAsDraft(db(), author, s.id, change.id, at(5))).toEqual({
			ok: false,
			problem: NOT_FOUND
		});
		expect(await only(s)).toMatchObject({ status: 'back', handledAt: null });
		expect((await only(s)).text).not.toBeNull();
		expect(await db().$count(draft, eq(draft.documentId, s.id))).toBe(0);

		await restoreDocument(db(), keeper, s.id, {}, at(6));
		expect((await waitingFor(db(), author, at(7))).back.map((d) => d.id)).toEqual([s.id]);
		expect(await openAsDraft(db(), author, s.id, change.id, at(7))).toEqual({ ok: true });
	});

	it('leaves archived documents out of what waits for answers', async () => {
		const s = await shop(['Editor', 'Approver'], { gated: true });
		const [author, approver] = s.people as [string, string];
		await submit(s, author, `${TEXT}4. Sweep\n`, 'More', at(1));
		expect((await waitingFor(db(), approver, at(2))).answer.map((d) => d.id)).toEqual([s.id]);
		// Archived directly: archiving itself is refused while a change waits.
		await db()
			.update(document)
			.set({ archivedAt: at(3) })
			.where(eq(document.id, s.id));
		expect((await waitingFor(db(), approver, at(4))).answer).toEqual([]);
		await advanceDocument(db(), s.id, at(100));
	});

	it('is refused, in words, while a change waits for approval', async () => {
		const s = await shop(['Editor'], { gated: true });
		const keeper = await keeperOf(s);
		const editor = s.people[0]!;
		const saved = await saveDraft(
			db(),
			editor,
			s.id,
			{ text: `${TEXT}4. Sweep\n`, baseVersion: 1 },
			at(1)
		);
		expect(saved.ok).toBe(true);
		const sent = await submitDraft(
			db(),
			editor,
			s.id,
			{ reason: 'More', baseVersion: 1, savedAt: at(1).toISOString() },
			at(1)
		);
		expect(sent).toMatchObject({ ok: true, waiting: true });
		expect(await archiveDocument(db(), keeper, s.id, {}, at(1))).toEqual({
			ok: false,
			problem: WAITING
		});
		expect(await archivedAt(s.id)).toBeNull();
	});

	it('draws links to an archived document as plain text, and as links again once restored', async () => {
		const s = await team();
		const made = await createDocument(
			db(),
			s.owner,
			{ title: 'Linker', text: `${TEXT}\nSee [[Shop rules]] for more.\n`, departmentIds: [] },
			at(1)
		);
		if (!made.ok) throw new Error(made.problem);
		const html = async () => String((await openDocument(db(), s.viewer, made.id))!.document.html);
		expect(await html()).toContain(`href="/documents/${s.id}"`);
		await archiveDocument(db(), s.keeper, s.id, {}, at(2));
		const plain = await html();
		expect(plain).not.toContain(`/documents/${s.id}`);
		expect(plain).toContain('Shop rules');
		await restoreDocument(db(), s.keeper, s.id, {}, at(3));
		expect(await html()).toContain(`href="/documents/${s.id}"`);
	});

	it('leaves the Team page department lists, and still counts as held', async () => {
		const s = await team();
		const dept = await createDepartment(
			db(),
			s.owner,
			{ name: 'Shop', roleId: await s.roleId('Keeper') },
			T0
		);
		if (!dept.ok) throw new Error(dept.problem);
		const placed = await setDocumentPlacement(
			db(),
			s.owner,
			s.id,
			{ departmentIds: [dept.departmentId], confirmed: true },
			at(1)
		);
		expect(placed.ok).toBe(true);
		const listed = async () =>
			(await teamOverview(db(), s.owner, at(2)))!.departments.find(
				(d) => d.id === dept.departmentId
			)!;
		expect((await listed()).documents.map((d: { id: string }) => d.id)).toEqual([s.id]);
		await addToDepartment(db(), s.owner, dept.departmentId, s.keeper, T0);
		expect(await listDocumentsFor(db(), s.keeper)).toHaveLength(1);
		expect((await archiveDocument(db(), s.keeper, s.id, {}, at(3))).ok).toBe(true);
		expect((await listed()).documents).toEqual([]);
		expect(await listed()).toMatchObject({ documentCount: 1, archivedCount: 1 });
		const refused = await deleteDepartment(db(), s.owner, dept.departmentId, at(4));
		expect(refused).toMatchObject({ ok: false });
		expect(!refused.ok && refused.problem).toContain('1 archived');
	});
});
