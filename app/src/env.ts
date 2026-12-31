import { defineEnvVars } from '@sveltejs/kit/env';
import { liveAddress } from './lib/live/address.ts';
import { dollarsOf } from './lib/server/checks/settings.ts';

// The two Netlify functions read DATABASE_URL, JOB_SECRET, MEDIATOR and the keys themselves: SvelteKit does not
// run them. The site reads JOB_SECRET and URL here only to start the clash checker's worker after a submit.
export const variables = defineEnvVars({
	DATABASE_URL: {
		description:
			'Where the data lives: a postgres:// address (Supabase) in production; memory:// for a database that lives and dies with the process; any other value is a directory for a local database. Unset in development, it is .pglite/.',
		// Optional only so the build, which has no database, can run. getDb() refuses to work without
		// it outside development.
		schema: (value) => value || undefined
	},
	TEAM_KEY_SECRET: {
		description:
			'Any long random text, at least 32 characters: it locks the Claude key each team owner saves (ADR-0021). Unset on the published site, no key can be saved. Changing it makes every saved key unreadable. Unset on a computer, a secret kept next to the local data stands in.',
		schema: (value) => value || undefined
	},
	MEDIATOR: {
		description:
			'Which clash checker runs (ADR-0031): off, practice (free, no key) or claude. Unset on a computer, the practice checker. Unset on the published site, Claude if a key is there, else off.',
		schema: (value) => {
			const v = value?.trim();
			if (!v) return undefined;
			// Never repeats the value.
			if (v !== 'off' && v !== 'practice' && v !== 'claude')
				throw new Error('MEDIATOR must be off, practice or claude.');
			return v;
		}
	},
	ANTHROPIC_API_KEY: {
		description:
			"Kairan's own Claude key, used on the published site when a team has saved none. Set in Netlify, never in a file. On a computer it never switches paid checks on: only MEDIATOR=claude does.",
		schema: (value) => value?.trim() || undefined
	},
	JOB_SECRET: {
		description:
			'Any long random text, at least 32 characters. The site shows it to the background function that runs the clash checker, which answers nobody else.',
		schema: (value) => {
			const v = value?.trim();
			if (!v) return undefined;
			// Never repeats the value.
			if (v.length < 32) throw new Error('JOB_SECRET must be at least 32 characters.');
			return v;
		}
	},
	CHECKS_TEAM_CEILING: {
		description:
			"The most any one team's checks may cost a month on Kairan's own key, in whole dollars (ADR-0040). Only whoever runs Kairan sets it. Unset, 20.",
		schema: (value) => (value?.trim() ? dollarsOf('CHECKS_TEAM_CEILING', value, 20) : undefined)
	},
	CHECKS_SITE_CEILING: {
		description:
			"The most all teams' checks together may cost a month on Kairan's own key, in whole dollars (ADR-0040). Only whoever runs Kairan sets it. Unset, 100.",
		schema: (value) => (value?.trim() ? dollarsOf('CHECKS_SITE_CEILING', value, 100) : undefined)
	},
	URL: {
		description:
			"The site's own address, which Netlify sets: where the background function is reached. Never taken from a request.",
		schema: (value) => value || undefined
	},
	// Email and live notices (Phase 3). Each is optional: without them the site sends no email and the live
	// service is not used, and nothing fails. The scheduled functions read process.env themselves.
	EMAIL_API_KEY: {
		description:
			"The email service's key, set in Netlify, never in a file. Unset, the published site sends no email; on a computer the emails are written to the outbox page instead.",
		schema: (value) => value?.trim() || undefined
	},
	EMAIL_FROM: {
		description: 'The address emails come from. Unset, none are sent.',
		schema: (value) => value?.trim() || undefined
	},
	LIVE_SIGNING_KEY: {
		description:
			"Any long random text, at least 32 characters: it names and signs each person's private live channel (ADR-0024). Unset, the live service is not used and open pages catch up on their own.",
		schema: (value) => {
			const v = value?.trim();
			if (!v) return undefined;
			// Never repeats the value.
			if (v.length < 32) throw new Error('LIVE_SIGNING_KEY must be at least 32 characters.');
			return v;
		}
	},
	LIVE_WSS_URL: {
		description:
			"The live service's one secure-websocket address, wss://<project>.supabase.co. Set where the site is built as well: the content policy allows exactly this address. Unset, the live service is not used.",
		schema: (value) => {
			const v = value?.trim();
			if (!v) return undefined;
			// Never repeats the value.
			if (!v.startsWith('wss://')) throw new Error('LIVE_WSS_URL must start with wss://.');
			// The same shape the content policy and the live signal accept, so a slip is caught at start-up.
			if (!liveAddress(v))
				throw new Error(
					'LIVE_WSS_URL must be exactly wss://<project>.supabase.co, with nothing after it.'
				);
			return v;
		}
	},
	// Sign in with Google and GitHub (ADR-0045, TSK-35B451). A provider is on only when both of its values are set.
	GOOGLE_CLIENT_ID: {
		description:
			"The Google OAuth client's id (type web application). With its secret, it turns on 'Continue with Google'. Unset on a computer, a stand-in plays Google.",
		schema: (value) => value?.trim() || undefined
	},
	GOOGLE_CLIENT_SECRET: {
		description:
			"The Google OAuth client's secret, set in Netlify, never in a file. Without it and the id, Google sign-in is off.",
		schema: (value) => value?.trim() || undefined
	},
	GITHUB_CLIENT_ID: {
		description:
			"The GitHub OAuth app's client id. With its secret, it turns on 'Continue with GitHub'. Unset on a computer, a stand-in plays GitHub.",
		schema: (value) => value?.trim() || undefined
	},
	GITHUB_CLIENT_SECRET: {
		description:
			"The GitHub OAuth app's client secret, set in Netlify, never in a file. Without it and the id, GitHub sign-in is off.",
		schema: (value) => value?.trim() || undefined
	},
	// The /management dashboard exists only outside the published site, and these are for tests.
	MANAGEMENT_STATE: {
		description:
			'Development only: the state.json the /management dashboard reads. Unset, it is ../.management/state.json.',
		schema: (value) => value || undefined
	},
	MANAGEMENT_DB: {
		description:
			'Development only: the SQLite file the /management dashboard writes, or :memory:. Unset, it is ../.management/board.db.',
		schema: (value) => value || undefined
	}
});
