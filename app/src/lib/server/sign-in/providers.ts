/**
 * The two providers and where each lives (ADR-0045 rules 2, 3, 7 and 8, TSK-35B451). Endpoints are the ones
 * Google and GitHub publish, read from their documents on 2026-12-21. A provider is on only when both of its
 * settings are there; the published site never plays one by a stand-in, so `standIn` is passed in and is null
 * there (TSK-009456).
 */
import { PROVIDERS, type Provider } from '#lib/sign-in.ts';

export { PROVIDERS, PROVIDER_NAMES, isProvider, type Provider } from '#lib/sign-in.ts';

/** The addresses a flow calls. Google reads one, GitHub two. */
export type Endpoints = {
	authorize: string;
	token: string;
	/** Google: the OpenID Connect user information. */
	userinfo?: string;
	/** GitHub: the signed-in user (the numeric id) and their email addresses. */
	user?: string;
	emails?: string;
};

export type ProviderConfig = {
	provider: Provider;
	clientId: string;
	clientSecret: string;
	scope: string;
	endpoints: Endpoints;
	/** True when a local stand-in plays the provider: no real address is called. */
	standIn: boolean;
};

export type ProviderSettings = {
	GOOGLE_CLIENT_ID?: string | undefined;
	GOOGLE_CLIENT_SECRET?: string | undefined;
	GITHUB_CLIENT_ID?: string | undefined;
	GITHUB_CLIENT_SECRET?: string | undefined;
};

const REAL: Record<Provider, { scope: string; endpoints: Endpoints }> = {
	google: {
		scope: 'openid email profile',
		endpoints: {
			authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
			token: 'https://oauth2.googleapis.com/token', // secret-scan: allow (a public address)
			userinfo: 'https://openidconnect.googleapis.com/v1/userinfo'
		}
	},
	github: {
		scope: 'user:email',
		endpoints: {
			authorize: 'https://github.com/login/oauth/authorize',
			token: 'https://github.com/login/oauth/access_token', // secret-scan: allow (a public address)
			user: 'https://api.github.com/user',
			emails: 'https://api.github.com/user/emails'
		}
	}
};

/** Both values set, whatever else. A value of only spaces is not set. */
function pair(provider: Provider, settings: ProviderSettings): [string, string] | null {
	const id = (
		provider === 'google' ? settings.GOOGLE_CLIENT_ID : settings.GITHUB_CLIENT_ID
	)?.trim();
	const secret = (
		provider === 'google' ? settings.GOOGLE_CLIENT_SECRET : settings.GITHUB_CLIENT_SECRET
	)?.trim();
	return id && secret ? [id, secret] : null;
}

/**
 * How one provider is reached, or null when it is off. Real settings always mean the real provider. Without
 * them, only off the published site, and only when a stand-in is passed in, the stand-in plays it. Published
 * (`hosted`), the stand-in is never chosen, whatever is passed.
 */
export function configFor(
	provider: Provider,
	settings: ProviderSettings,
	where: { hosted: boolean; standIn: Record<Provider, Endpoints> | null }
): ProviderConfig | null {
	const keys = pair(provider, settings);
	if (keys) {
		const real = REAL[provider];
		return {
			provider,
			clientId: keys[0],
			clientSecret: keys[1],
			scope: real.scope,
			endpoints: real.endpoints,
			standIn: false
		};
	}
	if (where.hosted || !where.standIn) return null;
	return {
		provider,
		clientId: 'kairan-stand-in',
		clientSecret: 'kairan-stand-in',
		scope: REAL[provider].scope,
		endpoints: where.standIn[provider],
		standIn: true
	};
}

/** The providers that are on, in the order the buttons show. */
export function providersOn(
	settings: ProviderSettings,
	where: { hosted: boolean; standIn: Record<Provider, Endpoints> | null }
): Provider[] {
	return PROVIDERS.filter((p) => configFor(p, settings, where) !== null);
}
