import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
	effectivePhase,
	lastPhase,
	PRIORITIES,
	STATUSES,
	type Board,
	type Plan,
	type Priority
} from '../../../routes/management/api.ts';

/**
 * The dashboard's whole server surface: two reads and seventeen writes (design/API Surface.md).
 * Every write goes to board.db only and none touches .idea/. Validation lives here, not only in the
 * form, and every refusal is a sentence a person can read, because the page renders it verbatim.
 */

/** A refusal with words meant for people. `status` is the HTTP code the endpoint answers with. */
export class ManagementError extends Error {
	status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.status = status;
	}
}

export interface Context {
	db: DatabaseSync;
	plan: Plan;
	/** Passed in, never read here: tests choose the time. */
	now: Date;
}
type Body = Record<string, unknown>;

type Row = Record<string, unknown>;
const all = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) =>
	db.prepare(sql).all(...params) as Row[];
const one = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) =>
	db.prepare(sql).get(...params) as Row | undefined;
const run = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) =>
	db.prepare(sql).run(...params);

// --- the read ---------------------------------------------------------------------------------

/** Everything authored or synced. `pullRequests: null` means no GitHub MCP, never "no PRs". */
export function readBoard(db: DatabaseSync): Board {
	const rows = <T>(sql: string) => all(db, sql) as T[];
	return {
		meta: rows('SELECT task_id, points, estimate_min, sprint_id, notes FROM task_meta'),
		authored: rows(
			'SELECT task_id, title, description, epic, status FROM task_authored ORDER BY created_at, task_id'
		),
		assignees: rows('SELECT id, name, handle FROM assignee WHERE active = 1 ORDER BY id'),
		taskAssignees: rows('SELECT task_id, assignee_id FROM task_assignee'),
		sprints: rows('SELECT id, name, starts_on, ends_on, goal FROM sprint ORDER BY starts_on, id'),
		epicSprints: rows('SELECT epic, sprint_id FROM epic_sprint'),
		timeEntries: rows(
			'SELECT id, task_id, minutes, note, logged_at FROM time_entry ORDER BY logged_at, id'
		),
		prs: rows(
			'SELECT id, task_id, url, number, title, author, state, checks, synced_at, added_at FROM task_pr ORDER BY id'
		),
		testRuns: rows(
			'SELECT id, task_id, epic, name, status, duration_ms, url, detail, ran_at, synced_at, source FROM test_run ORDER BY ran_at DESC, id'
		),
		advances: rows(
			'SELECT phase, requested_at, consumed_at, forced, left_unfinished FROM phase_advance ORDER BY phase'
		),
		parkedCriteria: rows(
			'SELECT phase, text, parked_at FROM criterion_park ORDER BY phase, parked_at'
		),
		priorities: rows('SELECT task_id, priority, set_at FROM task_priority'),
		statuses: rows(
			'SELECT task_id, status, source, note, evidence_shas, confirmed_by, rejected_at, set_at FROM task_status'
		),
		// Claude syncs pull request data into task_pr. This page cannot call the GitHub MCP, so with
		// no integration the honest value is "not configured".
		pullRequests: null
	};
}

// --- validation helpers -------------------------------------------------------------------------

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

function required(value: unknown, message: string): string {
	const s = text(value);
	if (!s) throw new ManagementError(message);
	return s;
}

/** A whole number, 0 or more; `null` clears. */
function whole(value: unknown, what: string): number | null {
	if (value === null) return null;
	if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
		throw new ManagementError(`${what} must be a whole number, 0 or more`);
	}
	return value;
}

function oneOf<T extends string>(value: unknown, allowed: T[], what: string): T {
	if (typeof value === 'string' && (allowed as string[]).includes(value)) return value as T;
	throw new ManagementError(`${what} must be one of ${allowed.join(', ')}`);
}

function plural(n: number, one: string, many: string) {
	return `${n} ${n === 1 ? one : many}`;
}

/** The id as it is spelled in the plan or the authored table; ids compare case-insensitively. */
function taskKey(ctx: Context, value: unknown): { id: string; authored: boolean } {
	const given = required(value, 'taskId required');
	const wanted = given.toLowerCase();
	for (const epic of ctx.plan.epics) {
		const found = epic.tasks.find((t) => t.id?.toLowerCase() === wanted);
		if (found?.id) return { id: found.id, authored: false };
	}
	const authored = one(
		ctx.db,
		'SELECT task_id FROM task_authored WHERE lower(task_id) = ?',
		wanted
	);
	if (authored) return { id: authored.task_id as string, authored: true };
	throw new ManagementError(`there is no task ${given}`, 404);
}

const stamp = (ctx: Context) => ctx.now.toISOString();
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

function setMeta(
	ctx: Context,
	id: string,
	authored: boolean,
	column: string,
	value: SQLInputValue
) {
	const at = stamp(ctx);
	run(
		ctx.db,
		`INSERT OR IGNORE INTO task_meta (task_id, origin, created_at, updated_at) VALUES (?, ?, ?, ?)`,
		id,
		authored ? 'authored' : 'derived',
		at,
		at
	);
	// `column` is only ever one of our own literal names, never input.
	run(
		ctx.db,
		`UPDATE task_meta SET ${column} = ?, updated_at = ? WHERE task_id = ?`,
		value,
		at,
		id
	);
}

// --- the writes ---------------------------------------------------------------------------------

export const writes: Record<string, (ctx: Context, body: Body) => unknown> = {
	/** Points and free notes on any task. */
	task(ctx, body) {
		const { id, authored } = taskKey(ctx, body.taskId);
		if ('points' in body) setMeta(ctx, id, authored, 'points', whole(body.points, 'points'));
		if ('notes' in body)
			setMeta(ctx, id, authored, 'notes', body.notes === null ? null : text(body.notes));
		return {};
	},

	/** Estimate only: actual is summed from the time entries. */
	estimate(ctx, body) {
		const { id, authored } = taskKey(ctx, body.taskId);
		setMeta(ctx, id, authored, 'estimate_min', whole(body.minutes, 'the estimate'));
		return {};
	},

	/** Appends an entry. Never overwrites a total. */
	time(ctx, body) {
		const { id } = taskKey(ctx, body.taskId);
		const minutes = whole(body.minutes, 'the time');
		if (!minutes) throw new ManagementError('log at least one minute');
		const note = text(body.note) || null;
		run(
			ctx.db,
			'INSERT INTO time_entry (task_id, minutes, note, logged_at) VALUES (?, ?, ?, ?)',
			id,
			minutes,
			note,
			stamp(ctx)
		);
		return {};
	},

	/** Adds a person. Deactivated, never deleted, once they hold tasks. */
	assignee(ctx, body) {
		const name = required(body.name, 'name required');
		const handle = text(body.handle).replace(/^@/, '') || null;
		run(ctx.db, 'INSERT INTO assignee (name, handle) VALUES (?, ?)', name, handle);
		return {};
	},

	/** `null` unassigns. A task has one assignee set from the drawer; the schema allows several. */
	assign(ctx, body) {
		const { id } = taskKey(ctx, body.taskId);
		if (body.assigneeId !== null) {
			const person = one(
				ctx.db,
				'SELECT id FROM assignee WHERE id = ? AND active = 1',
				Number(body.assigneeId)
			);
			if (!person) throw new ManagementError('there is no such person on the team');
		}
		run(ctx.db, 'DELETE FROM task_assignee WHERE task_id = ?', id);
		if (body.assigneeId !== null) {
			run(
				ctx.db,
				'INSERT INTO task_assignee (task_id, assignee_id, assigned_at) VALUES (?, ?, ?)',
				id,
				Number(body.assigneeId),
				stamp(ctx)
			);
		}
		return {};
	},

	/** Creates an ad-hoc task and returns its ADH- id. It is invisible to /shape and /setup. */
	authored(ctx, body) {
		const title = required(body.title, 'a task needs a title');
		const epic = required(body.epic, 'pick the epic this belongs to');
		if (!ctx.plan.epics.some((e) => e.title === epic)) {
			throw new ManagementError(`there is no epic called ${epic}`);
		}
		const description = text(body.description) || null;
		const priority = body.priority == null ? null : oneOf(body.priority, PRIORITIES, 'priority');
		const fresh = () => `ADH-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
		let taskId = fresh();
		while (one(ctx.db, 'SELECT 1 AS found FROM task_authored WHERE task_id = ?', taskId))
			taskId = fresh();
		const at = stamp(ctx);
		run(
			ctx.db,
			`INSERT INTO task_authored (task_id, title, description, epic, status, created_at) VALUES (?, ?, ?, ?, 'next-up', ?)`,
			taskId,
			title,
			description,
			epic,
			at
		);
		run(
			ctx.db,
			`INSERT INTO task_meta (task_id, origin, created_at, updated_at) VALUES (?, 'authored', ?, ?)`,
			taskId,
			at,
			at
		);
		if (priority) {
			run(
				ctx.db,
				'INSERT INTO task_priority (task_id, priority, set_at) VALUES (?, ?, ?)',
				taskId,
				priority,
				at
			);
		}
		return { taskId };
	},

	/** Only ad-hoc tasks can be deleted: a derived one comes from the plan. */
	'authored/delete'(ctx, body) {
		const { id, authored } = taskKey(ctx, body.taskId);
		if (!authored)
			throw new ManagementError('only an ad-hoc task can be deleted: this one comes from the plan');
		for (const table of [
			'task_authored',
			'task_meta',
			'task_assignee',
			'time_entry',
			'task_pr',
			'task_status',
			'task_priority'
		]) {
			run(ctx.db, `DELETE FROM ${table} WHERE task_id = ?`, id);
		}
		return {};
	},

	'authored/status'(ctx, body) {
		const { id, authored } = taskKey(ctx, body.taskId);
		if (!authored)
			throw new ManagementError('that task comes from the plan: move it with the status control');
		run(
			ctx.db,
			'UPDATE task_authored SET status = ? WHERE task_id = ?',
			oneOf(body.status, STATUSES, 'status'),
			id
		);
		return {};
	},

	/**
	 * A drop, or the drawer's Move control. `null` CLEARS the override so the card follows the plan
	 * again; it never writes the opposite status. A row an agent wrote and a person rejected keeps
	 * its rejection either way.
	 */
	status(ctx, body) {
		const { id, authored } = taskKey(ctx, body.taskId);
		if (authored) {
			if (body.status === null)
				throw new ManagementError('an ad-hoc task has no plan to return to');
			return writes['authored/status']!(ctx, body);
		}
		const existing = one(ctx.db, 'SELECT rejected_at FROM task_status WHERE task_id = ?', id);
		if (body.status === null) {
			if (existing?.rejected_at) {
				// Ignored again, and the agent still knows it was rejected.
				run(ctx.db, `UPDATE task_status SET source = 'agent' WHERE task_id = ?`, id);
			} else {
				run(ctx.db, 'DELETE FROM task_status WHERE task_id = ?', id);
			}
			return {};
		}
		const status = oneOf(body.status, STATUSES, 'status');
		run(
			ctx.db,
			`INSERT INTO task_status (task_id, status, source, set_at) VALUES (?, ?, 'human', ?)
			 ON CONFLICT(task_id) DO UPDATE SET status = excluded.status, source = 'human', set_at = excluded.set_at`,
			id,
			status,
			stamp(ctx)
		);
		return {};
	},

	/** `null` reverts to the priority the phase implies. */
	priority(ctx, body) {
		const { id } = taskKey(ctx, body.taskId);
		if (body.priority === null) {
			run(ctx.db, 'DELETE FROM task_priority WHERE task_id = ?', id);
			return {};
		}
		const priority: Priority = oneOf(body.priority, PRIORITIES, 'priority');
		run(
			ctx.db,
			`INSERT INTO task_priority (task_id, priority, set_at) VALUES (?, ?, ?)
			 ON CONFLICT(task_id) DO UPDATE SET priority = excluded.priority, set_at = excluded.set_at`,
			id,
			priority,
			stamp(ctx)
		);
		return {};
	},

	/** A bare link. Its state stays unknown until Claude syncs it; the page never calls the MCP. */
	pr(ctx, body) {
		const { id } = taskKey(ctx, body.taskId);
		const url = required(body.url, 'a pull request needs a link');
		if (!/^https?:\/\/\S+$/.test(url))
			throw new ManagementError('a pull request link starts with https://');
		if (one(ctx.db, 'SELECT 1 AS found FROM task_pr WHERE task_id = ? AND url = ?', id, url)) {
			throw new ManagementError('that pull request is already attached');
		}
		run(
			ctx.db,
			'INSERT INTO task_pr (task_id, url, added_at) VALUES (?, ?, ?)',
			id,
			url,
			stamp(ctx)
		);
		return {};
	},

	/** End after start, no overlap, a unique name. Status is derived from the dates, never typed. */
	sprint(ctx, body) {
		const name = text(body.name);
		if (!name) throw new ManagementError('a sprint needs a name');
		const startsOn = text(body.startsOn);
		const endsOn = text(body.endsOn);
		if (!isDate(startsOn) || !isDate(endsOn))
			throw new ManagementError('dates look like 2026-08-31');
		if (endsOn <= startsOn) throw new ManagementError('the end date must follow the start date');
		if (one(ctx.db, 'SELECT 1 AS found FROM sprint WHERE lower(name) = lower(?)', name)) {
			throw new ManagementError('there is already a sprint with that name');
		}
		const clash = one(
			ctx.db,
			'SELECT name FROM sprint WHERE starts_on <= ? AND ends_on >= ?',
			endsOn,
			startsOn
		);
		if (clash) throw new ManagementError(`those dates overlap ${clash.name as string}`);
		run(
			ctx.db,
			'INSERT INTO sprint (name, starts_on, ends_on, goal, created_at) VALUES (?, ?, ?, ?, ?)',
			name,
			startsOn,
			endsOn,
			text(body.goal) || null,
			stamp(ctx)
		);
		return {};
	},

	/** Refused while it holds tasks: once it has held work it is part of the record. */
	'sprint/delete'(ctx, body) {
		if (body.sprintId === undefined || body.sprintId === null)
			throw new ManagementError('sprintId required');
		const sprintId = Number(body.sprintId);
		const held =
			(one(ctx.db, 'SELECT count(*) AS n FROM task_meta WHERE sprint_id = ?', sprintId)
				?.n as number) ?? 0;
		if (held > 0) {
			throw new ManagementError(
				`that sprint holds ${plural(held, 'task', 'tasks')} — move them off it first`
			);
		}
		run(ctx.db, 'DELETE FROM sprint WHERE id = ?', sprintId);
		return {};
	},

	/** `null` removes a task from its sprint. */
	'task/sprint'(ctx, body) {
		const { id, authored } = taskKey(ctx, body.taskId);
		if (body.sprintId !== null) {
			if (!one(ctx.db, 'SELECT 1 AS found FROM sprint WHERE id = ?', Number(body.sprintId))) {
				throw new ManagementError('there is no such sprint');
			}
		}
		setMeta(ctx, id, authored, 'sprint_id', body.sprintId === null ? null : Number(body.sprintId));
		return {};
	},

	/** Keyed by the criterion's own text, never an index: editing the roadmap shifts indexes. */
	'criterion/park'(ctx, body) {
		const phase = Number(body.phase);
		const criterion = required(body.text, 'the criterion text is required');
		const found = ctx.plan.phases.find((p) => p.n === phase);
		if (!found?.exitCriteria.some((c) => c.text === criterion)) {
			throw new ManagementError(`Phase ${phase} has no such exit criterion`);
		}
		if (body.parked) {
			run(
				ctx.db,
				'INSERT OR IGNORE INTO criterion_park (phase, text, parked_at) VALUES (?, ?, ?)',
				phase,
				criterion,
				stamp(ctx)
			);
		} else {
			run(ctx.db, 'DELETE FROM criterion_park WHERE phase = ? AND text = ?', phase, criterion);
		}
		return {};
	},

	/**
	 * Recorded here and applied to .idea/ROADMAP.md by /setup: one writer for the plan. Upserts on
	 * `phase`, so a phase /epic reopened can be advanced again and the new row replaces the old.
	 */
	'phase/advance'(ctx, body) {
		const phase = Number(body.phase);
		const board = readBoard(ctx.db);
		if (phase !== effectivePhase(ctx.plan, board)) {
			throw new ManagementError(`the project is no longer on Phase ${phase}`);
		}
		if (phase >= lastPhase(ctx.plan))
			throw new ManagementError('this is the last phase in the roadmap');
		const eligible = body.eligible === true;
		if (!eligible && body.force !== true) {
			throw new ManagementError(
				`Phase ${phase} is not finished: advance anyway to record it with work outstanding`
			);
		}
		const forced = eligible ? 0 : 1;
		run(
			ctx.db,
			`INSERT OR REPLACE INTO phase_advance (phase, requested_at, consumed_at, forced, left_unfinished) VALUES (?, ?, NULL, ?, ?)`,
			phase,
			stamp(ctx),
			forced,
			forced ? text(body.leftUnfinished) || null : null
		);
		return { forced: forced === 1 };
	},

	/** Steps back a pending advance, until /setup consumes it. */
	'phase/advance/withdraw'(ctx, body) {
		const phase = Number(body.phase);
		const result = run(
			ctx.db,
			'DELETE FROM phase_advance WHERE phase = ? AND consumed_at IS NULL',
			phase
		);
		if (Number(result.changes) === 0)
			throw new ManagementError(`there is no pending advance from Phase ${phase}`);
		return {};
	}
};
