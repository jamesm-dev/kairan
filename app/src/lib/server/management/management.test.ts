import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildTaskIndex, effectivePhase, type Plan } from '../../../routes/management/api.ts';
import { ManagementError, readBoard, writes, type Context } from './ops.ts';
import { openBoard, write as storeWrite } from './store.ts';

const plan = JSON.parse(
	readFileSync(
		new URL('../../../../../.management/contract/fixtures/plan.json', import.meta.url),
		'utf8'
	)
) as Plan;
const NOW = new Date('2026-01-15T09:00:00.000Z');

let ctx: Context;
beforeEach(() => {
	ctx = { db: openBoard(':memory:'), plan, now: NOW };
});

const write = (op: string, body: Record<string, unknown>) => writes[op]!(ctx, body);
const refusal = (op: string, body: Record<string, unknown>) => {
	try {
		write(op, body);
	} catch (failure) {
		expect(failure).toBeInstanceOf(ManagementError);
		return (failure as ManagementError).message;
	}
	throw new Error(`${op} was not refused`);
};
const index = () => buildTaskIndex(plan, readBoard(ctx.db));

describe('the standalone database', () => {
	it('creates all thirteen tables, empty, and never invents a name', () => {
		const tables = ctx.db
			.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
			.all() as { name: string }[];
		expect(tables).toHaveLength(13);
		expect(readBoard(ctx.db).assignees).toEqual([]);
		expect(readBoard(ctx.db).pullRequests).toBeNull();
	});
});

describe('the write endpoint', () => {
	it('refuses an operation name that is only inherited, such as constructor', () => {
		for (const op of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
			expect(() => storeWrite({ state: 'unused', db: ':memory:' }, op, {}, NOW)).toThrow(
				/no such operation/
			);
		}
	});
});

describe('status', () => {
	it('a drop writes an explicit status; null clears it rather than writing the opposite', () => {
		write('status', { taskId: 'TSK-000002', status: 'blocked' });
		expect(index().get('TSK-000002')).toMatchObject({ status: 'blocked', overridden: true });
		write('status', { taskId: 'tsk-000002', status: null });
		expect(index().get('TSK-000002')).toMatchObject({ status: 'next-up', overridden: false });
		expect(readBoard(ctx.db).statuses).toEqual([]);
	});

	it('a rejected agent row keeps its rejection when a person drops, and when it is cleared', () => {
		ctx.db
			.prepare(
				`INSERT INTO task_status (task_id, status, source, note, evidence_shas, rejected_at, set_at) VALUES ('TSK-000002', 'done', 'agent', 'why', 'abc', '2026-01-01', '2026-01-01')`
			)
			.run();
		write('status', { taskId: 'TSK-000002', status: 'in-progress' });
		let [row] = readBoard(ctx.db).statuses;
		expect(row).toMatchObject({ source: 'human', rejected_at: '2026-01-01', evidence_shas: 'abc' });
		write('status', { taskId: 'TSK-000002', status: null });
		[row] = readBoard(ctx.db).statuses;
		expect(row).toMatchObject({ source: 'agent', rejected_at: '2026-01-01' });
		expect(index().get('TSK-000002')?.status).toBe('next-up');
	});

	it('refuses an unknown status and an unknown task', () => {
		expect(refusal('status', { taskId: 'TSK-000002', status: 'sideways' })).toMatch(
			/status must be one of/
		);
		expect(refusal('status', { taskId: 'TSK-999999', status: 'done' })).toBe(
			'there is no task TSK-999999'
		);
		expect(refusal('status', { status: 'done' })).toBe('taskId required');
	});
});

describe('ad-hoc tasks', () => {
	it('are created with an ADH- id, can change status, and are the only ones that can be deleted', () => {
		const { taskId } = write('authored', {
			title: 'Seed data',
			epic: 'Alpha Epic',
			priority: 'low'
		}) as {
			taskId: string;
		};
		expect(taskId).toMatch(/^ADH-[0-9A-F]{4}$/);
		expect(index().get(taskId)).toMatchObject({
			authored: true,
			priority: 'low',
			phase: 0,
			status: 'next-up'
		});
		write('status', { taskId, status: 'done' });
		expect(index().get(taskId)).toMatchObject({ status: 'done', done: true, unverified: false });
		expect(refusal('authored/delete', { taskId: 'TSK-000001' })).toMatch(/only an ad-hoc task/);
		write('authored/delete', { taskId });
		expect(index().has(taskId)).toBe(false);
	});

	it('needs a title and a known epic', () => {
		expect(refusal('authored', { title: ' ', epic: 'Alpha Epic' })).toBe('a task needs a title');
		expect(refusal('authored', { title: 'x', epic: 'Nope' })).toBe('there is no epic called Nope');
	});
});

describe('effort and people', () => {
	it('keeps unset and zero apart, and sums time entries rather than storing a total', () => {
		write('task', { taskId: 'TSK-000001', points: 0 });
		expect(index().get('TSK-000001')?.points).toBe(0);
		write('task', { taskId: 'TSK-000001', points: null });
		expect(index().get('TSK-000001')?.points).toBe(2);
		write('time', { taskId: 'TSK-000001', minutes: 30 });
		write('time', { taskId: 'TSK-000001', minutes: 45, note: 'review' });
		write('estimate', { taskId: 'TSK-000001', minutes: 60 });
		expect(index().get('TSK-000001')).toMatchObject({ actualMin: 75, estimateMin: 60 });
		expect(refusal('time', { taskId: 'TSK-000001', minutes: 0 })).toBe('log at least one minute');
		expect(refusal('task', { taskId: 'TSK-000001', points: -1 })).toMatch(
			/points must be a whole number/
		);
	});

	it('assigns one person, and null unassigns', () => {
		expect(refusal('assignee', { name: ' ' })).toBe('name required');
		write('assignee', { name: 'Jamie Doe', handle: '@jamiedoe' });
		const [person] = readBoard(ctx.db).assignees;
		expect(person).toMatchObject({ name: 'Jamie Doe', handle: 'jamiedoe' });
		write('assign', { taskId: 'TSK-000002', assigneeId: person!.id });
		expect(index().get('TSK-000002')?.assigneeIds).toEqual([person!.id]);
		write('assign', { taskId: 'TSK-000002', assigneeId: null });
		expect(index().get('TSK-000002')?.assigneeIds).toEqual([]);
	});

	it('priority null reverts to the one the phase implies', () => {
		write('priority', { taskId: 'TSK-000004', priority: 'high' });
		expect(index().get('TSK-000004')).toMatchObject({ priority: 'high', priorityOverridden: true });
		write('priority', { taskId: 'TSK-000004', priority: null });
		expect(index().get('TSK-000004')).toMatchObject({
			priority: 'normal',
			priorityOverridden: false
		});
	});

	it('attaches a pull request link once, with its state unknown', () => {
		write('pr', { taskId: 'TSK-000002', url: 'https://github.com/a/b/pull/12' });
		expect(readBoard(ctx.db).prs[0]).toMatchObject({ synced_at: null, state: null });
		expect(refusal('pr', { taskId: 'TSK-000002', url: 'https://github.com/a/b/pull/12' })).toBe(
			'that pull request is already attached'
		);
		expect(refusal('pr', { taskId: 'TSK-000002', url: 'javascript:alert(1)' })).toMatch(
			/https:\/\//
		);
	});
});

describe('sprints', () => {
	const sprint = { name: 'Sprint 1', startsOn: '2026-01-05', endsOn: '2026-01-19' };

	it('refuse bad dates, a clash, a duplicate name and a deletion while they hold work', () => {
		write('sprint', sprint);
		expect(refusal('sprint', { ...sprint, name: ' ' })).toBe('a sprint needs a name');
		expect(refusal('sprint', { ...sprint, name: 'B', startsOn: '5 Jan' })).toBe(
			'dates look like 2026-08-31'
		);
		expect(refusal('sprint', { ...sprint, name: 'B', endsOn: '2026-01-05' })).toBe(
			'the end date must follow the start date'
		);
		expect(
			refusal('sprint', {
				...sprint,
				name: 'sprint 1',
				startsOn: '2026-03-01',
				endsOn: '2026-03-08'
			})
		).toBe('there is already a sprint with that name');
		expect(refusal('sprint', { name: 'B', startsOn: '2026-01-19', endsOn: '2026-01-26' })).toBe(
			'those dates overlap Sprint 1'
		);
		write('sprint', { name: 'B', startsOn: '2026-01-20', endsOn: '2026-01-27' });

		const [first] = readBoard(ctx.db).sprints;
		write('task/sprint', { taskId: 'TSK-000002', sprintId: first!.id });
		write('task/sprint', { taskId: 'TSK-000003', sprintId: first!.id });
		expect(refusal('sprint/delete', { sprintId: first!.id })).toBe(
			'that sprint holds 2 tasks — move them off it first'
		);
		write('task/sprint', { taskId: 'TSK-000003', sprintId: null });
		expect(refusal('sprint/delete', { sprintId: first!.id })).toBe(
			'that sprint holds 1 task — move them off it first'
		);
		expect(refusal('sprint/delete', {})).toBe('sprintId required');
		write('task/sprint', { taskId: 'TSK-000002', sprintId: null });
		write('sprint/delete', { sprintId: first!.id });
		expect(readBoard(ctx.db).sprints).toHaveLength(1);
	});
});

describe('phases', () => {
	it('parks and unparks a criterion by its text', () => {
		write('criterion/park', { phase: 0, text: 'It is tested', parked: true });
		expect(readBoard(ctx.db).parkedCriteria).toHaveLength(1);
		expect(refusal('criterion/park', { phase: 0, text: 'Made up', parked: true })).toMatch(
			/no such exit criterion/
		);
		write('criterion/park', { phase: 0, text: 'It is tested', parked: false });
		expect(readBoard(ctx.db).parkedCriteria).toEqual([]);
	});

	it('advances at once, records force, steps back, and never passes the last phase', () => {
		expect(refusal('phase/advance', { phase: 0, eligible: false, force: false })).toMatch(
			/not finished/
		);
		expect(
			write('phase/advance', {
				phase: 0,
				eligible: false,
				force: true,
				leftUnfinished: '2 tasks not done'
			})
		).toEqual({ forced: true });
		expect(effectivePhase(plan, readBoard(ctx.db))).toBe(1);
		expect(readBoard(ctx.db).advances[0]).toMatchObject({
			forced: 1,
			left_unfinished: '2 tasks not done'
		});
		expect(refusal('phase/advance', { phase: 1, eligible: true, force: false })).toBe(
			'this is the last phase in the roadmap'
		);
		expect(refusal('phase/advance', { phase: 0, eligible: true, force: false })).toBe(
			'the project is no longer on Phase 0'
		);
		write('phase/advance/withdraw', { phase: 0 });
		expect(effectivePhase(plan, readBoard(ctx.db))).toBe(0);
		expect(refusal('phase/advance/withdraw', { phase: 0 })).toBe(
			'there is no pending advance from Phase 0'
		);
		expect(write('phase/advance', { phase: 0, eligible: true, force: false })).toEqual({
			forced: false
		});
	});
});
