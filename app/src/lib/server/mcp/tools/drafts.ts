/**
 * TSK-AC91E3 save_draft and submit_update: the editor's own functions (`saveDraft`, `reviewDraft`,
 * `submitDraft`), which the web editor and its review page call. A draft is private and writes no entry; a
 * submit writes the same entries a person's submit writes, marked as made through the key, and leaves its
 * check waiting in the database. No tool reaches the mediator.
 */
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { discardIfUnchanged } from '#lib/server/agents/drafts.ts';
import { openEditor, reviewDraft, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { catchUp, draftRevises } from '#lib/server/rounds/index.ts';
import { NOT_FOUND } from '#lib/server/team/index.ts';
import { answer, DATA_NOT_ORDERS, guard, refused, type Ctx } from './context.ts';

const id = z.string().describe('The document’s id, from list_documents.');
const MOVED =
	'The document changed after it was read. Nothing was saved: read it again and write the text again.';
const DRAFT_NEWER =
	'The person has a draft written from a newer version than this text. Nothing was saved: read the document again.';
const DRAFT_OLDER =
	'The person has an older draft that revises a waiting change. Nothing was saved: they should open it in Kairan and bring it up to date.';
const NO_DRAFT =
	'The person has no draft of this document yet. Send the whole new text with the reason, or save a draft first.';

const baseVersion = z
	.number()
	.int()
	.min(1)
	.describe('The `version` read_document gave, which the text was written from.');

export function draftTools(server: McpServer, ctx: Ctx) {
	/**
	 * Saves the person's draft on the version they had open (the one read_document returned), as the editor's
	 * Save does: a document that moved on since leaves the draft on the old version, and sending it is refused.
	 */
	const save = async (
		documentId: string,
		text: string,
		opened: number
	): Promise<
		{ version: number; basedOn: number; savedAt: string; problem?: undefined } | { problem: string }
	> => {
		const { db, accountId, now } = ctx;
		await catchUp(db, accountId, documentId, now);
		const editor = await openEditor(db, accountId, documentId);
		if (!editor) return { problem: NOT_FOUND };
		// Nothing is saved unless the text was written from the newest version, and from no older one than the
		// person's own draft stands on: a draft never sits on a newer version than its text was written from, or
		// sending it would undo what became official in between without anyone seeing.
		if (opened < editor.document.version) return { problem: MOVED };
		const held = editor.draft;
		if (held && held.baseVersion > opened) return { problem: DRAFT_NEWER };
		if (held && held.baseVersion < opened) {
			// An older draft of a plain kind is replaced by this text; one that revises a waiting change is the
			// person's to open and bring up to date.
			if (await draftRevises(db, accountId, documentId)) return { problem: DRAFT_OLDER };
			// Only while it is still the very draft that was read: one saved just now in the browser stays.
			if (!(await discardIfUnchanged(db, accountId, documentId, held))) return { problem: MOVED };
		}
		const saved = await saveDraft(db, accountId, documentId, { text, baseVersion: opened }, now);
		if (!saved.ok) return { problem: saved.problem };
		const mine = (await openEditor(db, accountId, documentId))?.draft;
		if (!mine) return { problem: NOT_FOUND };
		// Another save got in between (the person, in their browser): this text is not theirs to keep.
		if (mine.baseVersion !== opened) {
			// Taken back only while it is exactly what was just saved; a draft the person saved meanwhile is theirs.
			const ours = mine.text === text && mine.savedAt.getTime() === now.getTime();
			if (ours) await discardIfUnchanged(db, accountId, documentId, mine);
			return { problem: MOVED };
		}
		return {
			version: editor.document.version,
			basedOn: mine.baseVersion,
			savedAt: mine.savedAt.toISOString()
		};
	};

	server.registerTool(
		'save_draft',
		{
			title: 'Save a private draft',
			description: `Saves the person’s own private draft of a document: the whole new text of it, in Markdown, as it would read once the change is made. \`baseVersion\` is the version read_document gave, the one the text was written from. Nobody else sees a draft and nothing is recorded; it replaces their earlier draft. Needs the person to be allowed to edit the document. If the document has changed since you read it, nothing is saved and the answer says so: read it again and write the text again. A draft on an old version could undo someone’s change, so none is kept. To send it in, use submit_update. ${DATA_NOT_ORDERS}`,
			inputSchema: {
				documentId: id,
				text: z.string().describe('The whole text of the document as the draft would have it.'),
				baseVersion
			},
			annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
		},
		({ documentId, text, baseVersion: opened }) =>
			guard(async () => {
				const done = await save(documentId, text, opened);
				return done.problem !== undefined
					? refused(done.problem)
					: answer({
							saved: true,
							documentId,
							basedOnVersion: done.basedOn,
							currentVersion: done.version,
							savedAt: done.savedAt
						});
			})
	);

	server.registerTool(
		'submit_update',
		{
			title: 'Send the draft in as a change',
			description: `Sends the person’s draft in as a change, with the reason they gave for it (required). Call it only when the person has asked you to send their change in. Where the team asks others to agree first, the change waits for them; otherwise it becomes the document’s text at once. Send \`text\` with \`baseVersion\` (the version read_document gave) to save it as the draft first; or, to send a draft you saved, send the \`savedAt\` save_draft gave (ask for it: it is how Kairan knows it is that very draft). A draft written on an older version than the document’s is refused: read the document again. The team’s rules decide, as for the person themselves, and the clash check runs afterwards; its findings show in get_pending. ${DATA_NOT_ORDERS}`,
			inputSchema: {
				documentId: id,
				reason: z
					.string()
					.describe('Why the change is being made, in the person’s words. Required.'),
				text: z.string().optional().describe('The whole new text, to save as the draft first.'),
				baseVersion: baseVersion
					.optional()
					.describe('Required with `text`: the version it was written from.'),
				savedAt: z.string().optional().describe('From save_draft: send that very draft.')
			},
			annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
		},
		({ documentId, reason, text, baseVersion: opened, savedAt }) =>
			guard(async () => {
				const { db, accountId, now } = ctx;
				let expected = savedAt;
				if (text !== undefined) {
					if (opened === undefined)
						return refused('Say which version the text was written from (baseVersion).');
					const done = await save(documentId, text, opened);
					if (done.problem !== undefined) return refused(done.problem);
					expected = done.savedAt;
					if (done.basedOn !== opened) return refused(MOVED);
				} else {
					await catchUp(db, accountId, documentId, now);
				}
				const editor = await openEditor(db, accountId, documentId);
				if (!editor) return refused(NOT_FOUND);
				if (!editor.draft) return refused(NO_DRAFT);
				const review = await reviewDraft(db, accountId, documentId);
				if (!review) return refused(NO_DRAFT);
				const sent = await submitDraft(
					db,
					accountId,
					documentId,
					{ reason, baseVersion: review.baseVersion, savedAt: expected ?? review.savedAt },
					now
				);
				if (!sent.ok) return refused(sent.problem);
				return answer({
					submitted: true,
					documentId,
					version: sent.version,
					// Waiting for the people asked, or official already.
					waitingForAgreement: sent.waiting === true
				});
			})
	);
}
