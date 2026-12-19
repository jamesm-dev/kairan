import { error, fail } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { ownerSettings, setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { actorOf, answer, text } from '../../../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * Who owns a document and whether its changes need the owner's yes (ADR-0037). Anyone who may not read the
 * document gets the same 404 as for one that is not there; who may change the settings is the server's to
 * say, here and again when a form is sent.
 */
export const load: PageServerLoad = async ({ params, locals, url }) => {
	if (!locals.account) error(404, 'There is no document here.');
	const settings = await ownerSettings(
		await getDb(),
		locals.account.id,
		params.id,
		url.searchParams.get('find') ?? ''
	);
	if (!settings) error(404, 'There is no document here.');
	return { settings };
};

export const actions = {
	/** Names the owner, or takes the owner away (an empty choice). Refused, what they typed comes back. */
	owner: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const ownerId = text(data, 'owner');
		const reason = text(data, 'reason');
		const result = await setOwner(
			await getDb(),
			actor,
			event.params.id,
			{ ownerId: ownerId === '' ? null : ownerId, reason },
			new Date()
		);
		return result.ok
			? answer('owner', result)
			: fail(400, { where: 'owner', problem: result.problem, reason, owner: ownerId });
	},

	/** Switches sign-off on or off. Refused, the reason they typed comes back. */
	signOff: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const reason = text(data, 'reason');
		const result = await setSignOff(
			await getDb(),
			actor,
			event.params.id,
			{ on: text(data, 'on') === 'true', reason },
			new Date()
		);
		return result.ok
			? answer('signOff', result)
			: fail(400, { where: 'signOff', problem: result.problem, reason });
	}
} satisfies Actions;
