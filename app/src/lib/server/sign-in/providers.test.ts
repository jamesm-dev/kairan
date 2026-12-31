/** TSK-35B451, TSK-009456: which providers are on, and that the published site never plays one by a stand-in. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PROVIDERS, configFor, providersOn, type Provider } from './providers.ts';
import { challengeOf } from './state.ts';
import { standInEndpoints } from './stand-in.ts';

const STAND_IN = standInEndpoints('http://localhost:5173');
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const BOTH = {
	GOOGLE_CLIENT_ID: 'google-id',
	GOOGLE_CLIENT_SECRET: 'google-shh',
	GITHUB_CLIENT_ID: 'github-id',
	GITHUB_CLIENT_SECRET: 'github-shh'
};

describe('TSK-35B451 a provider is on only when both of its values are set', () => {
	it('needs the id and the secret', () => {
		const where = { hosted: true, standIn: null };
		expect(providersOn({}, where)).toEqual([]);
		expect(providersOn({ GOOGLE_CLIENT_ID: 'a' }, where)).toEqual([]);
		expect(providersOn({ GOOGLE_CLIENT_SECRET: 'a' }, where)).toEqual([]);
		expect(providersOn({ GOOGLE_CLIENT_ID: ' ', GOOGLE_CLIENT_SECRET: 'a' }, where)).toEqual([]);
		expect(providersOn({ GITHUB_CLIENT_ID: 'a', GITHUB_CLIENT_SECRET: 'b' }, where)).toEqual([
			'github'
		]);
		expect(providersOn(BOTH, where)).toEqual([...PROVIDERS]);
	});

	it('uses the endpoints and scopes the providers publish', () => {
		const google = configFor('google', BOTH, { hosted: true, standIn: null });
		expect(google?.endpoints).toEqual({
			authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
			token: 'https://oauth2.googleapis.com/token', // secret-scan: allow (a public address)
			userinfo: 'https://openidconnect.googleapis.com/v1/userinfo'
		});
		expect(google?.scope).toBe('openid email profile');
		const github = configFor('github', BOTH, { hosted: true, standIn: null });
		expect(github?.endpoints).toEqual({
			authorize: 'https://github.com/login/oauth/authorize',
			token: 'https://github.com/login/oauth/access_token', // secret-scan: allow (a public address)
			user: 'https://api.github.com/user',
			emails: 'https://api.github.com/user/emails'
		});
		expect(github?.scope).toBe('user:email');
	});
});

describe('TSK-009456 the stand-in plays a provider only off the published site', () => {
	it('plays an unset provider on a computer, and uses the real one when it is set', () => {
		const local = { hosted: false, standIn: STAND_IN };
		for (const provider of PROVIDERS) {
			const played = configFor(provider, {}, local);
			expect(played?.standIn).toBe(true);
			expect(played?.endpoints).toEqual(STAND_IN[provider]);
		}
		const real = configFor('google', BOTH, local);
		expect(real?.standIn).toBe(false);
		expect(real?.endpoints.token).toBe('https://oauth2.googleapis.com/token');
	});

	it('never selects the stand-in when published, whatever is passed in', () => {
		for (const provider of PROVIDERS as readonly Provider[]) {
			expect(configFor(provider, {}, { hosted: true, standIn: STAND_IN })).toBeNull();
			expect(
				configFor(provider, { GOOGLE_CLIENT_ID: 'only-one' }, { hosted: true, standIn: STAND_IN })
			).toBeNull();
		}
		expect(providersOn({}, { hosted: true, standIn: STAND_IN })).toEqual([]);
		const endpoints = Object.values(
			configFor('github', BOTH, { hosted: true, standIn: STAND_IN })!.endpoints
		);
		expect(endpoints.every((e) => e.startsWith('https://'))).toBe(true);
	});

	it('is reached only behind a check that the site is not published', () => {
		const files = [
			'src/lib/server/sign-in/live.ts',
			'src/routes/dev/sign-in/[provider]/+page.server.ts',
			'src/routes/dev/sign-in/[provider]/[end]/+server.ts'
		].map((f) => readFileSync(join(ROOT, f), 'utf8'));
		for (const source of files) {
			// Every dynamic import sits inside an `if (!__KAIRAN_HOSTED__ …)` block.
			for (const m of source.matchAll(
				/import\('(?:\.|#lib\/server\/sign-in)\/(?:sign-in\/)?stand-in\.ts'\)/g
			)) {
				const before = source.slice(0, m.index);
				const guard = before.lastIndexOf('if (!__KAIRAN_HOSTED__');
				expect(guard, 'the import has no guard before it').toBeGreaterThan(-1);
				expect(before.slice(guard)).not.toMatch(/\n}\n/);
			}
		}
	});

	it('is imported by no other file than those, and the pure modules never import it', () => {
		const offenders: string[] = [];
		const walk = (dir: string): string[] =>
			readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
				e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]
			);
		for (const file of walk(join(ROOT, 'src')).filter((f) => /\.(ts|svelte)$/.test(f))) {
			if (/\.test\.ts$/.test(file) || file.endsWith('stand-in.ts')) continue;
			const source = readFileSync(file, 'utf8');
			if (!/stand-in\.ts'/.test(source)) continue;
			const name = file.replace(ROOT, '').replaceAll('\\', '/');
			if (/(?:^|[^(])\s*(?:import|export)[^(\n]*from\s*'[^']*stand-in\.ts'/.test(source))
				offenders.push(`${name} imports it statically`);
			if (
				![
					'src/lib/server/sign-in/live.ts',
					'src/routes/dev/sign-in/[provider]/+page.server.ts',
					'src/routes/dev/sign-in/[provider]/[end]/+server.ts'
				].includes(name)
			)
				offenders.push(`${name} reaches it`);
		}
		expect(offenders).toEqual([]);
	});

	it('answers with the same PKCE as a real provider', () => {
		// The example in RFC 7636, appendix B.
		expect(challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
			'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
		);
	});
});
