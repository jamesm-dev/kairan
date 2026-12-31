import { getDb } from '#lib/server/db/index.ts';
import {
	addToDepartment,
	createDepartment,
	deleteDepartment,
	removeFromDepartment,
	setGate,
	updateDepartment
} from '#lib/server/team/index.ts';
import { actorOf, answer, text } from '../form.ts';
import type { Actions } from './$types';

export const actions = {
	create: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		return answer(
			'create',
			await createDepartment(
				await getDb(),
				actor,
				{ name: text(data, 'name'), roleId: text(data, 'role') },
				new Date()
			)
		);
	},

	update: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'department');
		return answer(
			`update:${id}`,
			await updateDepartment(
				await getDb(),
				actor,
				id,
				{ name: text(data, 'name'), roleId: text(data, 'role') },
				new Date()
			)
		);
	},

	delete: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'department');
		return answer(`delete:${id}`, await deleteDepartment(await getDb(), actor, id, new Date()));
	},

	/** The approval gate, for one department's documents, or with none named for the open ones. */
	gate: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'department');
		return answer(
			`gate:${id}`,
			await setGate(
				await getDb(),
				actor,
				{ departmentId: id === '' ? null : id, on: text(data, 'to') === 'on' },
				new Date()
			)
		);
	},

	add: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'department');
		return answer(
			`members:${id}`,
			await addToDepartment(await getDb(), actor, id, text(data, 'account'), new Date())
		);
	},

	remove: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'department');
		return answer(
			`members:${id}`,
			await removeFromDepartment(await getDb(), actor, id, text(data, 'account'), new Date())
		);
	}
} satisfies Actions;
