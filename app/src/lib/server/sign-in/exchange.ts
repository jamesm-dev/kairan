/**
 * The three requests of a sign-in, by hand with `fetch` (ADR-0045 rules 1 to 3, TSK-35B451): where to send
 * the person, trading the code for a token, and asking who that is. Every request has a timeout and a size
 * limit, follows no redirect, and nothing here logs or keeps a code, a token, an email or an address: a
 * failure is only a fixed reason. The token is used for these requests and then dropped.
 */
import { checkEmail } from '#lib/server/accounts/index.ts';
import type { ProviderConfig } from './providers.ts';

export const REQUEST_TIMEOUT_MS = 8000;
const MOST_BYTES = 64 * 1024;
/** The GitHub REST version this was written against (read 2026-12-21). */
const GITHUB_API_VERSION = '2026-03-10';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Who the provider says this is: its own stable id, and an email it has verified. */
export type Identity = { subject: string; email: string };
export type Refusal = 'exchange' | 'reply' | 'unverified';

/** Where to send the person: the provider's own page, with PKCE (method S256) and the state. */
export function authorizeUrl(
	config: ProviderConfig,
	args: { redirectUri: string; state: string; challenge: string }
): string {
	const url = new URL(config.endpoints.authorize);
	url.searchParams.set('client_id', config.clientId);
	url.searchParams.set('redirect_uri', args.redirectUri);
	url.searchParams.set('response_type', 'code');
	url.searchParams.set('scope', config.scope);
	url.searchParams.set('state', args.state);
	url.searchParams.set('code_challenge', args.challenge);
	url.searchParams.set('code_challenge_method', 'S256');
	return url.toString();
}

/** The answer's text, or null once it passes MOST_BYTES: a large answer is never read whole. */
async function readCapped(response: Response): Promise<string | null> {
	if (Number(response.headers.get('content-length')) > MOST_BYTES) {
		await response.body?.cancel();
		return null;
	}
	if (!response.body) return '';
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > MOST_BYTES) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	return new TextDecoder().decode(Buffer.concat(chunks));
}

/** One request, its JSON answer or null: any failure, a timeout, a redirect or a large answer is null. */
async function ask(fetchFn: Fetch, url: string, init: RequestInit): Promise<unknown> {
	try {
		const response = await fetchFn(url, {
			...init,
			redirect: 'error',
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		});
		if (!response.ok) {
			await response.body?.cancel();
			return null;
		}
		const body = await readCapped(response);
		return body === null ? null : (JSON.parse(body) as unknown);
	} catch {
		return null;
	}
}

const object = (value: unknown): Record<string, unknown> | null =>
	value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;

/**
 * Only the local stand-in's token address is on the site's own origin. SvelteKit refuses a form posted to the site
 * without its own Origin, so the server names it there; a real provider's address is elsewhere and gets none.
 */
function sameSiteOrigin(endpoint: string, redirectUri: string): { origin?: string } {
	try {
		const site = new URL(redirectUri).origin;
		return new URL(endpoint).origin === site ? { origin: site } : {};
	} catch {
		return {};
	}
}

/** The code traded for a token, with the verifier sent so the provider checks it against the challenge. */
async function tokenFor(
	config: ProviderConfig,
	args: { code: string; verifier: string; redirectUri: string },
	fetchFn: Fetch
): Promise<string | null> {
	const answer = object(
		await ask(fetchFn, config.endpoints.token, {
			method: 'POST',
			headers: {
				'content-type': 'application/x-www-form-urlencoded',
				// GitHub answers in form encoding unless asked for JSON.
				accept: 'application/json',
				...sameSiteOrigin(config.endpoints.token, args.redirectUri)
			},
			body: new URLSearchParams({
				code: args.code,
				client_id: config.clientId,
				client_secret: config.clientSecret,
				redirect_uri: args.redirectUri,
				grant_type: 'authorization_code',
				code_verifier: args.verifier
			}).toString()
		})
	);
	const token = answer?.access_token;
	return typeof token === 'string' && token !== '' && token.length <= 4096 ? token : null;
}

const GITHUB_HEADERS = {
	accept: 'application/vnd.github+json',
	'x-github-api-version': GITHUB_API_VERSION,
	'user-agent': 'kairan'
};

/** Google: the account is `sub`, and the email counts only when Google says it is verified. */
async function googleIdentity(
	config: ProviderConfig,
	token: string,
	fetchFn: Fetch
): Promise<Identity | Refusal> {
	const info = object(
		await ask(fetchFn, config.endpoints.userinfo ?? '', {
			method: 'GET',
			headers: { accept: 'application/json', authorization: `Bearer ${token}` }
		})
	);
	const sub = info?.sub;
	if (typeof sub !== 'string' || sub === '' || sub.length > 255) return 'reply';
	if (info?.email_verified !== true) return 'unverified';
	const checked = checkEmail(info.email);
	return 'email' in checked ? { subject: sub, email: checked.email } : 'unverified';
}

/** GitHub: the account is the numeric id; the email is the one that is primary and verified. */
async function githubIdentity(
	config: ProviderConfig,
	token: string,
	fetchFn: Fetch
): Promise<Identity | Refusal> {
	const headers = { ...GITHUB_HEADERS, authorization: `Bearer ${token}` };
	const [who, list] = await Promise.all([
		ask(fetchFn, config.endpoints.user ?? '', { method: 'GET', headers }),
		ask(fetchFn, config.endpoints.emails ?? '', { method: 'GET', headers })
	]);
	const id = object(who)?.id;
	if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return 'reply';
	if (!Array.isArray(list)) return 'reply';
	for (const item of list) {
		const entry = object(item);
		if (entry?.primary === true && entry.verified === true) {
			const checked = checkEmail(entry.email);
			if ('email' in checked) return { subject: String(id), email: checked.email };
		}
	}
	return 'unverified';
}

/** Trades the code, then reads who it is: an identity, or why not. */
export async function identify(
	config: ProviderConfig,
	args: { code: string; verifier: string; redirectUri: string },
	fetchFn: Fetch = fetch
): Promise<{ ok: true; identity: Identity } | { ok: false; reason: Refusal }> {
	const token = await tokenFor(config, args, fetchFn);
	if (!token) return { ok: false, reason: 'exchange' };
	const found =
		config.provider === 'google'
			? await googleIdentity(config, token, fetchFn)
			: await githubIdentity(config, token, fetchFn);
	return typeof found === 'string' ? { ok: false, reason: found } : { ok: true, identity: found };
}
