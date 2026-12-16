import { dev } from '$app/env';
import { DATABASE_URL } from '$app/env/private';
import { seedDemo } from '#lib/server/documents/demo.ts';
import { isPostgresUrl, openPostgres } from './postgres.ts';
import type { Db, Opened } from './types.ts';

/** Where a fresh copy's data lives when `pnpm dev` runs with no DATABASE_URL (git-ignored). */
const DEV_DATABASE = '.pglite';

// On globalThis so the dev server's module reloads reuse the one open database: a second PGlite on
// the same directory would corrupt it.
const holder = globalThis as { __kairanDb?: Promise<Opened> };

async function open(url: string): Promise<Opened> {
	if (isPostgresUrl(url)) return openPostgres(url);
	// `__KAIRAN_HOSTED__` is true only in the production build (vite.config.ts), which then contains
	// no local database at all: a mistyped address must stop the app, not start an empty database.
	if (!__KAIRAN_HOSTED__) {
		const { openLocal } = await import('./local.ts');
		const opened = await openLocal(url);
		await seedDemo(opened.db, new Date());
		const { seedDemoAccount } = await import('#lib/server/accounts/demo.ts');
		await seedDemoAccount(opened.db, new Date());
		return opened;
	}
	// Never repeat the value: it may hold a password.
	throw new Error('DATABASE_URL must be a postgres:// address.');
}

/** Where the data lives, as `getDb()` reads it: undefined when unset outside development. */
export function databaseUrl(): string | undefined {
	return DATABASE_URL?.trim() || (dev ? DEV_DATABASE : undefined);
}

/** The one connection for this process, opened on first use. */
export async function getDb(): Promise<Db> {
	const url = databaseUrl();
	if (!url) throw new Error('DATABASE_URL is not set: refusing to guess where the data lives.');
	holder.__kairanDb ??= open(url).catch((error: unknown) => {
		// Let the next call try again rather than keeping a failure for the life of the process.
		holder.__kairanDb = undefined;
		throw error;
	});
	return (await holder.__kairanDb).db;
}
