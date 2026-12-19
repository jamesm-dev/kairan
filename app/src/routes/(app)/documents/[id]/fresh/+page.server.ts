import { error } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { asksFor, confirmSections, setFreshness } from '#lib/server/freshness/index.ts';
import { actorOf, answer, refused, text } from '../../../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * Which sections of a document are past their freshness window or asked about (ADR-0038). Anyone who may
 * not read the document gets the same 404 as for one that is not there.
 */
export const load: PageServerLoad = async ({ params, locals }) => {
	if (!locals.account) error(404, 'There is no document here.');
	const fresh = await asksFor(await getDb(), locals.account.id, params.id, new Date());
	if (!fresh) error(404, 'There is no document here.');
	return { fresh };
};

export const actions = {
	/** Says that the sections ticked are still right, with an optional note. The server decides who may. */
	confirm: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const sectionIds = data.getAll('section').filter((v): v is string => typeof v === 'string');
		if (sectionIds.length === 0) return refused('confirm', 'Tick at least one step.');
		const result = await confirmSections(
			await getDb(),
			actor,
			event.params.id,
			{ sectionIds, note: text(data, 'note') },
			new Date()
		);
		return answer('confirm', result);
	},
	/** Sets the window, in days. */
	window: async (event) => {
		const actor = actorOf(event);
		const days = Number(text(await event.request.formData(), 'days'));
		return answer(
			'window',
			await setFreshness(await getDb(), actor, event.params.id, days, new Date())
		);
	}
} satisfies Actions;
