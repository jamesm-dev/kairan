import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import {
	confirmItIsYou,
	RECENT_SIGN_IN_MINUTES,
	SESSION_COOKIE,
	type Problems
} from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { availableProviders } from '#lib/server/sign-in/live.ts';
import { disconnectProvider, methodsOf, setFirstPassword } from '#lib/server/sign-in/links.ts';
import { startConnect } from '#lib/server/sign-in/routes.ts';
import { isProvider, PROVIDER_NAMES, type Provider } from '#lib/sign-in.ts';
import type { Actions, PageServerLoad } from './$types';

/** What an action answers: where it was, and what to fix or what was done. Never a password. */
export type Answer =
	| { where: 'connect'; field: 'current' | 'form'; problem: string }
	| { where: 'disconnect'; provider: Provider; problem?: string; done?: true }
	| { where: 'password'; problems?: Problems; saved?: true };

const field = (data: FormData, name: string) => {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
};

/**
 * How this account signs in (ADR-0045 rule 6, TSK-5C104C): the password, and each provider, connected or not,
 * with when. The page asks again who is signed in; the providers that are off are not offered.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const methods = await methodsOf(await getDb(), locals.account.id);
	const on = await availableProviders(url.origin);
	return {
		hasPassword: methods.hasPassword,
		recentMinutes: RECENT_SIGN_IN_MINUTES,
		providers: (['google', 'github'] as const).map((provider) => {
			const link = methods.links.find((l) => l.provider === provider);
			return {
				provider,
				name: PROVIDER_NAMES[provider],
				linkedAt: link?.linkedAt ?? null,
				// Connecting needs the provider to be set up; disconnecting never does.
				canConnect: on.includes(provider)
			};
		})
	};
};

export const actions: Actions = {
	/**
	 * Connects a provider: first the person shows it is them, with their password or a recent sign-in (ADR-0049
	 * rule 1), then the browser leaves for the provider. A stolen session alone cannot add a way in.
	 */
	connect: async (event) => {
		const { locals, request, cookies } = event;
		if (!locals.account) redirect(303, resolve('/signin'));
		const data = await request.formData();
		const provider = field(data, 'provider');
		if (!isProvider(provider) || !(await availableProviders(event.url.origin)).includes(provider))
			return fail(400, {
				where: 'connect',
				field: 'form',
				problem: 'That is not a sign-in method.'
			} satisfies Answer);
		const you = await confirmItIsYou(
			await getDb(),
			locals.account.id,
			cookies.get(SESSION_COOKIE) ?? '',
			field(data, 'current'),
			new Date(),
			event.getClientAddress()
		);
		if (!you.ok)
			// Slowed after too many wrong passwords: a 429, as the key form and sign-in answer.
			return fail(you.problem.startsWith('Too many') ? 429 : 400, {
				where: 'connect',
				field: you.field,
				problem: you.problem
			} satisfies Answer);
		return startConnect(event, provider, locals.account.id);
	},

	/** Takes a provider off, unless it would leave no way in. */
	disconnect: async ({ locals, request }) => {
		if (!locals.account) redirect(303, resolve('/signin'));
		const provider = field(await request.formData(), 'provider');
		if (!isProvider(provider))
			return fail(400, {
				where: 'disconnect',
				provider: 'google',
				problem: 'That is not a sign-in method.'
			} satisfies Answer);
		const done = await disconnectProvider(await getDb(), locals.account.id, provider);
		if (done === 'disconnected')
			return { where: 'disconnect', provider, done: true } satisfies Answer;
		const problem =
			done === 'no-way-in'
				? `${PROVIDER_NAMES[provider]} is your only way in. Set a password or connect another first.`
				: `${PROVIDER_NAMES[provider]} is not connected.`;
		return fail(400, { where: 'disconnect', provider, problem } satisfies Answer);
	},

	/** A first password, for an account that signs in only through a provider. */
	password: async (event) => {
		const { locals, request, cookies } = event;
		if (!locals.account) redirect(303, resolve('/signin'));
		const data = await request.formData();
		const result = await setFirstPassword(
			await getDb(),
			locals.account.id,
			cookies.get(SESSION_COOKIE) ?? '',
			{ password: field(data, 'password'), confirm: field(data, 'confirm') },
			new Date(),
			event.getClientAddress()
		);
		if (!result.ok)
			return fail(400, { where: 'password', problems: result.problems } satisfies Answer);
		return { where: 'password', saved: true } satisfies Answer;
	}
} satisfies Actions;
