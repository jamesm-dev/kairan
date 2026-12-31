import adapter from '@sveltejs/adapter-netlify';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { connectSources } from './src/lib/live/address.ts';

export default defineConfig(({ command, mode }) => {
	// `pnpm build` is production: no local database in the bundle, and Netlify's output written.
	// `vite build --mode test` is the same app for the browser tests, with the in-process database
	// kept and no Netlify output, served by `vite preview`.
	const hosted = command === 'build' && mode !== 'test';
	return {
		define: { __KAIRAN_HOSTED__: JSON.stringify(hosted) },
		// A font small enough to inline would become a data: address, which the policy below refuses.
		build: { assetsInlineLimit: 0 },
		plugins: [
			tailwindcss(),
			sveltekit({
				compilerOptions: {
					// Runes everywhere except in libraries. Can be removed in Svelte 6.
					runes: ({ filename }) =>
						filename.split(/[/\\]/).includes('node_modules') ? undefined : true
				},
				// Passed explicitly, so a setting in Netlify cannot switch the app to edge functions.
				adapter: hosted ? adapter({ edge: false }) : undefined,
				csp: {
					mode: 'auto',
					directives: {
						'default-src': ['self'],
						'script-src': ['self'],
						'style-src': ['self'],
						// SvelteKit's screen-reader announcer has one inline style. This allows exactly that
						// one, by its hash. If an upgrade changes it, the browser test that looks for policy
						// errors fails and prints the new hash.
						'style-src-attr': [
							'unsafe-hashes',
							'sha256-S8qMpvofolR8Mpjy4kQvEm7m1q8clzU4dfDH0AmvZjo='
						],
						'img-src': ['self'],
						// Published with the live service's address set where it is built: exactly that one
						// address more (wss://<project>.supabase.co), checked in lib/live/address.ts. Else the site.
						'connect-src': connectSources(hosted, process.env.LIVE_WSS_URL),
						'frame-ancestors': ['none'],
						'base-uri': ['self'],
						'form-action': ['self'],
						'object-src': ['none']
					}
				}
			})
		],
		test: {
			expect: { requireAssertions: true },
			// A forgotten it.only would run that one test and pass. Refused everywhere, not only with a CI
			// setting, since the checks also run at push (ADR-0025). To run one file: pnpm test:unit <name>.
			allowOnly: false,
			// Each database test starts its own in-process Postgres, which can take seconds on a busy
			// machine. That must not count against a single test. Some tests open more than one, and on a
			// laptop short of memory they have taken 35 seconds: give them room, while a hang still fails.
			testTimeout: 90_000,
			hookTimeout: 120_000,
			maxWorkers: 4,
			reporters: ['default', 'junit'],
			outputFile: { junit: 'reports/vitest.xml' },
			environment: 'node',
			// Vitest swaps every stylesheet for nothing. These two are read as text (`?raw`) by the
			// downloads, which inline them into the files they make.
			css: { include: [/[\\/](app|markdown)\.css\?raw$/] },
			include: [
				'src/**/*.test.ts',
				'netlify/**/*.test.ts',
				'evals/**/*.test.ts',
				'tools/**/*.test.ts'
			]
		}
	};
});
