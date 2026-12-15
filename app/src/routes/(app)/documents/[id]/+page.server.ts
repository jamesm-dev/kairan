import { error, fail } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { openDocument } from '#lib/server/access/index.ts';
import { setDocumentPlacement, shareDocument, unshareDocument } from '#lib/server/access/manage.ts';
import { actorOf, answer, text } from '../../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	// Signed in is checked once, in hooks.server.ts. Every "no" below is the same 404.
	const page = locals.account
		? await openDocument(await getDb(), locals.account.id, params.id)
		: null;
	if (!page) error(404, 'There is no document here.');
	return { page };
};

export const actions = {
	place: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const departmentIds = data.getAll('department').filter((v) => typeof v === 'string');
		// "I understand" holds only for the departments the warning was about: ticks changed after it
		// bring a new warning, for the new set.
		const warnedFor = data.has('confirmedFor') ? text(data, 'confirmedFor') : null;
		const confirmed =
			text(data, 'confirmed') !== '' && warnedFor === [...new Set(departmentIds)].sort().join(',');
		const result = await setDocumentPlacement(
			await getDb(),
			actor,
			event.params.id,
			{ departmentIds, confirmed },
			new Date()
		);
		if (!result.ok && 'confirm' in result) {
			// Same ticks back, so the person sees what they chose, with the warning and a box to tick.
			return fail(400, {
				where: 'place',
				problem: result.problem,
				confirm: result.confirm,
				ticked: departmentIds
			});
		}
		return answer('place', result);
	},

	share: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		// A role change on one share answers beside that share; a new share answers beside its form.
		const where = text(data, 'change') ? `share:${text(data, 'account')}` : 'share';
		return answer(
			where,
			await shareDocument(
				await getDb(),
				actor,
				event.params.id,
				{ accountId: text(data, 'account'), roleId: text(data, 'role') },
				new Date()
			)
		);
	},

	unshare: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const account = text(data, 'account');
		return answer(
			`share:${account}`,
			await unshareDocument(await getDb(), actor, event.params.id, account, new Date())
		);
	}
} satisfies Actions;
