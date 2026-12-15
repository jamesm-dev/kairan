import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { recoveryCodesLeft } from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	return { codesLeft: await recoveryCodesLeft(await getDb(), locals.account.id) };
};
