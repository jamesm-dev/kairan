import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './schema.ts';

/**
 * The one database type the app sees. Both drivers (postgres-js in production, PGlite in
 * development and tests) and a transaction handle are a `PgDatabase`, so a function that takes a
 * `Db` runs the same on all of them.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/** An open database and the way to let go of it. */
export type Opened = { db: Db; close: () => Promise<void> };

export const MIGRATIONS_FOLDER = 'drizzle';
