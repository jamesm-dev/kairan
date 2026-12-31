import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { joinWithInvite, previewInvite } from '#lib/server/team/index.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, url }) => {
	// Signed-out visitors come back here after signing in.
	if (!locals.account)
		redirect(303, `${resolve('/signin')}?to=${encodeURIComponent(url.pathname)}`);
	return {
		invite: await previewInvite(await getDb(), params.token, new Date()),
		inTeam: locals.member !== null
	};
};

export const actions = {
	join: async ({ locals, params }) => {
		if (!locals.account) redirect(303, resolve('/signin'));
		const result = await joinWithInvite(await getDb(), locals.account.id, params.token, new Date());
		if (!result.ok) return fail(400, { problem: result.problem });
		redirect(303, resolve('/(app)/dashboard'));
	}
} satisfies Actions;
