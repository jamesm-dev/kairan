import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import {
	OFFERED_COOKIE,
	draftKey,
	looksFinished,
	wasOffered,
	withOffered
} from '#lib/documents/finished.ts';
import { getDb } from '#lib/server/db/index.ts';
import { discardDraft, openEditor, saveDraft } from '#lib/server/editor/index.ts';
import { catchUp, draftRevises } from '#lib/server/rounds/index.ts';
import { actorOf, text } from '../../../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	// No doc:edit, no document, not signed in: all the same 404 (the contract answers null).
	const db = await getDb();
	// A round may have ended since the schedule last looked: a draft starts from what is official now.
	await catchUp(db, locals.account?.id, params.id, new Date());
	const editor = locals.account ? await openEditor(db, locals.account.id, params.id) : null;
	if (!editor || !locals.account) error(404, 'There is no document here.');
	return { editor, revises: await draftRevises(db, locals.account.id, params.id) };
};

/** What the form sent: the text and the version the editor was opened on. Saving never moves a draft's own base. */
function sent(data: FormData) {
	return { text: text(data, 'text'), baseVersion: Number(text(data, 'baseVersion')) };
}

/**
 * After a save: does this draft look finished, and has this browser not yet been asked about it? Asking
 * is remembered at once (a cookie per document and base version), so the offer comes once whatever the
 * answer. A draft that started on an older version is not offered: its page asks about that first.
 */
async function offerFor(event: RequestEvent<{ id: string }>, actor: string): Promise<boolean> {
	const editor = await openEditor(await getDb(), actor, event.params.id);
	if (!editor?.draft || editor.stale) return false;
	const key = draftKey(editor.document.id, editor.draft.baseVersion);
	const before = event.cookies.get(OFFERED_COOKIE);
	if (wasOffered(before, key) || !looksFinished(editor.official, editor.draft.text)) return false;
	event.cookies.set(OFFERED_COOKIE, withOffered(before, key), {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		maxAge: 60 * 60 * 24 * 90
	});
	return true;
}

export const actions = {
	save: async (event) => {
		const actor = actorOf(event);
		const input = sent(await event.request.formData());
		const result = await saveDraft(await getDb(), actor, event.params.id, input, new Date());
		return result.ok
			? { where: 'save', saved: true, offer: await offerFor(event, actor) }
			: fail(400, { where: 'save', problem: result.problem, text: input.text });
	},

	/** "No" to the offer, for a browser without script: the text is saved again and the offer is not repeated. */
	decline: async (event) => {
		const actor = actorOf(event);
		const input = sent(await event.request.formData());
		const result = await saveDraft(await getDb(), actor, event.params.id, input, new Date());
		return result.ok
			? { where: 'save', saved: true, offer: false }
			: fail(400, { where: 'save', problem: result.problem, text: input.text });
	},

	/** The one way a draft that started on an older version is moved onto the newer one: asked for by name. */
	rebase: async (event) => {
		const actor = actorOf(event);
		const input = sent(await event.request.formData());
		const result = await saveDraft(
			await getDb(),
			actor,
			event.params.id,
			{ ...input, rebase: true },
			new Date()
		);
		return result.ok
			? { where: 'rebase', saved: true }
			: fail(400, { where: 'rebase', problem: result.problem, text: input.text });
	},

	review: async (event) => {
		const actor = actorOf(event);
		const input = sent(await event.request.formData());
		const result = await saveDraft(await getDb(), actor, event.params.id, input, new Date());
		if (!result.ok) return fail(400, { where: 'save', problem: result.problem, text: input.text });
		redirect(303, resolve('/(app)/documents/[id]/edit/review', { id: event.params.id }));
	},

	discard: async (event) => {
		const actor = actorOf(event);
		const result = await discardDraft(await getDb(), actor, event.params.id);
		return result.ok
			? { where: 'discard', saved: true }
			: fail(400, { where: 'discard', problem: result.problem });
	}
} satisfies Actions;
