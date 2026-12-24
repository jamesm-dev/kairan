import { error, fail } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { liveLinkOf, turnOff, turnOn } from '#lib/server/links/index.ts';
import { actorOf } from '../../../team/form.ts';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { siteOrigin } from '#lib/server/sign-in/live.ts';

/**
 * The owner's sharing page for a solo document (ADR-0044 rule 8, TSK-692F6B): turn its public link on, make a new
 * one, or turn it off. Anyone who is not its owner, and a team's document, get the same 404 as a document that is
 * not there. The owner is checked again in the module on every action.
 */
export const load: PageServerLoad = async ({ params, locals }) => {
	if (!locals.account) error(404, 'There is no document here.');
	const state = await liveLinkOf(await getDb(), locals.account.id, params.id);
	if (!state) error(404, 'There is no document here.');
	return { id: params.id, ...state };
};

/** Turns the link on or replaces it. The token is in this answer only: Kairan keeps just its hash. */
async function make(event: RequestEvent, where: 'on' | 'again') {
	const actor = actorOf(event);
	// The address with the token is never stored by the browser or a proxy.
	event.setHeaders({ 'cache-control': 'no-store' });
	const result = await turnOn(await getDb(), {
		accountId: actor,
		documentId: event.params.id,
		now: new Date()
	});
	return result.ok
		? { where, link: `${siteOrigin(event.url.origin)}/s/${result.token}` }
		: fail(400, { where, problem: result.problem });
}

export const actions = {
	on: (event) => make(event, 'on'),
	again: (event) => make(event, 'again'),
	off: async (event) => {
		const actor = actorOf(event);
		const result = await turnOff(await getDb(), {
			accountId: actor,
			documentId: event.params.id,
			now: new Date()
		});
		return result.ok
			? { where: 'off', saved: true }
			: fail(400, { where: 'off', problem: result.problem });
	}
} satisfies Actions;
