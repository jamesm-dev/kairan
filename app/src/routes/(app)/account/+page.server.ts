import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { providerOf, type ProviderId } from '#lib/ai-providers.ts';
import { deleteAccount, ownerMustWait } from '#lib/server/accounts/delete.ts';
import {
	changePassword,
	recoveryCodesLeft,
	SESSION_COOKIE,
	type Problems
} from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { clearSessionCookie } from '#lib/server/session-cookie.ts';
import { memberOf } from '#lib/server/team/index.ts';
import { keyLock } from '#lib/server/team/key-secret.ts';
import { removeTeamKey, setTeamKey, teamKeyStatus } from '#lib/server/team/key.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * What an action answers. It never carries a password or a key back: only where it was and what to
 * fix, or what was done. A refused key brings back the company chosen, so the sheet opens on it again.
 */
export type Answer =
	| { where: 'password'; problems?: Problems; saved?: true }
	| { where: 'delete'; problems: Problems }
	| { where: 'key'; problem?: string; chosen?: ProviderId; saved?: true }
	| { where: 'removeKey'; problem?: string; removed?: true };

const field = (data: FormData, name: string) => {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
};
/** A slowed request is a 429; anything else the person can fix is a 400. */
const statusOf = (problems: Problems) => (problems.form?.startsWith('Too many') ? 429 : 400);

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const db = await getDb();
	const id = locals.account.id;
	const key = await teamKeyStatus(db, id);
	return {
		codesLeft: await recoveryCodesLeft(db, id),
		// For a team owner only: whose key, its last four, and whether this site can save one at all.
		key: key && { ...key, ready: (await keyLock()) !== null },
		ownerMustWait: await ownerMustWait(db, id, await memberOf(db, id))
	};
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
	},

	delete: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		const data = await event.request.formData();
		const result = await deleteAccount(
			await getDb(),
			account.id,
			{ password: field(data, 'password') },
			new Date(),
			event.getClientAddress()
		);
		if (!result.ok) {
			return fail(statusOf(result.problems), {
				where: 'delete',
				problems: result.problems
			} satisfies Answer);
		}
		// Every session ended with the account; this browser forgets its own too.
		clearSessionCookie(event.cookies);
		redirect(303, resolve('/'));
	},

	key: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		const data = await event.request.formData();
		const result = await setTeamKey(
			await getDb(),
			account.id,
			{ provider: field(data, 'provider'), key: field(data, 'key') },
			await keyLock(),
			new Date()
		);
		if (!result.ok) {
			const chosen = providerOf(field(data, 'provider'))?.id;
			return fail(400, { where: 'key', problem: result.problem, chosen } satisfies Answer);
		}
		return { where: 'key', saved: true } satisfies Answer;
	},

	removeKey: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		const result = await removeTeamKey(await getDb(), account.id, new Date());
		if (!result.ok)
			return fail(400, { where: 'removeKey', problem: result.problem } satisfies Answer);
		return { where: 'removeKey', removed: true } satisfies Answer;
	}
} satisfies Actions;
