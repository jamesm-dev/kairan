/**
 * The one address the live service may have (ADR-0024). No imports at all: SvelteKit refuses `$app` imports in
 * `env.ts` and everything it imports, and vite.config.ts and the server read this too.
 */

/** The one address the content policy may allow: `wss://<project>.supabase.co`, nothing after it. */
const ADDRESS = /^wss:\/\/[a-z0-9]{1,63}\.supabase\.co$/;

/** The setting if it is exactly the live service's address, else null. */
export function liveAddress(value: string | null | undefined): string | null {
	const v = value?.trim();
	return v && ADDRESS.test(v) ? v : null;
}

/**
 * The content policy's `connect-src`: the site itself, and in the published build only, the live service's
 * one address, and only when the setting matches it exactly.
 */
export function connectSources(
	hosted: boolean,
	setting: string | null | undefined
): ['self'] | ['self', `wss://${string}.supabase.co`] {
	const address = hosted ? liveAddress(setting) : null;
	return address ? ['self', address as `wss://${string}.supabase.co`] : ['self'];
}
