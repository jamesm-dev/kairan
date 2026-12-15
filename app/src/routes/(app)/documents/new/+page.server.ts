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

/** Every value of a field that is text, in order. */
const all = (data: FormData, name: string) =>
	data.getAll(name).filter((value): value is string => typeof value === 'string');

export const actions = {
	create: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		// "team" ignores any department ticked: the drawer shows them, but they do not apply.
		const place: 'team' | 'departments' = text(data, 'place') === 'team' ? 'team' : 'departments';
		const departments = place === 'team' ? [] : all(data, 'department');
		// One select per person, named share:<their id>; an empty one shares nothing.
		const shares = [...data.entries()].flatMap(([name, value]) =>
			name.startsWith('share:') && typeof value === 'string' && value
				? [{ accountId: name.slice('share:'.length), roleId: value }]
				: []
		);
		const roles = all(data, 'invite-role');
		const invites = all(data, 'invite-email')
			.map((email, i) => ({ email: email.trim(), roleId: roles[i] ?? '' }))
			.filter((i) => i.email !== '');
		const typed = {
			title: text(data, 'title'),
			text: text(data, 'text'),
			place,
			departments,
			shares,
			invites
		};
		if (place === 'departments' && departments.length === 0)
			return fail(400, { problem: 'Pick at least one department, or the whole team.', ...typed });

		const result = await createDocument(
			await getDb(),
			actor,
			{
				title: typed.title,
				text: typed.text,
				departmentIds: departments,
				shares: place === 'team' ? [] : shares,
				invites
			},
			new Date()
		);
		if (!result.ok) return fail(400, { problem: result.problem, ...typed });
		const page = resolve('/(app)/documents/[id]', { id: result.id });
		if (result.invites.length === 0) redirect(303, page);
		// The links exist only now: only their hashes are kept. Shown once, on this page.
		return {
			created: { id: result.id, title: typed.title.trim(), page },
			links: result.invites.map((i) => ({
				email: i.email,
				link: `${event.url.origin}/invite/${i.token}`,
				expiresOn: i.expiresAt.toISOString().slice(0, 10)
			}))
		};
	}
} satisfies Actions;
