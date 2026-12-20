import { error } from '@sveltejs/kit';
import { setCheckCap } from '#lib/server/checks/costs.ts';
import { costsPage } from '#lib/server/checks/costs-page.ts';
import { limitsNow } from '#lib/server/limits-now.ts';
import { getDb } from '#lib/server/db/index.ts';
import { ownerOf } from '#lib/server/team/index.ts';
import { actorOf, answer, refused, text } from '../form.ts';
import type { Actions, PageServerLoad } from './$types';

/** Checks, tokens and the estimate for this month and last, and the team's cap (ADR-0040). Owner only. */
export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) error(404);
	const db = await getDb();
	const owner = await ownerOf(db, locals.account.id);
	if (!owner) error(404);
	return costsPage(db, owner.organizationId, limitsNow());
};

/** Whole dollars and cents, as typed ("20", "7.5", "7.50"): a number of cents, or null. */
function centsOf(raw: string): number | null {
	const m = /^\$?(\d{1,7})(?:\.(\d{1,2}))?$/.exec(raw.trim());
	if (!m) return null;
	return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

export const actions = {
	cap: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const cents = centsOf(text(data, 'cap'));
		if (cents === null) return refused('cap', 'Give the limit in dollars, such as 20 or 7.50.');
		const { ceilings, now, teamKeys } = limitsNow();
		return answer('cap', await setCheckCap(await getDb(), actor, cents, now, ceilings, teamKeys));
	}
} satisfies Actions;
