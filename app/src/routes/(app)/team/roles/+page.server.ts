import { getDb } from '#lib/server/db/index.ts';
import { createRole, deleteRole, teamOverview, updateRole } from '#lib/server/team/index.ts';
import { needsConfirmation, roleNamed } from './confirm.ts';
import { actorOf, answer, refused, text } from '../form.ts';
import type { Actions } from './$types';

export const actions = {
	create: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const result = await createRole(
			await getDb(),
			actor,
			{ name: text(data, 'name'), permissions: data.getAll('permissions').map(String) },
			new Date()
		);
		return answer('create', result);
	},

	save: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'role');
		const db = await getDb();
		const permissions = data.getAll('permissions').map(String);
		const role = roleNamed((await teamOverview(db, actor, new Date()))?.roles ?? [], id);
		// The page keys its answers on the role as listed, whatever case the id came in.
		const where = `save:${role?.id ?? id}`;
		// A built-in role only grows, and what is added is permanent: that needs a clear yes.
		if (needsConfirmation(role, permissions)) {
			if (data.get('understood') !== 'yes')
				return refused(
					where,
					'Tick the box to confirm. Adding a permission to a built-in role can never be taken back.'
				);
		}
		return answer(
			where,
			await updateRole(db, actor, id, { name: text(data, 'name'), permissions }, new Date())
		);
	},

	delete: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'role');
		return answer(`delete:${id}`, await deleteRole(await getDb(), actor, id, new Date()));
	}
} satisfies Actions;
