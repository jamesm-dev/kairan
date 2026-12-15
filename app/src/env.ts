import { defineEnvVars } from '@sveltejs/kit/env';

// The two Netlify functions read DATABASE_URL and JOB_SECRET themselves: SvelteKit does not run them.
export const variables = defineEnvVars({
	DATABASE_URL: {
		description:
			'Where the data lives: a postgres:// address (Supabase) in production; memory:// for a database that lives and dies with the process; any other value is a directory for a local database. Unset in development, it is .pglite/.',
		// Optional only so the build, which has no database, can run. getDb() refuses to work without
		// it outside development.
		schema: (value) => value || undefined
	}
});
