import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { listArchivedFor } from '#lib/server/access/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { restoreDocument } from '#lib/server/documents/archive.ts';
import { actorOf, answer, text } from '../../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

/** The archived documents the person may bring back. For anyone who may not, the page is not there. */
export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const documents = await listArchivedFor(await getDb(), locals.account.id);
	if (!documents) error(404, 'There is nothing here.');
	return { documents };
};

export const actions = {
	/** Brings one back, with an optional reason. Refused unless the person holds doc:delete on it. */
	restore: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'document');
		return answer(
			`restore:${id}`,
			await restoreDocument(await getDb(), actor, id, { reason: text(data, 'reason') }, new Date())
		);
	}
} satisfies Actions;
