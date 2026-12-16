import { error, fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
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

export const actions = {
	save: async (event) => {
		const actor = actorOf(event);
		const input = sent(await event.request.formData());
		const result = await saveDraft(await getDb(), actor, event.params.id, input, new Date());
		return result.ok
			? { where: 'save', saved: true }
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
