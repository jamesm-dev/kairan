import { defineEnvVars } from '@sveltejs/kit/env';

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
	URL: {
		description:
			"The site's own address, which Netlify sets: where the background function is reached. Never taken from a request.",
		schema: (value) => value || undefined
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
