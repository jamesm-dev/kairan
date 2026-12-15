import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { teamOverview } from '#lib/server/team/index.ts';
import type { LayoutServerLoad } from './$types';

/** The Team pages belong to the team's owner. Everyone else is told there is nothing here. */
export const load: LayoutServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const now = new Date();
	const overview = await teamOverview(await getDb(), locals.account.id, now);
	if (!overview) error(404);
	return {
		overview: {
			...overview,
			// Worked out here, once: a date compared in markup would differ between server and browser.
			invites: overview.invites.map((invite) => ({
				...invite,
				expired: invite.expiresAt.getTime() <= now.getTime(),
				expiresOn: invite.expiresAt.toISOString().slice(0, 10)
			}))
		}
	};
};
