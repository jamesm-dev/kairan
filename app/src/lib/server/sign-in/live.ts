/**
 * The providers as this site is set up right now (ADR-0045 rules 7 and 8): the settings, the key a flow's
 * cookie is sealed under, and, only off the published site and only beside the local database, the stand-in.
 * Every page and route that touches a provider goes through here. This is the one place that reads the
 * settings, so the stand-in is chosen in one place: behind `__KAIRAN_HOSTED__`, which the build removes.
 */
import {
	GITHUB_CLIENT_ID,
	GITHUB_CLIENT_SECRET,
	GOOGLE_CLIENT_ID,
	GOOGLE_CLIENT_SECRET,
	URL as SITE_URL
} from '$app/env/private';
import { databaseUrl } from '#lib/server/db/index.ts';
import { isPostgresUrl } from '#lib/server/db/postgres.ts';
import { keyLock } from '#lib/server/team/key-secret.ts';
import {
	PROVIDERS,
	configFor,
	type Endpoints,
	type Provider,
	type ProviderConfig
} from './providers.ts';

const SETTINGS = { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET };

/** The site's own address as the providers are told it: the published address when set, else the request's. */
export function siteOrigin(requestOrigin: string): string {
	if (__KAIRAN_HOSTED__ && SITE_URL) {
		try {
			return new URL(SITE_URL).origin;
		} catch {
			// A setting that is not an address: the request's own is used.
		}
	}
	return requestOrigin;
}

export type Providers = {
	/** What a flow's cookie is sealed under; null when there is no secret, which turns every provider off. */
	lock: Buffer | null;
	on: Record<Provider, ProviderConfig | null>;
	origin: string;
};

export async function providersNow(requestOrigin: string): Promise<Providers> {
	const origin = siteOrigin(requestOrigin);
	const lock = await keyLock();
	let standIn: Record<Provider, Endpoints> | null = null;
	if (!__KAIRAN_HOSTED__) {
		// Only beside the local database: a stand-in next to real data would let anyone in as anyone.
		const url = databaseUrl();
		if (!url || !isPostgresUrl(url)) {
			const { standInEndpoints } = await import('./stand-in.ts');
			standIn = standInEndpoints(origin);
		}
	}
	const where = { hosted: __KAIRAN_HOSTED__, standIn };
	return {
		lock,
		origin,
		on: {
			google: lock ? configFor('google', SETTINGS, where) : null,
			github: lock ? configFor('github', SETTINGS, where) : null
		}
	};
}

/** The providers whose buttons show, in order. */
export async function availableProviders(requestOrigin: string): Promise<Provider[]> {
	const { on } = await providersNow(requestOrigin);
	return PROVIDERS.filter((p) => on[p] !== null);
}
