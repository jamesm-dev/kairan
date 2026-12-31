/**
 * The stand-in that plays Google and GitHub on a computer and in tests (ADR-0045 rule 8, TSK-009456): a page that
 * asks which email to sign in as, and token and user endpoints that answer as the real ones do, so the whole flow
 * runs with neither provider. LOCAL ONLY: the published build never imports this file (the routes reach it
 * behind `__KAIRAN_HOSTED__`, which the build removes), and its routes answer 404 there. It trusts anyone who
 * can reach it, which on a computer is the person at it.
 */
import { createHash } from 'node:crypto';
import { checkEmail } from '#lib/server/accounts/index.ts';
import { challengeOf } from './state.ts';
import type { Endpoints, Provider } from './providers.ts';

/** Where the stand-in's pages and endpoints are, from the site's own address. */
export function standInEndpoints(origin: string): Record<Provider, Endpoints> {
	const at = (provider: Provider, end: string) => `${origin}/dev/sign-in/${provider}${end}`;
	return {
		google: {
			authorize: at('google', ''),
			token: at('google', '/token'),
			userinfo: at('google', '/userinfo')
		},
		github: {
			authorize: at('github', ''),
			token: at('github', '/token'),
			user: at('github', '/user'),
			emails: at('github', '/emails')
		}
	};
}

export const STAND_IN_ID = 'kairan-stand-in';
const LASTS_MS = 10 * 60 * 1000;

/** One fixed number for each email, as a provider's account id is for its person: the same email, the same account. */
export const subjectOf = (provider: Provider, email: string) =>
	String(
		parseInt(createHash('sha256').update(`${provider}:${email}`).digest('hex').slice(0, 10), 16) + 1
	);

const pack = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const unpack = (text: string): Record<string, unknown> | null => {
	try {
		const value: unknown = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
		return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
	} catch {
		return null;
	}
};

/** What the stand-in page asked for, checked: the callback address must be this site's own for this provider. */
export function askedFor(
	provider: Provider,
	origin: string,
	query: URLSearchParams
): { state: string; challenge: string; redirectUri: string } | null {
	const redirectUri = query.get('redirect_uri') ?? '';
	const state = query.get('state') ?? '';
	const challenge = query.get('code_challenge') ?? '';
	if (redirectUri !== `${origin}/signin/${provider}/callback`) return null;
	if (query.get('client_id') !== STAND_IN_ID || query.get('response_type') !== 'code') return null;
	if (query.get('code_challenge_method') !== 'S256' || !state || !challenge) return null;
	return { state, challenge, redirectUri };
}

/** The code the stand-in hands back, holding who signed in and the challenge it will check at the token step. */
export function makeCode(args: {
	provider: Provider;
	email: string;
	verified: boolean;
	challenge: string;
	redirectUri: string;
}): { ok: true; code: string } | { ok: false; problem: string } {
	const checked = checkEmail(args.email);
	if ('problem' in checked) return { ok: false, problem: checked.problem };
	return {
		ok: true,
		code: pack({
			p: args.provider,
			email: checked.email,
			verified: args.verified,
			challenge: args.challenge,
			redirectUri: args.redirectUri,
			until: Date.now() + LASTS_MS
		})
	};
}

// The site's own server is the one asking, so each answer closes its connection: on a busy laptop a request
// sent on a kept-alive one the server had just closed failed as "did not answer" (a push, 2026-12-25).
const JSON_HEADERS = {
	'content-type': 'application/json',
	'cache-control': 'no-store',
	connection: 'close'
};
const reply = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

/** The token endpoint: checks the code, the client, the callback address and PKCE as a provider does. */
export function tokenReply(provider: Provider, form: URLSearchParams): Response {
	const code = unpack(form.get('code') ?? '');
	const ok =
		code?.p === provider &&
		typeof code.until === 'number' &&
		code.until > Date.now() &&
		form.get('client_id') === STAND_IN_ID &&
		form.get('client_secret') === STAND_IN_ID &&
		form.get('grant_type') === 'authorization_code' &&
		form.get('redirect_uri') === code.redirectUri &&
		challengeOf(form.get('code_verifier') ?? '') === code.challenge;
	if (!ok) return reply(400, { error: 'invalid_grant' });
	return reply(200, {
		access_token: pack({ p: provider, email: code.email, verified: code.verified }),
		token_type: 'bearer'
	});
}

const person = (provider: Provider, authorization: string | null) => {
	const token = /^Bearer (\S+)$/.exec(authorization ?? '')?.[1];
	const found = token ? unpack(token) : null;
	if (!found || found.p !== provider || typeof found.email !== 'string') return null;
	return { email: found.email, verified: found.verified === true };
};

/** The user endpoints: Google's `userinfo`, and GitHub's `user` and `emails`. */
export function userReply(provider: Provider, end: string, authorization: string | null): Response {
	const who = person(provider, authorization);
	if (!who) return reply(401, { error: 'invalid_token' });
	const subject = subjectOf(provider, who.email);
	if (provider === 'google' && end === 'userinfo')
		return reply(200, { sub: subject, email: who.email, email_verified: who.verified });
	if (provider === 'github' && end === 'user')
		return reply(200, { id: Number(subject), login: 'stand-in' });
	if (provider === 'github' && end === 'emails')
		return reply(200, [{ email: who.email, primary: true, verified: who.verified }]);
	return reply(404, { error: 'not_found' });
}
