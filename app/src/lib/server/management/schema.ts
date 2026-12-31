import type { DatabaseSync } from 'node:sqlite';

/**
 * The thirteen tables of design/Database Schema.md. Applied with IF NOT EXISTS on every open, plus
 * `ensureColumn` for any column added after the first release. Nothing here is a product table: it
 * must never appear in the app's own migrations (the database is a separate file).
 */
const TABLES = [
	`CREATE TABLE IF NOT EXISTS task_meta (
		task_id TEXT PRIMARY KEY, origin TEXT NOT NULL, points INTEGER, estimate_min INTEGER,
		sprint_id INTEGER, notes TEXT, orphaned_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS task_authored (
		task_id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, epic TEXT NOT NULL,
		status TEXT NOT NULL, promote_requested INTEGER NOT NULL DEFAULT 0, promoted_to TEXT,
		created_by INTEGER, created_at TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS sprint (
		id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, starts_on TEXT NOT NULL,
		ends_on TEXT NOT NULL, goal TEXT, created_at TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS epic_sprint (
		epic TEXT PRIMARY KEY, sprint_id INTEGER NOT NULL, notes TEXT, assigned_at TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS assignee (
		id INTEGER PRIMARY KEY, name TEXT NOT NULL, handle TEXT, avatar_url TEXT,
		active INTEGER NOT NULL DEFAULT 1)`,
	`CREATE TABLE IF NOT EXISTS task_assignee (
		task_id TEXT NOT NULL, assignee_id INTEGER NOT NULL, assigned_at TEXT NOT NULL,
		PRIMARY KEY (task_id, assignee_id))`,
	`CREATE TABLE IF NOT EXISTS time_entry (
		id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, minutes INTEGER NOT NULL, note TEXT,
		assignee_id INTEGER, logged_at TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS task_pr (
		id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, url TEXT NOT NULL, number INTEGER, title TEXT,
		author TEXT, state TEXT, checks TEXT, synced_at TEXT, added_at TEXT NOT NULL,
		UNIQUE (task_id, url))`,
	`CREATE TABLE IF NOT EXISTS test_run (
		id INTEGER PRIMARY KEY, task_id TEXT, epic TEXT, name TEXT NOT NULL, status TEXT NOT NULL,
		duration_ms INTEGER, url TEXT, detail TEXT, ran_at TEXT NOT NULL, synced_at TEXT NOT NULL,
		source TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS task_status (
		task_id TEXT PRIMARY KEY, status TEXT NOT NULL, source TEXT NOT NULL, note TEXT,
		evidence_shas TEXT, pr_url TEXT, confirmed_by INTEGER, confirmed_at TEXT, rejected_at TEXT,
		set_at TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS task_priority (
		task_id TEXT PRIMARY KEY, priority TEXT NOT NULL, set_at TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS criterion_park (
		phase INTEGER NOT NULL, text TEXT NOT NULL, parked_at TEXT NOT NULL, PRIMARY KEY (phase, text))`,
	`CREATE TABLE IF NOT EXISTS phase_advance (
		phase INTEGER PRIMARY KEY, requested_at TEXT NOT NULL, consumed_at TEXT,
		forced INTEGER NOT NULL DEFAULT 0, left_unfinished TEXT)`
];

/** Adds a column to a database made before it existed. Idempotent; a missing table is skipped. */
export function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string) {
	const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
	if (columns.length === 0 || columns.some((c) => c.name === column)) return;
	db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export function applySchema(db: DatabaseSync) {
	db.exec('PRAGMA foreign_keys = ON');
	for (const statement of TABLES) db.exec(statement);
	// Add a line here for every column added after the first release, or an older board.db fails at
	// the first write that touches it. Example:
	//   ensureColumn(db, 'task_meta', 'orphaned_at', 'TEXT');
	ensureColumn(db, 'task_meta', 'orphaned_at', 'TEXT');
}
