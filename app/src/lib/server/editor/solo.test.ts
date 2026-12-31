import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { deleteAccount } from '#lib/server/accounts/delete.ts';
import {
	listDocumentsFor,
	listOwnDocumentsFor,
	listArchivedFor,
	openDocument,
	permissionsOn,
	readableDocumentIds
} from '#lib/server/access/index.ts';
import { COPIED } from '#lib/server/backup/columns.ts';
import { rowsOf } from '#lib/server/backup/export.ts';
import { drainAll } from '#lib/server/checks/worker.ts';
import { createToken } from '#lib/server/agents/tokens.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { checkEntry, document, event } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { archiveDocument, restoreDocument } from '#lib/server/documents/archive.ts';
import { downloadDocument } from '#lib/server/documents/download/index.ts';
import { DEMO_DOCUMENT_ID } from '#lib/server/documents/demo-id.ts';
import { enqueueDirectCheck } from '#lib/server/rounds/pass.ts';
import {
	createInvite,
	createRole,
	createTeam,
	joinWithInvite,
	memberOf,
	removeMember,
	teamOverview
} from '#lib/server/team/index.ts';
import {
	createDocument,
	createPlaces,
	openEditor,
	reviewDraft,
	saveDraft,
	SOLO_LABEL,
	submitDraft
} from './index.ts';
import { openOwnerEditor, ownerEdit } from './owner.ts';
import { importNewDraft } from './new-drafts.ts';

const T0 = new Date('2026-12-21T09:00:00Z');
const PASSWORD = 'correct horse battery';

/**
 * TSK-E287C9, TSK-1EF96C, ADR-0044 rules 5 to 7 and 9: a solo document has no team and names its owner. Only that
 * owner reads or changes it; a change is official at once, through record(); nothing is ever checked by an AI;
 * a solo account that joins a team keeps its documents apart, and a team's full copy never holds them.
 */
describe('ADR-0044 solo documents', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let n = 0;
	let tick = 0;
	const at = () => new Date(T0.getTime() + ++tick * 1000);

	const person = async () => {
		const made = await createAccount(
			db(),
			{ email: `solo${++n}@example.com`, password: PASSWORD, confirm: PASSWORD },
			T0,
			`solo-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	const team = async () => {
		const owner = await person();
		const made = await createTeam(db(), owner, 'Kitchen', T0);
		if (!made.ok) throw new Error(made.problem);
		return owner;
	};
	const make = async (who: string, title: string, text = '# Opening\n\n1. Open the till.\n') => {
		const made = await createDocument(db(), who, { title, text, departmentIds: [] }, at());
		if (!made.ok) throw new Error(made.problem);
		return made.id;
	};
	/** A draft saved, reviewed and submitted, as the pages do it. */
	const change = async (who: string, id: string, text: string, reason = 'Better words') => {
		const view = await openEditor(db(), who, id);
		if (!view) return { ok: false as const, problem: 'none' };
		const saved = await saveDraft(
			db(),
			who,
			id,
			{ text, baseVersion: view.document.version },
			at()
		);
		if (!saved.ok) throw new Error(saved.problem);
		const review = await reviewDraft(db(), who, id);
		return submitDraft(
			db(),
			who,
			id,
			{ reason, baseVersion: review!.baseVersion, savedAt: review!.savedAt },
			at()
		);
	};
	const eventsOf = (id: string) =>
		db().select().from(event).where(eq(event.documentId, id)).orderBy(event.id);

	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(async () => {
		await opened.close();
	});

	it('TSK-E287C9 an account in no team creates a document with only itself on it', async () => {
		const me = await person();
		expect((await createPlaces(db(), me)).solo).toBe(true);
		expect(await memberOf(db(), me)).toBeNull();
		const id = await make(me, 'Closing up');
		const [row] = await db().select().from(document).where(eq(document.id, id));
		expect(row).toMatchObject({ organizationId: null, ownerAccountId: me, version: 1 });
		// Written through record(): the document's own id is the subject and no team is named.
		const entries = await eventsOf(id);
		expect(entries.map((e) => e.type)).toEqual([
			'document.created',
			'section.added',
			'section.added'
		]);
		for (const e of entries)
			expect(e).toMatchObject({ organizationId: null, actorLabel: SOLO_LABEL, documentId: id });
		const page = await openDocument(db(), me, id);
		expect(page?.solo).toBe(true);
		expect(page?.permissions).toEqual([
			'doc:read',
			'doc:edit',
			'doc:approve',
			'doc:delete',
			'doc:override'
		]);
	});

	it('TSK-E287C9 the server refuses departments, people, roles and invites, not only the page', async () => {
		const me = await person();
		const other = await person();
		for (const extra of [
			{ departmentIds: ['b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0'] },
			{ shares: [{ accountId: other, roleId: 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0' }] },
			{ invites: [{ email: 'x@example.com', roleId: 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0' }] }
		]) {
			const made = await createDocument(
				db(),
				me,
				{ title: 'Refused', text: 'Words', departmentIds: [], ...extra },
				at()
			);
			expect(made.ok).toBe(false);
		}
		expect(await listOwnDocumentsFor(db(), me)).toEqual([]);
	});

	it('TSK-E287C9 nobody else reads or changes it: not another solo account, not a team owner or member', async () => {
		const me = await person();
		const stranger = await person();
		const boss = await team();
		const id = await make(me, 'Private notes');
		for (const who of [stranger, boss]) {
			expect([...(await permissionsOn(db(), who, id))]).toEqual([]);
			expect(await openDocument(db(), who, id)).toBeNull();
			expect(await openEditor(db(), who, id)).toBeNull();
			expect(await readableDocumentIds(db(), who)).not.toContain(id);
			expect(await downloadDocument(db(), who, id, 'md', null, 'http://x')).toBeNull();
			expect((await archiveDocument(db(), who, id, {}, at())).ok).toBe(false);
			expect((await ownerEdit(db(), who, id, { text: 'Mine now', baseVersion: 1 }, at())).ok).toBe(
				false
			);
			expect((await change(who, id, 'Mine now')).ok).toBe(false);
		}
		// The public example keeps its rules: no owner, no team, readable by nobody here.
		expect([...(await permissionsOn(db(), me, DEMO_DOCUMENT_ID))]).toEqual([]);
	});

	it('TSK-E287C9 a draft becomes official at once: no round, no check queued, one entry per step through record()', async () => {
		const me = await person();
		const id = await make(me, 'Opening');
		const done = await change(me, id, '# Opening\n\n1. Open the till.\n2. Turn on the lights.\n');
		expect(done).toEqual({ ok: true, version: 2 });
		const page = await openDocument(db(), me, id);
		expect(page?.document.markdown).toContain('Turn on the lights.');
		expect(page?.document.version).toBe(2);
		const entries = await eventsOf(id);
		const added = entries.at(-1)!;
		expect(added).toMatchObject({
			type: 'section.added',
			organizationId: null,
			actorLabel: SOLO_LABEL,
			reason: 'Better words'
		});
		// Nothing waited and nothing was asked.
		expect(entries.some((e) => e.type.startsWith('change.'))).toBe(false);
		expect(await db().select().from(checkEntry)).toEqual([]);
		// The checks worker finds nothing to do, and calls nobody.
		const drained = await drainAll(
			db(),
			{ hosted: false, lock: null },
			() => new Date(T0.getTime() + 9e8)
		);
		expect(JSON.stringify(drained)).not.toMatch(/"(checked|finished)":[1-9]/);
		expect(await db().select().from(checkEntry)).toEqual([]);
	});

	it('TSK-E287C9 the single place that queues a direct check skips a document of no team', async () => {
		const me = await person();
		const id = await make(me, 'Never checked');
		await db().transaction(async (tx) => {
			await enqueueDirectCheck(tx, {
				documentId: id,
				organizationId: null,
				version: 2,
				changes: [{ type: 'edit', id: 'x', before: 'a', after: 'b' } as never],
				now: T0
			});
		});
		expect(await db().select().from(checkEntry)).toEqual([]);
	});

	it('TSK-E287C9 editing in place renames it and keeps titles unique among its own documents', async () => {
		const me = await person();
		const id = await make(me, 'Draft one');
		await make(me, 'Taken');
		const view = await openOwnerEditor(db(), me, id);
		expect(view?.title).toBe('Draft one');
		const clash = await ownerEdit(
			db(),
			me,
			id,
			{ text: view!.text, baseVersion: view!.version, title: 'taken' },
			at()
		);
		expect(clash.ok).toBe(false);
		const done = await ownerEdit(
			db(),
			me,
			id,
			{ text: '# Changed\n', baseVersion: view!.version, title: 'Final name' },
			at()
		);
		expect(done.ok).toBe(true);
		const entries = await eventsOf(id);
		expect(entries.map((e) => e.type)).toContain('document.renamed');
		expect(entries.map((e) => e.type)).not.toContain('document.owner_edited');
		for (const e of entries) expect(e.organizationId).toBeNull();
		expect(await db().select().from(checkEntry)).toEqual([]);
		// Another person's solo document may have the same title.
		const other = await person();
		await make(other, 'Final name');
	});

	it('TSK-E287C9 archive, restore and every download format work; the team zip is not offered', async () => {
		const me = await person();
		const id = await make(me, 'Handbook', '# Handbook\n\nWords here.\n');
		expect((await archiveDocument(db(), me, id, { reason: 'Old' }, at())).ok).toBe(true);
		expect((await listOwnDocumentsFor(db(), me)).map((d) => d.id)).not.toContain(id);
		expect((await listArchivedFor(db(), me))?.map((d) => d.id)).toContain(id);
		expect((await restoreDocument(db(), me, id, {}, at())).ok).toBe(true);
		const types = (await eventsOf(id)).map((e) => e.type);
		expect(types).toContain('document.archived');
		expect(types).toContain('document.restored');
		for (const format of ['md', 'html', 'pdf', 'docx']) {
			const file = await downloadDocument(db(), me, id, format, null, 'http://x');
			expect(file, format).not.toBeNull();
		}
		const md = await downloadDocument(db(), me, id, 'md', null, 'http://x');
		expect(String(md!.body)).toContain('Words here.');
		const { downloadVault, vaultChoices } = await import('#lib/server/documents/download/vault.ts');
		expect(await vaultChoices(db(), me)).toBeNull();
		expect(await downloadVault(db(), me, null, 'http://x')).toBeNull();
	});

	it('TSK-E287C9 an import is the document itself, since a draft of a new document belongs to a team', async () => {
		const me = await person();
		const made = await importNewDraft(
			db(),
			me,
			{
				name: 'Notes.md',
				type: 'text/markdown',
				bytes: new TextEncoder().encode('# Notes\n\nSome words.\n')
			},
			at()
		);
		if (!made.ok) throw new Error(made.problem);
		expect(made.solo).toBe(true);
		expect((await listOwnDocumentsFor(db(), me)).map((d) => d.id)).toEqual([made.id]);
		const again = await importNewDraft(
			db(),
			me,
			{
				name: 'Notes.md',
				type: 'text/markdown',
				bytes: new TextEncoder().encode('# Notes\n\nOther.\n')
			},
			at()
		);
		if (!again.ok) throw new Error(again.problem);
		expect(again.title).not.toBe(made.title);
	});

	it('TSK-71A656 a solo account cannot make an assistant key', async () => {
		const me = await person();
		const made = await createToken(db(), me, { name: 'My key' }, at());
		expect(made.ok).toBe(false);
	});

	it('TSK-1EF96C a solo account invited into a team joins with the same sign-in and keeps its documents apart', async () => {
		const boss = await team();
		const me = await person();
		const mine = await make(me, 'My own notes');
		const roles = (await teamOverview(db(), boss, T0))!.roles;
		const teamDoc = await make(boss, 'Team handbook').catch(() => null);
		void teamDoc;
		const link = await createInvite(db(), boss, roles.find((r) => r.name === 'Viewer')!.id, T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), me, link.token, at());
		expect(joined.ok).toBe(true);
		expect(await memberOf(db(), me)).not.toBeNull();
		// Still its own, and only its own: the owner of the team cannot read it either.
		expect((await listOwnDocumentsFor(db(), me)).map((d) => d.id)).toEqual([mine]);
		expect((await listDocumentsFor(db(), me)).map((d) => d.id)).not.toContain(mine);
		expect([...(await permissionsOn(db(), boss, mine))]).toEqual([]);
		expect((await openDocument(db(), me, mine))?.solo).toBe(true);
		// The new-document page of a team member is the team's, not the solo one.
		expect((await createPlaces(db(), me)).solo).toBe(false);
		// Leaving makes it solo again, with the documents intact.
		const removed = await removeMember(db(), boss, me, at());
		expect(removed.ok).toBe(true);
		expect(await memberOf(db(), me)).toBeNull();
		expect((await listOwnDocumentsFor(db(), me)).map((d) => d.id)).toEqual([mine]);
		expect((await change(me, mine, '# Still mine\n')).ok).toBe(true);
	});

	it('ADR-0044 rule 6 a team’s full copy holds nothing of a member’s solo document', async () => {
		const boss = await team();
		const me = await person();
		// Made while it was in no team, then it joins one: the document stays its own.
		const secret = 'a private sentence for the owner of this document only';
		const mine = await make(me, 'Private plan', `# Plan\n\n1. ${secret}\n`);
		expect(
			(await change(me, mine, `# Plan\n\n1. ${secret}\n2. And one more private step.\n`)).ok
		).toBe(true);
		const roles = (await teamOverview(db(), boss, T0))!.roles;
		const link = await createInvite(db(), boss, roles.find((r) => r.name === 'Viewer')!.id, T0);
		if (!link.ok) throw new Error(link.problem);
		expect((await joinWithInvite(db(), me, link.token, at())).ok).toBe(true);
		const org = (await memberOf(db(), boss))!.organizationId;
		for (const copy of COPIED) {
			const rows = await rowsOf(db(), copy, org);
			const text = JSON.stringify(rows);
			expect(text, copy.table).not.toContain(mine);
			expect(text, copy.table).not.toContain('private sentence');
			expect(text, copy.table).not.toContain('one more private step');
		}
		void createRole;
	});

	it('TSK-71A656 deleting a solo account leaves its documents readable by nobody, and its words in the record', async () => {
		const me = await person();
		const id = await make(me, 'Gone soon', '# Gone\n\nRemember this.\n');
		const done = await deleteAccount(db(), me, { password: PASSWORD }, at(), 'client-delete');
		expect(done.ok).toBe(true);
		expect([...(await permissionsOn(db(), me, id))]).toEqual([]);
		expect(await openDocument(db(), me, id)).toBeNull();
		expect(await readableDocumentIds(db(), me)).toEqual([]);
		// It is not the public example, which has no owner at all.
		const [row] = await db().select().from(document).where(eq(document.id, id));
		expect(row?.ownerAccountId).toBe(me);
		const kept = (await eventsOf(id)).map((e) => e.after).join(' ');
		expect(kept).toContain('Remember this.');
	});
});
