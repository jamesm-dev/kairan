import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { createTeam } from '#lib/server/team/index.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	if (locals.member) redirect(303, resolve('/(app)/dashboard'));
};

export const actions = {
	default: async ({ locals, request }) => {
		if (!locals.account) redirect(303, resolve('/signin'));
		const value = (await request.formData()).get('name');
		const result = await createTeam(
			await getDb(),
			locals.account.id,
			typeof value === 'string' ? value : '',
			new Date()
		);
		if (!result.ok) return fail(400, { problem: result.problem });
		redirect(303, resolve('/(app)/team'));
	}
} satisfies Actions;
