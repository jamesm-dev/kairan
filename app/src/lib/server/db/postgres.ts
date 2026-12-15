import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as schema from './schema.ts';
import { isSupabaseHost, SUPABASE_ROOT_2021_CA } from './supabaseRootCa.ts';
import { MIGRATIONS_FOLDER, type Opened } from './types.ts';

/**
 * A real Postgres server: Supabase in production. Nothing here knows the in-process database, so
 * the Netlify functions and the deploy scripts can import this file without bundling PGlite.
 */

/** `postgres://` and `postgresql://` name a real server. */
export const isPostgresUrl = (url: string) => /^postgres(ql)?:\/\//i.test(url.trim());

type Ssl = false | 'require' | { rejectUnauthorized: true; ca: string };

/**
 * What postgres-js needs for an address. Pure, so the mapping is testable.
 *
 * - TLS: Supabase's certificate is checked against Supabase's own root, so nobody in between can
 *   pose as the database. Any other host must at least encrypt. Only this computer may go without.
 * - Pooling: each function instance holds one connection, lets it go after 20 idle seconds and
 *   gives up connecting after 10, so many short-lived instances do not use up the database's
 *   connections. `prepare: false` because Supabase's transaction pooler has no prepared statements.
 */
export function postgresConnection(rawUrl: string) {
	let url: URL;
	try {
		url = new URL(rawUrl.trim());
	} catch {
		// The parser's own message would repeat the address, and it holds the password.
		throw new Error('DATABASE_URL is not a valid address.');
	}
	// Decided here, so an sslmode in the address cannot quietly turn encryption off.
	url.searchParams.delete('sslmode');
	const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	const ssl: Ssl = isSupabaseHost(url.hostname)
		? { rejectUnauthorized: true, ca: SUPABASE_ROOT_2021_CA }
		: local
			? false
			: 'require';
	return {
		url: url.toString(),
		options: { ssl, prepare: false, max: 1, idle_timeout: 20, connect_timeout: 10 }
	};
}

const connect = (rawUrl: string) => {
	const { url, options } = postgresConnection(rawUrl);
	return postgres(url, { ...options, onnotice: () => {} });
};

/** Opens a server database. It is never migrated here: the deploy does that, and a request never. */
export function openPostgres(url: string): Opened {
	const client = connect(url);
	return { db: drizzle(client, { schema }), close: () => client.end() };
}

/** Applies the checked-in migrations. Called by `pnpm db:migrate`, which the deploy runs. */
export async function migratePostgres(url: string, migrationsFolder = MIGRATIONS_FOLDER) {
	const client = connect(url);
	try {
		await migrate(drizzle(client, { schema }), { migrationsFolder });
	} finally {
		await client.end();
	}
}
