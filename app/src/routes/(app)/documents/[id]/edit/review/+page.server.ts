import { error, fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { openEditor, reviewDraft, submitDraft } from '#lib/server/editor/index.ts';
import { actorOf, text } from '../../../../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	const db = await getDb();
	const review = locals.account ? await reviewDraft(db, locals.account.id, params.id) : null;
	// The editor view gives the title and the draft's text (a moved block is shown from it).
	const editor =
		review && locals.account ? await openEditor(db, locals.account.id, params.id) : null;
	if (!review || !editor) error(404, 'There is no document here.');
	return {
		review,
		document: editor.document,
		draftText: editor.draft?.text ?? ''
	};
};

export const actions = {
	submit: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const reason = text(data, 'reason');
		const result = await submitDraft(
			await getDb(),
			actor,
			event.params.id,
			{
				reason,
				baseVersion: Number(text(data, 'baseVersion')),
				savedAt: text(data, 'savedAt')
			},
			new Date()
		);
		if (!result.ok) return fail(400, { where: 'submit', problem: result.problem, reason });
		redirect(303, resolve('/(app)/documents/[id]', { id: event.params.id }));
	}
} satisfies Actions;
