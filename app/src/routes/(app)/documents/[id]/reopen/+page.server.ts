import { error, fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { lineFrom } from '#lib/server/documents/line.ts';
import { catchUp } from '#lib/server/rounds/index.ts';
import { reopenView, requestReopen } from '#lib/server/rounds/reopen.ts';
import { actorOf, text } from '../../../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

/** Reopening one line (TSK-4A0F7A): `?line=<id>`. No doc:edit, no document, no line: all the same 404. */
export const load: PageServerLoad = async ({ params, locals, url }) => {
	const line = lineFrom(url);
	const db = await getDb();
	// A round that has ended is closed first, so what the person reads is what is official now.
	await catchUp(db, locals.account?.id, params.id, new Date());
	const view =
		locals.account && line ? await reopenView(db, locals.account.id, params.id, line) : null;
	if (!view || !line) error(404, 'There is no line here.');
	return { view, lineId: line, documentId: params.id };
};

export const actions = {
	reopen: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const line = text(data, 'line');
		const words = text(data, 'words');
		const reason = text(data, 'reason');
		const result = await requestReopen(
			await getDb(),
			actor,
			{ documentId: event.params.id, sectionId: line, seen: text(data, 'seen'), words, reason },
			new Date()
		);
		if (!result.ok) return fail(400, { problem: result.problem, words, reason });
		// Pending shows a change that waits; History one that is official.
		redirect(303, resolve('/(app)/documents/[id]/activity', { id: event.params.id }));
	}
} satisfies Actions;
