/**
 * What the routes of Google and GitHub sign-in do, written once for both (ADR-0045, TSK-35B451): leaving for the
 * provider, and coming back. The route files only name their provider. Not an action module: the changes are in
 * links.ts and callback.ts.
 */
import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import {
	SESSION_COOKIE,
	signOut,
	type Account,
	type NewSession
} from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { loggable } from '#lib/server/errors.ts';
import { samePath } from '#lib/server/same-path.ts';
import { setSessionCookie } from '#lib/server/session-cookie.ts';
import { finishFlow } from './callback.ts';
import { authorizeUrl } from './exchange.ts';
import { providersNow } from './live.ts';
import { PROVIDER_NAMES, type Provider } from './providers.ts';
import { FLOW_SECONDS, newFlow, sealFlow, STATE_PATH, stateCookie } from './state.ts';

/** What the callback page shows when it does not redirect: why it stopped, or the recovery codes of a new account. */
export type CallbackData =
	| { ok: false; message: string; provider: string; to: string | null }
	| { ok: true; codes: string[]; to: string | null };

/** Leaves for the provider: the state cookie, then its own page. */
export async function startFlow(event: RequestEvent, provider: Provider): Promise<never> {
	const { url, locals, cookies } = event;
	const providers = await providersNow(url.origin);
	const config = providers.on[provider];
	// A provider that is off does not exist: no page, no button, no way to start it.
	if (!config || !providers.lock) error(404, 'Not found');
	const connect = url.searchParams.get('connect') === '1';
	if (connect && !locals.account)
		redirect(303, `${resolve('/signin')}?to=${encodeURIComponent('/account/sign-in')}`);
	const to = connect ? null : samePath(url.searchParams.get('to'), url.origin);
	const redirectUri = `${providers.origin}/signin/${provider}/callback`;
	const { flow, challenge } = newFlow({
		provider,
		kind: connect ? 'connect' : 'signin',
		accountId: connect ? (locals.account?.id ?? null) : null,
		to,
		redirectUri,
		now: new Date()
	});
	cookies.set(stateCookie(provider), sealFlow(providers.lock, flow), {
		path: STATE_PATH,
		httpOnly: true,
		sameSite: 'lax',
		secure: __KAIRAN_HOSTED__,
		maxAge: FLOW_SECONDS
	});
	redirect(303, authorizeUrl(config, { redirectUri, state: flow.state, challenge }));
}

/** The session as the sign-in page starts it: this browser's older one ends, and this request sees the new one. */
async function begin(event: RequestEvent, account: Account, session: NewSession) {
	const old = event.cookies.get(SESSION_COOKIE);
	if (old && old !== session.token) {
		try {
			await signOut(await getDb(), old);
		} catch (failure) {
			console.error(`${event.locals.requestId} ending the old session failed:`, loggable(failure));
		}
	}
	setSessionCookie(event.cookies, session.token, session.expiresAt);
	event.locals.account = account;
}

/** Comes back from the provider: finishes the flow, and redirects or answers with what the page shows. */
export async function finishCallback(
	event: RequestEvent,
	provider: Provider
): Promise<CallbackData> {
	const { url, cookies, locals } = event;
	event.setHeaders({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' });
	const providers = await providersNow(url.origin);
	const config = providers.on[provider];
	if (!config || !providers.lock) error(404, 'Not found');
	const sealed = cookies.get(stateCookie(provider));
	// Used once, whatever follows: a reload or a copied address finds nothing to finish.
	cookies.delete(stateCookie(provider), { path: STATE_PATH });
	const now = new Date();
	const name = PROVIDER_NAMES[provider];
	let finished;
	try {
		finished = await finishFlow(
			await getDb(),
			config,
			{
				lock: providers.lock,
				now,
				client: event.getClientAddress(),
				signedInAs: locals.account?.id ?? null
			},
			{
				sealed,
				state: url.searchParams.get('state'),
				code: url.searchParams.get('code'),
				denied: url.searchParams.has('error')
			}
		);
	} catch (failure) {
		console.error(`${locals.requestId} sign-in with ${provider} failed:`, loggable(failure));
		return {
			ok: false,
			message: 'Something went wrong. Please try again.',
			provider: name,
			to: null
		};
	}
	// Checked again here, though it was checked when the flow started.
	const back = (to: string | null) => samePath(to, url.origin);
	switch (finished.done) {
		case 'refused':
			return { ok: false, message: finished.message, provider: name, to: back(finished.to) };
		case 'connected':
			redirect(303, resolve('/(app)/account/sign-in'));
		// eslint-disable-next-line no-fallthrough -- redirect() never returns
		case 'signed-in':
			await begin(event, finished.account, finished.session);
			redirect(303, back(finished.to) ?? resolve('/(app)/dashboard'));
		// eslint-disable-next-line no-fallthrough -- redirect() never returns
		case 'created':
			await begin(event, finished.account, finished.session);
			return { ok: true, codes: finished.recoveryCodes, to: back(finished.to) };
	}
}
