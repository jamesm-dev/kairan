import { defineEnvVars } from '@sveltejs/kit/env';

// The two Netlify functions read DATABASE_URL and JOB_SECRET themselves: SvelteKit does not run them.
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
