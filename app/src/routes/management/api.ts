/**
 * The dashboard's types, its writes and EVERY derivation (design/Derivations.md). Nothing here
 * reads the DOM, the clock or the database, so each function is a plain call the golden tests make
 * with the contract's fixtures, and the views and the server share the one answer.
 */

// ---------------------------------------------------------------------------------------------
// Types: what `state.json` (the plan) and the board (everything authored or synced) carry.
// ---------------------------------------------------------------------------------------------

export type Status = 'parked' | 'blocked' | 'in-progress' | 'next-up' | 'done';
export type Priority = 'high' | 'normal' | 'low';

/** In column order: the drawer's Move select and the board both read this list. */
export const STATUSES: Status[] = ['parked', 'blocked', 'in-progress', 'next-up', 'done'];
export const STATUS_LABEL: Record<Status, string> = {
	parked: 'Parked',
	blocked: 'Blocked',
	'in-progress': 'In progress',
	'next-up': 'Next up',
	done: 'Done'
};
export const PRIORITIES: Priority[] = ['high', 'normal', 'low'];
const PRIORITY_RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };

export interface Criterion {
	text: string;
	done: boolean;
}
export interface PlanTask {
	id: string | null;
	text: string;
	description?: string;
	done: boolean;
	priority?: Priority | null;
	points?: number | null;
}
export interface Epic {
	title: string;
	phase: number;
	status: string;
	theme: string;
	sources: string[];
	tasks: PlanTask[];
}
export interface Phase {
	n: number;
	name: string;
	status: string;
	goal: string;
	demo: string;
	exitCriteria: Criterion[];
	nonGoals: string[];
}
export interface Blocker {
	title: string;
	since: string;
	epic: string;
	severity: 'critical' | 'warning';
	nextAction: string;
	ref?: string;
}
export interface ReadinessGate {
	name: string;
	met: boolean;
	why: string;
}
export interface Plan {
	generatedAt: string;
	project: { name: string; description: string; currentPhase: number };
	phases: Phase[];
	epics: Epic[];
	blockers: Blocker[];
	metrics?: Record<string, number>;
	readiness: ReadinessGate[];
}

export interface MetaRow {
	task_id: string;
	points: number | null;
	estimate_min: number | null;
	sprint_id: number | null;
	notes: string | null;
}
export interface AuthoredRow {
	task_id: string;
	title: string;
	description: string | null;
	epic: string;
	status: Status;
}
export interface Assignee {
	id: number;
	name: string;
	handle: string | null;
}
export interface SprintRow {
	id: number;
	name: string;
	starts_on: string;
	ends_on: string;
	goal: string | null;
}
export interface TimeEntry {
	id: number;
	task_id: string;
	minutes: number;
	note: string | null;
	logged_at: string;
}
export interface PrRow {
	id?: number;
	task_id: string;
	url: string;
	number?: number | null;
	title?: string | null;
	author?: string | null;
	state?: string | null;
	checks?: string | null;
	synced_at?: string | null;
	added_at?: string;
}
export interface TestRun {
	id?: number;
	task_id: string | null;
	epic?: string | null;
	name: string;
	status: string;
	duration_ms?: number | null;
	url?: string | null;
	detail?: string | null;
	ran_at: string;
	synced_at?: string;
	source?: string;
}
export interface AdvanceRow {
	phase: number;
	requested_at: string;
	consumed_at: string | null;
	forced: number;
	left_unfinished: string | null;
}
export interface ParkedCriterion {
	phase: number;
	text: string;
	parked_at: string;
}
export interface PriorityRow {
	task_id: string;
	priority: Priority;
	set_at: string;
}
export interface StatusRow {
	task_id: string;
	status: Status;
	source: 'human' | 'agent';
	note?: string | null;
	evidence_shas?: string | null;
	confirmed_by?: number | null;
	rejected_at?: string | null;
	set_at: string;
}

/** Everything `GET /board` returns. `pullRequests: null` means no GitHub MCP, never "no PRs". */
export interface Board {
	meta: MetaRow[];
	authored: AuthoredRow[];
	assignees: Assignee[];
	taskAssignees: { task_id: string; assignee_id: number }[];
	sprints: SprintRow[];
	epicSprints: { epic: string; sprint_id: number }[];
	timeEntries: TimeEntry[];
	prs: PrRow[];
	testRuns: TestRun[];
	advances: AdvanceRow[];
	parkedCriteria: ParkedCriterion[];
	priorities: PriorityRow[];
	statuses: StatusRow[];
	pullRequests: unknown[] | null;
}

// ---------------------------------------------------------------------------------------------
// Phases
// ---------------------------------------------------------------------------------------------

/** The number of the last phase in the roadmap, else 0. */
export function lastPhase(plan: Plan): number {
	return plan.phases.reduce((most, p) => Math.max(most, p.n), 0);
}

/**
 * The phase the project is ACTUALLY on: the roadmap's, plus any advance made here that /setup has
 * not yet written down. A consumed advance is already in `currentPhase`.
 */
export function effectivePhase(plan: Plan, board: Board): number {
	const advanced = board.advances.filter((a) => a.consumed_at === null).map((a) => a.phase + 1);
	return Math.min(lastPhase(plan), Math.max(plan.project.currentPhase, ...advanced, 0));
}

/** The phase "can we ship yet" is about: the lowest one /setup verified, else the effective one. */
export function readinessPhase(plan: Plan, board: Board): number {
	const waiting = plan.phases.filter((p) => p.status === 'verified').map((p) => p.n);
	return waiting.length > 0 ? Math.min(...waiting) : effectivePhase(plan, board);
}

export function advancePending(plan: Plan, board: Board): boolean {
	return effectivePhase(plan, board) > plan.project.currentPhase;
}

// ---------------------------------------------------------------------------------------------
// The task index: the plan with whatever a person authored on top, built ONCE per load.
// ---------------------------------------------------------------------------------------------

export interface TaskState {
	id: string;
	text: string;
	description: string;
	epic: string;
	phase: number;
	status: Status;
	planStatus: Status;
	done: boolean;
	parked: boolean;
	overridden: boolean;
	unconfirmed: boolean;
	unverified: boolean;
	points: number | null;
	priority: Priority;
	priorityOverridden: boolean;
	authored: boolean;
	noId: boolean;
	setAt: string | null;
	sprintId: number | null;
	estimateMin: number | null;
	actualMin: number | null;
	assigneeIds: number[];
}

export type TaskIndex = Map<string, TaskState>;

const lower = (id: string) => id.toLowerCase();

/** Actual time is the SUM of the entries, never a typed total. */
export function actualMinutes(board: Board): Record<string, number> {
	const sums: Record<string, number> = {};
	for (const e of board.timeEntries) sums[e.task_id] = (sums[e.task_id] ?? 0) + e.minutes;
	return sums;
}

export function buildTaskIndex(plan: Plan, board: Board): TaskIndex {
	const statusById = new Map(board.statuses.map((s) => [lower(s.task_id), s]));
	const priorityById = new Map(board.priorities.map((p) => [lower(p.task_id), p]));
	const metaById = new Map(board.meta.map((m) => [lower(m.task_id), m]));
	const actual = new Map(Object.entries(actualMinutes(board)).map(([k, v]) => [lower(k), v]));
	const current = effectivePhase(plan, board);

	// Priority follows the phase the project is on, so an advance re-prioritises the whole board.
	const derivedPriority = (phase: number): Priority =>
		phase === current ? 'high' : phase === current + 1 ? 'normal' : 'low';

	const index: TaskIndex = new Map();

	function put(
		id: string,
		noId: boolean,
		text: string,
		description: string,
		epic: string,
		phase: number,
		planStatus: Status,
		planPoints: number | null,
		planPriority: Priority | null,
		authored: boolean
	) {
		const row = statusById.get(lower(id));
		// A rejected agent completion is kept in the database but never applied. A person's later drop
		// on that task (source 'human') applies as usual.
		const explicit = row && !(row.source === 'agent' && row.rejected_at) ? row : undefined;
		const status = explicit?.status ?? planStatus;
		const unconfirmed = explicit?.source === 'agent' && !explicit.confirmed_by && status === 'done';
		const unverified =
			!authored &&
			status === 'done' &&
			planStatus !== 'done' &&
			!!explicit &&
			(explicit.source === 'human' || !!explicit.confirmed_by);
		const meta = metaById.get(lower(id));
		const priorityRow = priorityById.get(lower(id));
		const sums = actual.get(lower(id));
		index.set(id, {
			id,
			text,
			description,
			epic,
			phase,
			status,
			planStatus,
			done: status === 'done' && !unconfirmed && !unverified,
			parked: status === 'parked',
			overridden: explicit !== undefined,
			unconfirmed,
			unverified,
			points: meta?.points ?? planPoints,
			priority: priorityRow?.priority ?? planPriority ?? derivedPriority(phase),
			priorityOverridden: priorityRow !== undefined,
			authored,
			noId,
			setAt: explicit?.set_at ?? null,
			sprintId: meta?.sprint_id ?? null,
			estimateMin: meta?.estimate_min ?? null,
			actualMin: sums ?? null,
			assigneeIds: board.taskAssignees
				.filter((a) => lower(a.task_id) === lower(id))
				.map((a) => a.assignee_id)
		});
	}

	for (const epic of plan.epics) {
		epic.tasks.forEach((task, i) => {
			const noId = !task.id;
			put(
				task.id ?? `no-id:${epic.title}:${i}`,
				noId,
				task.text,
				task.description ?? '',
				epic.title,
				epic.phase,
				task.done ? 'done' : 'next-up',
				task.points ?? null,
				task.priority ?? null,
				false
			);
		});
	}
	for (const a of board.authored) {
		const phase = plan.epics.find((e) => e.title === a.epic)?.phase ?? 0;
		put(a.task_id, false, a.title, a.description ?? '', a.epic, phase, a.status, null, null, true);
	}
	return index;
}

/** The plan's own status, ignoring any override: where a dragged-back task returns to. */
export function planStatusOf(index: TaskIndex, id: string): Status | undefined {
	return index.get(id)?.planStatus;
}

export const taskList = (index: TaskIndex): TaskState[] => [...index.values()];

/** Open means neither done nor parked: one definition, read by the sidebar, the board and Team. */
export const isOpen = (t: TaskState) => !t.done && !t.parked;

// ---------------------------------------------------------------------------------------------
// Exit criteria and the phase gate
// ---------------------------------------------------------------------------------------------

export interface CriterionState {
	text: string;
	done: boolean;
	parked: boolean;
	atRelease: boolean;
	satisfied: boolean;
}

/** Criteria carry no ids, so parking is keyed by (phase, text). */
export function criteriaOf(plan: Plan, board: Board, phase: number): CriterionState[] {
	const parked = new Set(board.parkedCriteria.filter((c) => c.phase === phase).map((c) => c.text));
	const found = plan.phases.find((p) => p.n === phase);
	return (found?.exitCriteria ?? []).map((c) => {
		// /ship proves these after the deploy, so no work before the release can meet them.
		const atRelease = c.text.endsWith(' — at release');
		const isParked = parked.has(c.text);
		return {
			text: c.text,
			done: c.done,
			parked: isParked,
			atRelease,
			satisfied: c.done || isParked || atRelease
		};
	});
}

export interface PhaseGate {
	criteria: CriterionState[];
	criteriaMet: number;
	criteriaParked: number;
	unmetCriteria: CriterionState[];
	outstandingTasks: string[];
	inFlight: string[];
	parkedTasks: string[];
	parkedPoints: number;
	open: boolean;
	tasksSettled: boolean;
	leftUnfinished: string;
}

export function phaseGate(plan: Plan, board: Board, index: TaskIndex, phase: number): PhaseGate {
	const criteria = criteriaOf(plan, board, phase);
	const unmetCriteria = criteria.filter((c) => !c.satisfied);
	const tasks = taskList(index).filter((t) => t.phase === phase);
	const parkedTasks = tasks.filter((t) => t.parked);
	const outstanding = tasks.filter((t) => isOpen(t));
	const inFlight = tasks.filter((t) => t.status === 'blocked' || t.status === 'in-progress');

	const open =
		criteria.length > 0 &&
		unmetCriteria.length === 0 &&
		outstanding.length === 0 &&
		inFlight.length === 0;
	const tasksSettled = tasks.length > 0 && outstanding.length === 0 && inFlight.length === 0;

	const parts: string[] = [];
	if (unmetCriteria.length > 0) {
		parts.push(
			`${unmetCriteria.length} exit ${unmetCriteria.length === 1 ? 'criterion' : 'criteria'} unmet`
		);
	}
	if (outstanding.length > 0) {
		parts.push(`${outstanding.length} ${outstanding.length === 1 ? 'task' : 'tasks'} not done`);
	}
	if (inFlight.length > 0) parts.push(`${inFlight.length} blocked or in progress`);

	return {
		criteria,
		criteriaMet: criteria.filter((c) => c.done).length,
		criteriaParked: criteria.filter((c) => c.parked && !c.done).length,
		unmetCriteria,
		outstandingTasks: outstanding.map((t) => t.id),
		inFlight: inFlight.map((t) => t.id),
		parkedTasks: parkedTasks.map((t) => t.id),
		parkedPoints: parkedTasks.reduce((sum, t) => sum + (t.points ?? 0), 0),
		open,
		tasksSettled,
		leftUnfinished: parts.join(', ')
	};
}

// ---------------------------------------------------------------------------------------------
// Readiness: only two gates are computed in the page
// ---------------------------------------------------------------------------------------------

/** Do not widen this on instinct: a gate that computes something adjacent to its name looks fresh. */
export const LIVE_GATES = ['Exit criteria', 'Tasks'];
export const GATE_NAMES = [
	'Exit criteria',
	'Tasks',
	'Tests',
	'Checks',
	'Pull requests',
	'Risks',
	'Deploy path'
];

export function liveGates(
	plan: Plan,
	board: Board,
	index: TaskIndex,
	phase = readinessPhase(plan, board)
): Record<string, { met: boolean; why: string }> {
	const gate = phaseGate(plan, board, index, phase);
	const parked = gate.criteriaParked > 0 ? `, ${gate.criteriaParked} parked` : '';
	const parkedTasks = gate.parkedTasks.length > 0 ? `, ${gate.parkedTasks.length} parked` : '';
	return {
		'Exit criteria': {
			met: gate.criteria.length > 0 && gate.unmetCriteria.length === 0,
			why: `${gate.criteriaMet} of ${gate.criteria.length} met${parked}`
		},
		Tasks: {
			met: gate.inFlight.length === 0,
			why:
				gate.inFlight.length > 0
					? `${gate.inFlight.length} blocked or in progress`
					: `none blocked or in progress${parkedTasks}`
		}
	};
}

export interface GateRow {
	name: string;
	met: boolean;
	why: string;
	live: boolean;
}

/** The checklist: live gates recomputed, every other gate as /setup wrote it, unmet if absent. */
export function readinessRows(plan: Plan, live: ReturnType<typeof liveGates>): GateRow[] {
	const written =
		plan.readiness.length > 0
			? plan.readiness
			: GATE_NAMES.map((name) => ({ name, met: false, why: '' }));
	return written.map((g) => {
		const computed = LIVE_GATES.includes(g.name) ? live[g.name] : undefined;
		return computed
			? { name: g.name, met: computed.met, why: computed.why, live: true }
			: { name: g.name, met: g.met, why: g.why, live: false };
	});
}

// ---------------------------------------------------------------------------------------------
// Counts the sidebar and the tiles read
// ---------------------------------------------------------------------------------------------

export function sidebarCounts(plan: Plan, board: Board, index: TaskIndex) {
	const current = effectivePhase(plan, board);
	return {
		board: taskList(index).filter(isOpen).length,
		specs: plan.epics.filter((e) => e.phase === current).length,
		team: board.assignees.length,
		status: null
	};
}

/** Done over required, rounded; parked work leaves the denominator (and is shown beside it). */
export function phaseProgress(index: TaskIndex, phase: number): number {
	const tasks = taskList(index).filter((t) => t.phase === phase);
	const required = tasks.filter((t) => !t.parked).length;
	return required === 0 ? 0 : Math.round((100 * tasks.filter((t) => t.done).length) / required);
}

/** `{done}/{required}` for a set of tasks, plus how many were parked. */
export function tally(tasks: TaskState[]) {
	const parked = tasks.filter((t) => t.parked).length;
	return { done: tasks.filter((t) => t.done).length, required: tasks.length - parked, parked };
}

// ---------------------------------------------------------------------------------------------
// Epic colours: four hue families by phase, shaded by position within the phase
// ---------------------------------------------------------------------------------------------

const PHASE_HUES = [152, 210, 32, 285];

export interface EpicColour {
	hue: number;
	shade: number;
	/** The class in management.css that sets --epic: hsl(hue 58% L), L = 34% light, 58% dark, + shade. */
	className: string;
}

export function epicColour(phase: number, indexInPhase: number): EpicColour {
	const hue = PHASE_HUES[phase % PHASE_HUES.length] ?? 152;
	// Nine points a step, capped at three steps so a phase never washes out.
	const shade = Math.min(indexInPhase, 3) * 9;
	return { hue, shade, className: `epic-${hue}-${shade}` };
}

/** One central sort (phase, then title), so every section colours an epic the same way. */
export function epicColours(plan: Plan): Map<string, EpicColour> {
	const seen: Record<number, number> = {};
	const out = new Map<string, EpicColour>();
	const sorted = [...plan.epics].sort(
		(a, b) => a.phase - b.phase || a.title.localeCompare(b.title)
	);
	for (const epic of sorted) {
		const n = seen[epic.phase] ?? 0;
		out.set(epic.title, epicColour(epic.phase, n));
		seen[epic.phase] = n + 1;
	}
	return out;
}

// ---------------------------------------------------------------------------------------------
// Small formatters
// ---------------------------------------------------------------------------------------------

/** Always human units; never raw minutes. */
export function humanDuration(minutes: number | null | undefined): string {
	if (minutes === null || minutes === undefined) return '—';
	if (minutes < 60) return `${minutes}m`;
	const trim = (n: number) => String(Number(n.toFixed(1)));
	if (minutes < 24 * 60) return `${trim(minutes / 60)}h`;
	return `${trim(minutes / (24 * 60))}d`;
}

/** FNV-1a, 32-bit, over UTF-16 code units: the same warning keeps the same reference. */
export function attentionRef(title: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < title.length; i++) {
		h ^= title.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return 'ATT-' + h.toString(16).toUpperCase().padStart(8, '0').slice(0, 6);
}

export type SprintState = 'planned' | 'active' | 'closed';

/** Derived from the dates every time and never stored: a string comparison with today. */
export function sprintStatus(sprint: SprintRow, today: string): SprintState {
	if (today < sprint.starts_on) return 'planned';
	if (today > sprint.ends_on) return 'closed';
	return 'active';
}

/** The counts a sprint row shows: tasks and points committed, and the points completed. */
export function sprintTotals(sprint: SprintRow, index: TaskIndex) {
	const tasks = taskList(index).filter((t) => t.sprintId === sprint.id);
	return {
		tasks: tasks.length,
		doneTasks: tasks.filter((t) => t.done).length,
		committed: tasks.reduce((sum, t) => sum + (t.points ?? 0), 0),
		completed: tasks.filter((t) => t.done).reduce((sum, t) => sum + (t.points ?? 0), 0)
	};
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------------------------
// The board: filters, search and the five columns
// ---------------------------------------------------------------------------------------------

export interface BoardFilters {
	q: string;
	epic: string;
	assignee: string;
	sprint: string;
	origin: string;
}
export const NO_FILTERS: BoardFilters = { q: '', epic: '', assignee: '', sprint: '', origin: '' };

/** How many controls are narrowing the board (the search counts as one). */
export function activeFilters(f: BoardFilters): number {
	return [f.q.trim(), f.epic, f.assignee, f.sprint, f.origin].filter(Boolean).length;
}

/** Case-insensitive substring across all the fields joined: nobody should have to say which. */
export function matchesSearch(query: string, ...fields: (string | null | undefined)[]): boolean {
	const needle = query.trim().toLowerCase();
	return needle === '' || fields.filter(Boolean).join(' ').toLowerCase().includes(needle);
}

export function filterTasks(tasks: TaskState[], f: BoardFilters, people: Assignee[]): TaskState[] {
	const named = (t: TaskState) =>
		t.assigneeIds.map((id) => people.find((p) => p.id === id)?.name ?? '');
	return tasks.filter((t) => {
		if (!matchesSearch(f.q, t.text, t.description, t.epic, t.id, ...named(t))) return false;
		if (f.epic && t.epic !== f.epic) return false;
		if (f.assignee === 'none' && t.assigneeIds.length > 0) return false;
		if (f.assignee && f.assignee !== 'none' && !t.assigneeIds.includes(Number(f.assignee)))
			return false;
		if (f.sprint === 'none' && t.sprintId !== null) return false;
		if (f.sprint && f.sprint !== 'none' && t.sprintId !== Number(f.sprint)) return false;
		if (f.origin === 'derived' && t.authored) return false;
		if (f.origin === 'authored' && !t.authored) return false;
		return true;
	});
}

/** Priority rank, then phase, then epic title: a board that shows priority but ignores it decorates. */
export function sortCards(tasks: TaskState[]): TaskState[] {
	return tasks
		.map((t, i) => ({ t, i }))
		.sort(
			(a, b) =>
				PRIORITY_RANK[a.t.priority] - PRIORITY_RANK[b.t.priority] ||
				a.t.phase - b.t.phase ||
				a.t.epic.localeCompare(b.t.epic) ||
				a.i - b.i
		)
		.map(({ t }) => t);
}

export function boardColumns(tasks: TaskState[]): Record<Status, TaskState[]> {
	const columns: Record<Status, TaskState[]> = {
		parked: [],
		blocked: [],
		'in-progress': [],
		'next-up': [],
		done: []
	};
	for (const t of sortCards(tasks)) columns[t.status].push(t);
	return columns;
}

// ---------------------------------------------------------------------------------------------
// Phase pills
// ---------------------------------------------------------------------------------------------

export interface Pill {
	label: string;
	tone: 'warn' | 'ok' | 'accent' | 'muted';
}

/** One pill per phase. "Verified, not shipped" wins over "before the current one". */
export function phasePill(plan: Plan, board: Board, phase: Phase): Pill {
	const current = effectivePhase(plan, board);
	if (phase.status === 'verified') return { label: 'verified · not shipped', tone: 'warn' };
	if (phase.n < current) {
		const pending = advancePending(plan, board) ? ', roadmap pending' : '';
		return { label: `advanced past${pending}`, tone: 'ok' };
	}
	if (phase.n === current) return { label: 'current', tone: 'accent' };
	return { label: phase.status, tone: 'muted' };
}

// ---------------------------------------------------------------------------------------------
// The attention list and the estimate-accuracy tile
// ---------------------------------------------------------------------------------------------

/** The writer decides the order: this page does not re-sort by severity. */
export function attentionItems(plan: Plan) {
	return plan.blockers.map((b) => ({ ...b, ref: b.ref ?? attentionRef(b.title) }));
}

/** Completed tasks carrying both an estimate and logged time, and how many came in on or under. */
export function estimateAccuracy(index: TaskIndex) {
	const measured = taskList(index).filter(
		(t) => t.done && t.estimateMin !== null && t.actualMin !== null
	);
	return {
		measured: measured.length,
		within: measured.filter((t) => (t.actualMin ?? 0) <= (t.estimateMin ?? 0)).length
	};
}

// ---------------------------------------------------------------------------------------------
// The two reads and the seventeen writes, over HTTP
// ---------------------------------------------------------------------------------------------

const BASE = '/management/api';

/** Non-2xx answers carry `{ error }`: the server's own sentence, rendered where the action was. */
async function send<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
	const response = await fetch(`${BASE}/${path}`, {
		method,
		headers: body === undefined ? {} : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	const text = await response.text();
	let json: unknown = {};
	try {
		json = text ? JSON.parse(text) : {};
	} catch {
		// Not JSON: fall through to the generic sentence below.
	}
	if (!response.ok) {
		const message = (json as { error?: unknown }).error;
		throw new Error(
			typeof message === 'string' ? message : `The request failed (${response.status}).`
		);
	}
	return json as T;
}

export const reads = {
	state: () => send<Plan>('GET', 'state'),
	board: () => send<Board>('GET', 'board')
};

type TaskId = { taskId: string };

/** Each writes to board.db only. None of them touches .idea/. `null` clears, never "no change". */
export const writes = {
	task: (b: TaskId & { points?: number | null; notes?: string | null }) => send('POST', 'task', b),
	estimate: (b: TaskId & { minutes: number | null }) => send('POST', 'estimate', b),
	time: (b: TaskId & { minutes: number; note?: string }) => send('POST', 'time', b),
	assignee: (b: { name: string; handle?: string }) => send('POST', 'assignee', b),
	assign: (b: TaskId & { assigneeId: number | null }) => send('POST', 'assign', b),
	authored: (b: { title: string; epic: string; description?: string; priority?: Priority }) =>
		send<{ taskId: string }>('POST', 'authored', b),
	authoredDelete: (b: TaskId) => send('POST', 'authored/delete', b),
	authoredStatus: (b: TaskId & { status: Status }) => send('POST', 'authored/status', b),
	status: (b: TaskId & { status: Status | null }) => send('POST', 'status', b),
	priority: (b: TaskId & { priority: Priority | null }) => send('POST', 'priority', b),
	pr: (b: TaskId & { url: string }) => send('POST', 'pr', b),
	sprint: (b: { name: string; startsOn: string; endsOn: string; goal?: string }) =>
		send('POST', 'sprint', b),
	sprintDelete: (b: { sprintId: number }) => send('POST', 'sprint/delete', b),
	taskSprint: (b: TaskId & { sprintId: number | null }) => send('POST', 'task/sprint', b),
	criterionPark: (b: { phase: number; text: string; parked: boolean }) =>
		send('POST', 'criterion/park', b),
	phaseAdvance: (b: {
		phase: number;
		eligible: boolean;
		force: boolean;
		leftUnfinished?: string;
	}) => send<{ forced: boolean }>('POST', 'phase/advance', b),
	phaseWithdraw: (b: { phase: number }) => send('POST', 'phase/advance/withdraw', b)
};
