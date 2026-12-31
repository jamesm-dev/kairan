import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Plan } from '../../../routes/management/api.ts';
import { ManagementError, readBoard, writes } from './ops.ts';
import { applySchema } from './schema.ts';

/**
 * The two stores behind the dashboard, read from disk at request time. The app runs with app/ as
 * its working directory, so the defaults are the sibling .management/ folder.
 */
export interface Paths {
	/** `state.json`, regenerated wholesale by /setup. */
	state: string;
	/** `board.db`, the authored data. `:memory:` is a database that lives and dies with the process. */
	db: string;
}

export const DEFAULT_PATHS: Paths = {
	state: '../.management/state.json',
	db: '../.management/board.db'
};

/** Reads the plan. A missing snapshot is a sentence, never a stack trace. */
export function readPlan(file: string): Plan {
	if (!existsSync(file)) throw new ManagementError('no state.json — run /setup', 404);
	try {
		return JSON.parse(readFileSync(file, 'utf8')) as Plan;
	} catch {
		throw new ManagementError('state.json cannot be read — run /setup', 500);
	}
}

/** Created empty on first request: a missing board.db is not an error. */
export function openBoard(file: string): DatabaseSync {
	if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
	const db = new DatabaseSync(file);
	applySchema(db);
	return db;
}

// On globalThis so the dev server's module reloads reuse one open file instead of locking it twice.
const holder = globalThis as { __kairanBoards?: Map<string, DatabaseSync> };

export function board(file: string): DatabaseSync {
	holder.__kairanBoards ??= new Map();
	let db = holder.__kairanBoards.get(file);
	if (!db) {
		db = openBoard(file);
		holder.__kairanBoards.set(file, db);
	}
	return db;
}

/** The two reads. Both are re-read after every successful write. */
export function readAll(paths: Paths, now: Date) {
	const plan = readPlan(paths.state);
	return { plan, board: readBoard(board(paths.db)), today: now.toISOString().slice(0, 10) };
}

/** One write. Throws a ManagementError carrying the sentence the page shows. */
export function write(paths: Paths, op: string, body: Record<string, unknown>, now: Date): unknown {
	// Own keys only: `op` comes from the URL, and a plain lookup would find what every object
	// inherits (`constructor`, `toString`) and run it as if it were a write.
	const handler = Object.hasOwn(writes, op) ? writes[op] : undefined;
	if (!handler) throw new ManagementError(`there is no such operation: ${op}`, 404);
	const plan = readPlan(paths.state);
	return handler({ db: board(paths.db), plan, now }, body);
}
