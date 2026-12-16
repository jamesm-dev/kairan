import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import {
	changePassword,
	recoveryCodesLeft,
	SESSION_COOKIE,
	type Problems
} from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import type { Actions, PageServerLoad } from './$types';

/** What an action answers. It never carries a password back: only where it was and what to fix. */
export type Answer = { where: 'password'; problems?: Problems; saved?: true };

const field = (data: FormData, name: string) => {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
};
/** A slowed request is a 429; anything else the person can fix is a 400. */
const statusOf = (problems: Problems) => (problems.form?.startsWith('Too many') ? 429 : 400);

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	return { codesLeft: await recoveryCodesLeft(await getDb(), locals.account.id) };
};

export const actions = {
	password: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		const data = await event.request.formData();
		const result = await changePassword(
			await getDb(),
			account.id,
			event.cookies.get(SESSION_COOKIE) ?? '',
			{
				current: field(data, 'current'),
				password: field(data, 'password'),
				confirm: field(data, 'confirm')
			},
			new Date(),
			event.getClientAddress()
		);
		if (!result.ok) {
			return fail(statusOf(result.problems), {
				where: 'password',
				problems: result.problems
			} satisfies Answer);
		}
		return { where: 'password', saved: true } satisfies Answer;
	}
} satisfies Actions;
