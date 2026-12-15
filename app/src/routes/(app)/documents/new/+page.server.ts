import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { createDocument, createPlaces, readableLinks } from '#lib/server/editor/index.ts';
import { actorOf, text } from '../../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const db = await getDb();
	return {
		places: await createPlaces(db, locals.account.id),
		// What `[[links]]` in the preview resolve to: the same documents the saved page links to.
		links: await readableLinks(db, locals.account.id)
	};
};

export const actions = {
	create: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const typed = {
			title: text(data, 'title'),
			text: text(data, 'text'),
			department: text(data, 'department')
		};
		const result = await createDocument(
			await getDb(),
			actor,
			{ title: typed.title, text: typed.text, departmentId: typed.department || null },
			new Date()
		);
		if (!result.ok) return fail(400, { problem: result.problem, ...typed });
		redirect(303, resolve('/(app)/documents/[id]', { id: result.id }));
	}
} satisfies Actions;
