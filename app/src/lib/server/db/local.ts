import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from './schema.ts';
import { MIGRATIONS_FOLDER, type Opened } from './types.ts';

/**
 * A Postgres that runs inside this process: development and tests only. The production build does
 * not contain this file (see index.ts).
 *
 * `memory://` lives and dies with the process. Anything else is a directory that keeps the data.
 * Either way the checked-in migrations are applied when it opens.
 */
export async function openLocal(url: string, migrationsFolder = MIGRATIONS_FOLDER) {
	const inMemory = url === 'memory://';
	// PGlite is one process's database: a second process on the same directory would corrupt it.
	const unlock = inMemory ? () => {} : lockDirectory(url);
	try {
		const client = new PGlite(inMemory ? undefined : url);
		await client.waitReady;
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder });
		return {
			db,
			close: async () => {
				await client.close();
				unlock();
			}
		} satisfies Opened;
	} catch (error) {
		unlock();
		throw error;
	}
}

const holder = globalThis as { __kairanLocalSecret?: string };

/**
 * The secret that stands in for TEAM_KEY_SECRET where the data is local (ADR-0021 rule 6): made once and
 * kept next to the data, in `<dir>.secret` (git-ignored), or in this process for `memory://`. Whoever can
 * read it can read the data anyway.
 */
export function localSecret(url: string): string {
	if (url === 'memory://')
		return (holder.__kairanLocalSecret ??= randomBytes(32).toString('base64url'));
	const file = `${url}.secret`;
	try {
		writeFileSync(file, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
	} catch (error) {
		// Already made, by an earlier run or by a request just now: keep it, or every saved key is lost.
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
	}
	return readFileSync(file, 'utf8').trim();
}

/** Takes `<dir>.lock`, or throws if another live process holds it. A dead process's lock is taken. */
function lockDirectory(dir: string): () => void {
	const file = `${dir}.lock`;
	if (existsSync(file)) {
		const pid = Number(readFileSync(file, 'utf8'));
		if (pid !== process.pid && Number.isInteger(pid) && pid > 0 && alive(pid)) {
			throw new Error(
				`The local database "${dir}" is in use by another process (pid ${pid}). Stop it first ` +
					'(for example another `pnpm dev`): a local database belongs to one process at a time.'
			);
		}
	}
	writeFileSync(file, String(process.pid));
	const release = () => rmSync(file, { force: true });
	process.once('exit', release);
	return release;
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
}
