import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import {
	createAccount,
	lookupEmail,
	recoverWithCode,
	signIn,
	signOut,
	SESSION_COOKIE,
	type Account,
	type NewSession,
	type Problems
} from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { loggable } from '#lib/server/errors.ts';
import { samePath } from '#lib/server/same-path.ts';
import { availableProviders } from '#lib/server/sign-in/live.ts';
import { setSessionCookie } from '#lib/server/session-cookie.ts';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/** The one page's steps. Each action answers with the step to show next. */
export type Step = 'email' | 'password' | 'create' | 'recover' | 'codes';
export type StepData = {
	step: Step;
	email: string;
	problems: Problems;
	codes?: string[];
	/** Where to go once signed in: a path on this site, carried through every step. */
	to: string | null;
};

/** The demo account is told about only off the live site: the hosted build contains neither value. */
export const load: PageServerLoad = async ({ locals, request, url }) => {
	const to = samePath(url.searchParams.get('to'), url.origin);
	// Only a plain visit is sent on: the page that shows the recovery codes is itself a POST.
	if (request.method === 'GET' && locals.account) redirect(303, to ?? resolve('/(app)/dashboard'));
	const providers = await shownProviders(url.origin, locals.requestId);
	if (!__KAIRAN_HOSTED__) {
		const { DEMO_ACCOUNT } = await import('#lib/server/accounts/demo.ts');
		return { demo: DEMO_ACCOUNT, to, providers };
	}
	return { demo: null, to, providers };
};

/** Google and GitHub buttons, for the providers set up (ADR-0045). The page still works with none if this fails. */
async function shownProviders(origin: string, requestId: string) {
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

/** The return path a form carried, if it is one on this site; never an address elsewhere. */
const returnTo = (event: RequestEvent, data: FormData) =>
	samePath(data.get('to'), event.url.origin);

/** Where a person goes once signed in. */
const home = (to: string | null) => to ?? resolve('/(app)/dashboard');

/** A slowed request is a 429; anything else the person can fix is a 400. */
const statusOf = (problems: Problems) => (problems.form?.startsWith('Too many') ? 429 : 400);

/** Never carries a password or a code back: only the step, the email and the problems. */
function again(step: Step, email: string, problems: Problems, to: string | null) {
	// A problem with the email itself sends the person back to the first step.
	const where = problems.email ? 'email' : step;
	return fail(statusOf(problems), { step: where, email, problems, to } satisfies StepData);
}

async function begin(event: RequestEvent, account: Account, session: NewSession) {
	// Someone already signed in on this browser (a shared device): their old session ends now.
	const old = event.cookies.get(SESSION_COOKIE);
	if (old && old !== session.token) {
		try {
			await signOut(await getDb(), old);
		} catch (error) {
			console.error(`${event.locals.requestId} ending the old session failed:`, loggable(error));
		}
	}
	setSessionCookie(event.cookies, session.token, session.expiresAt);
	// Layout data is loaded after the action in the same request: it must see the new session.
	event.locals.account = account;
}

export const actions = {
	email: async (event) => {
		const data = await event.request.formData();
		const typed = field(data, 'email');
		const to = returnTo(event, data);
		const found = await lookupEmail(
			await getDb(),
			{ email: typed },
			new Date(),
			event.getClientAddress()
		);
		if (!found.ok) return again('email', typed, found.problems, to);
		return {
			step: found.exists ? 'password' : 'create',
			email: found.email,
			problems: {},
			to
		} satisfies StepData;
	},

	password: async (event) => {
		const data = await event.request.formData();
		const email = field(data, 'email');
		const result = await signIn(
			await getDb(),
			{ email, password: field(data, 'password') },
			new Date(),
			event.getClientAddress()
		);
		const to = returnTo(event, data);
		if (!result.ok) return again('password', email, result.problems, to);
		await begin(event, result.account, result.session);
		redirect(303, home(to));
	},

	create: async (event) => {
		const data = await event.request.formData();
		const email = field(data, 'email');
		const result = await createAccount(
			await getDb(),
			{ email, password: field(data, 'password'), confirm: field(data, 'confirm') },
			new Date(),
			event.getClientAddress()
		);
		const to = returnTo(event, data);
		if (!result.ok) return again(result.exists ? 'password' : 'create', email, result.problems, to);
		await begin(event, result.account, result.session);
		// Signing up never starts a team (ADR-0044, TSK-FF1499): the account is solo until an invite link or an
		// approved request's link brings it into one.
		return {
			step: 'codes',
			email: result.account.email,
			problems: {},
			codes: result.recoveryCodes,
			to
		} satisfies StepData;
	},

	forgot: async (event) => {
		const data = await event.request.formData();
		const typed = field(data, 'email');
		const to = returnTo(event, data);
		const found = await lookupEmail(
			await getDb(),
			{ email: typed },
			new Date(),
			event.getClientAddress()
		);
		if (!found.ok) return again('email', typed, found.problems, to);
		return { step: 'recover', email: found.email, problems: {}, to } satisfies StepData;
	},

	recover: async (event) => {
		const data = await event.request.formData();
		const email = field(data, 'email');
		const result = await recoverWithCode(
			await getDb(),
			{
				email,
				code: field(data, 'code'),
				password: field(data, 'password'),
				confirm: field(data, 'confirm'),
				// An unticked box is not sent: a hidden mark says the choice was on the page.
				withdrawKeys: data.has('shown') ? data.has('withdraw') : true
			},
			new Date(),
			event.getClientAddress()
		);
		const to = returnTo(event, data);
		if (!result.ok) return again('recover', email, result.problems, to);
		await begin(event, result.account, result.session);
		redirect(303, home(to));
	}
} satisfies Actions;
