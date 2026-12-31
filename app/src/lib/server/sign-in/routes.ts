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
import { claimUnverified } from './links.ts';
import { providersNow } from './live.ts';
import { PROVIDER_NAMES, type Provider } from './providers.ts';
import {
	CLAIM_SECONDS,
	claimCookie,
	FLOW_SECONDS,
	newFlow,
	openClaim,
	sealClaim,
	sealFlow,
	STATE_PATH,
	stateCookie,
	type FlowKind
} from './state.ts';

/** What the callback page shows when it does not redirect: why it stopped, or the recovery codes of a new account. */
export type CallbackData =
	| { ok: false; message: string; provider: string; to: string | null }
	| { ok: true; codes: string[]; to: string | null };

/** Leaves for the provider, to sign in or to connect: the state cookie, then its own page. */
async function leave(
	event: RequestEvent,
	provider: Provider,
	kind: FlowKind,
	accountId: string | null,
	to: string | null
): Promise<never> {
	const { url, cookies } = event;
	const providers = await providersNow(url.origin);
	const config = providers.on[provider];
	// A provider that is off does not exist: no page, no button, no way to start it.
	if (!config || !providers.lock) error(404, 'Not found');
	const redirectUri = `${providers.origin}/signin/${provider}/callback`;
	const { flow, challenge } = newFlow({
		provider,
		kind,
		accountId,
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

/**
 * "Continue with Google" or "with GitHub": a plain link that leaves to sign in. Connecting is never started here:
 * a link can be followed without the person meaning it, so the old `?connect=1` only goes to the Account page,
 * whose form asks who they are first (ADR-0049 rule 1).
 */
export async function startFlow(event: RequestEvent, provider: Provider): Promise<never> {
	const { url } = event;
	if (url.searchParams.has('connect')) redirect(303, resolve('/(app)/account/sign-in'));
	return leave(event, provider, 'signin', null, samePath(url.searchParams.get('to'), url.origin));
}

/** Leaves to connect a provider to this account, once the Account page's form has checked it is them. */
export function startConnect(
	event: RequestEvent,
	provider: Provider,
	accountId: string
): Promise<never> {
	return leave(event, provider, 'connect', accountId, null);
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
		case 'claim':
			// Sealed in its own cookie while the person reads what claiming the account would do.
			cookies.set(
				claimCookie(provider),
				sealClaim(providers.lock, {
					provider,
					subject: finished.identity.subject,
					email: finished.identity.email,
					to: back(finished.to),
					until: now.getTime() + CLAIM_SECONDS * 1000
				}),
				{
					path: STATE_PATH,
					httpOnly: true,
					sameSite: 'lax',
					secure: __KAIRAN_HOSTED__,
					maxAge: CLAIM_SECONDS
				}
			);
			redirect(303, resolve('/signin/[provider]/claim', { provider }));
	}
}

/** What the claim page shows: the email to claim and through which provider, or why there is nothing to claim. */
export type ClaimData =
	| { open: true; email: string; provider: string }
	| { open: false; message: string; provider: string };

const NO_CLAIM =
	'There is nothing to confirm here, or it took too long. Start again from the sign-in page.';

/** The claim page (ADR-0049 rule 4): reads the claim's cookie and says what claiming would do. */
export async function showClaim(event: RequestEvent, provider: Provider): Promise<ClaimData> {
	event.setHeaders({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' });
	const providers = await providersNow(event.url.origin);
	if (!providers.on[provider] || !providers.lock) error(404, 'Not found');
	const name = PROVIDER_NAMES[provider];
	const claim = openClaim(
		providers.lock,
		event.cookies.get(claimCookie(provider)),
		provider,
		new Date()
	);
	return claim
		? { open: true, email: claim.email, provider: name }
		: { open: false, message: NO_CLAIM, provider: name };
}

/**
 * The person confirmed: takes the account over, signs this browser in as it, and answers with its new recovery
 * codes, shown once. The claim is used once, whatever follows.
 */
export async function finishClaim(event: RequestEvent, provider: Provider): Promise<CallbackData> {
	const { url, cookies, locals } = event;
	const providers = await providersNow(url.origin);
	if (!providers.on[provider] || !providers.lock) error(404, 'Not found');
	const now = new Date();
	const name = PROVIDER_NAMES[provider];
	const claim = openClaim(providers.lock, cookies.get(claimCookie(provider)), provider, now);
	cookies.delete(claimCookie(provider), { path: STATE_PATH });
	if (!claim) return { ok: false, message: NO_CLAIM, provider: name, to: null };
	let taken;
	try {
		taken = await claimUnverified(await getDb(), provider, claim, now);
	} catch (failure) {
		console.error(
			`${locals.requestId} claiming an account with ${provider} failed:`,
			loggable(failure)
		);
		return {
			ok: false,
			message: 'Something went wrong. Please try again.',
			provider: name,
			to: null
		};
	}
	if (!taken.ok)
		return {
			ok: false,
			message:
				taken.reason === 'verified'
					? `That account's email has been shown to be its own since. Sign in as you usually do, then connect ${name} on your Account page.`
					: taken.reason === 'taken'
						? `That ${name} account is already connected to another Kairan account.`
						: 'That account is gone. Start again from the sign-in page.',
			provider: name,
			to: null
		};
	await begin(event, taken.account, taken.session);
	return { ok: true, codes: taken.recoveryCodes, to: samePath(claim.to, url.origin) };
}
