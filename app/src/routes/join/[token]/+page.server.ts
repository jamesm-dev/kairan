import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { previewLink, useLink } from '#lib/server/access-requests/index.ts';
import {
	createAccount,
	lookupEmail,
	signIn,
	signOut,
	SESSION_COOKIE,
	type Account,
	type NewSession,
	type Problems
} from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { loggable } from '#lib/server/errors.ts';
import { setSessionCookie } from '#lib/server/session-cookie.ts';
import { availableProviders } from '#lib/server/sign-in/live.ts';
import type { Provider } from '#lib/sign-in.ts';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/**
 * An approved request's link (ADR-0044 rule 4, TSK-8FA1B2). Public: the link is the secret, so the page is never
 * stored, and every link that does not work gets the same words. Signed out, the address it names signs up or
 * signs in here; signed in as that address, the person starts the team the request asked for.
 */
export const load: PageServerLoad = async ({
	params,
	locals,
	setHeaders,
	getClientAddress,
	url
}) => {
	setHeaders({ 'cache-control': 'no-store' });
	const db = await getDb();
	const now = new Date();
	const client = getClientAddress();
	const preview = await previewLink(db, params.token, now, client);
	if (!preview.ok)
		return {
			preview,
			signedInAs: locals.account?.email ?? null,
			inTeam: false,
			exists: false,
			providers: [] as Provider[]
		};
	// The link holder is the person it was made for, so whether that address has an account is not a secret from them.
	const exists = locals.account
		? true
		: await lookupEmail(db, { email: preview.email }, now, client).then(
				(found) => found.ok && found.exists
			);
	return {
		preview: { ok: true as const, email: preview.email, teamName: preview.teamName },
		signedInAs: locals.account?.email ?? null,
		inTeam: !!locals.member,
		exists,
		// Google or GitHub, signed out: the person comes back here signed in and starts the team (ADR-0045).
		providers: locals.account ? [] : await shownProviders(url.origin, locals.requestId)
	};
};

async function shownProviders(origin: string, requestId: string): Promise<Provider[]> {
	try {
		return await availableProviders(origin);
	} catch (error) {
		console.error(`${requestId} sign-in providers unavailable:`, loggable(error));
		return [];
	}
}

const field = (data: FormData, name: string) => {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
};

const statusOf = (problems: Problems) => (problems.form?.startsWith('Too many') ? 429 : 400);

/** Starts the session as the sign-in page does: the browser's older session ends, and this request sees the new one. */
async function begin(event: RequestEvent, account: Account, session: NewSession) {
	const old = event.cookies.get(SESSION_COOKIE);
	if (old && old !== session.token) {
		try {
			await signOut(await getDb(), old);
		} catch (error) {
			console.error(`${event.locals.requestId} ending the old session failed:`, loggable(error));
		}
	}
	setSessionCookie(event.cookies, session.token, session.expiresAt);
	event.locals.account = account;
}

/** The address the link is for, from the request and never from the form. Null when the link does not work. */
async function addressOf(event: RequestEvent) {
	const found = await previewLink(
		await getDb(),
		event.params.token,
		new Date(),
		event.getClientAddress()
	);
	return found.ok ? found.email : null;
}

const NOT_VALID = { form: 'This link does not work. Ask whoever sent it for a new one.' };

export const actions = {
	/** The address has no account yet: it signs up here. Never carries a password back. */
	create: async (event) => {
		const email = await addressOf(event);
		if (!email) return fail(400, { problems: NOT_VALID });
		const data = await event.request.formData();
		const result = await createAccount(
			await getDb(),
			{ email, password: field(data, 'password'), confirm: field(data, 'confirm') },
			new Date(),
			event.getClientAddress()
		);
		if (!result.ok) return fail(statusOf(result.problems), { problems: result.problems });
		await begin(event, result.account, result.session);
		return { codes: result.recoveryCodes };
	},

	/** The address already has an account: it signs in here. */
	password: async (event) => {
		const email = await addressOf(event);
		if (!email) return fail(400, { problems: NOT_VALID });
		const data = await event.request.formData();
		const result = await signIn(
			await getDb(),
			{ email, password: field(data, 'password') },
			new Date(),
			event.getClientAddress()
		);
		if (!result.ok) return fail(statusOf(result.problems), { problems: result.problems });
		await begin(event, result.account, result.session);
		redirect(303, resolve('/join/[token]', { token: event.params.token }));
	},

	/** Signed in as the address the link names: starts the team, with this account as its owner. */
	start: async (event) => {
		if (!event.locals.account)
			redirect(303, resolve('/join/[token]', { token: event.params.token }));
		const result = await useLink(
			await getDb(),
			event.params.token,
			event.locals.account.id,
			new Date(),
			event.getClientAddress()
		);
		if (!result.ok) return fail(400, { problems: { form: result.problem } });
		redirect(303, resolve('/(app)/team'));
	}
} satisfies Actions;
