/**
 * The derivation goldens: .management/contract/fixtures/ in, expected.json out. If one fails, this
 * build disagrees with the design about a number on the screen.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	actualMinutes,
	advancePending,
	attentionRef,
	boardColumns,
	buildTaskIndex,
	criteriaOf,
	effectivePhase,
	epicColours,
	humanDuration,
	lastPhase,
	liveGates,
	phaseGate,
	phaseProgress,
	planStatusOf,
	readinessPhase,
	readinessRows,
	sidebarCounts,
	sprintStatus,
	type Board,
	type Plan,
	type Status
} from './api.ts';

const FIXTURES = new URL('../../../../.management/contract/fixtures/', import.meta.url);
const load = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, FIXTURES), 'utf8')) as T;

type Golden = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const plan = load<Plan & { today: string }>('plan.json');
const board = load<Board>('board.json');
const expected = load<Golden>('expected.json');
const index = buildTaskIndex(plan, board);

/** The golden lists only the fields it pins; compare those. */
function pinned<T extends object>(actual: T, golden: Golden) {
	return Object.fromEntries(
		Object.keys(golden)
			.filter((k) => !k.startsWith('_'))
			.map((k) => [k, (actual as Golden)[k]])
	);
}
const withoutNotes = (golden: Golden) =>
	Object.fromEntries(Object.entries(golden).filter(([k]) => !k.startsWith('_')));

describe('the main fixtures', () => {
	it('effectivePhase, advancePending, readinessPhase and the last phase', () => {
		expect(effectivePhase(plan, board)).toBe(expected.effectivePhase);
		expect(advancePending(plan, board)).toBe(expected.advancePending);
		expect(readinessPhase(plan, board)).toBe(expected.readinessPhase);
		expect(lastPhase(plan)).toBe(expected.lastPhase);
	});

	it('the task index applies every override on top of the plan', () => {
		const golden = withoutNotes(expected.taskIndex as Golden);
		expect([...index.keys()].sort()).toEqual(Object.keys(golden).sort());
		for (const [id, want] of Object.entries(golden)) {
			expect(pinned(index.get(id)!, want as Golden), id).toEqual(withoutNotes(want as Golden));
		}
	});

	it('planStatusOf ignores overrides, so a dragged-back task knows where home is', () => {
		const golden = withoutNotes(expected.planStatusOf as Golden);
		for (const [id, status] of Object.entries(golden)) {
			expect(planStatusOf(index, id)).toBe(status as Status);
		}
	});

	it('criteriaOf: a parked criterion is satisfied but never met', () => {
		const got = criteriaOf(plan, board, 0).map(({ text, done, parked, satisfied }) => ({
			text,
			done,
			parked,
			satisfied
		}));
		expect(got).toEqual((expected.criteriaOfPhase0 as Golden[]).map(withoutNotes));
	});

	it('phaseGate, including the wording of leftUnfinished', () => {
		const gate = phaseGate(plan, board, index, 0);
		const golden = withoutNotes(expected.phaseGatePhase0 as Golden);
		expect(pinned(gate, golden)).toEqual(golden);
		expect(gate.unmetCriteria.map((c) => c.text)).toEqual(golden.unmetCriteria);
	});

	it('epicColours: sorted by phase then title, so Alpha and Beta share a hue', () => {
		const got = Object.fromEntries(
			[...epicColours(plan)].map(([title, c]) => [title, { hue: c.hue, shade: c.shade }])
		);
		expect(got).toEqual(withoutNotes(expected.epicColours as Golden));
	});

	it('actual time is the sum of the entries', () => {
		expect(actualMinutes(board)).toEqual(expected.actualMinutes);
	});

	it('humanDuration', () => {
		for (const [input, want] of Object.entries(withoutNotes(expected.humanDuration as Golden))) {
			expect(humanDuration(input === 'null' ? null : Number(input)), input).toBe(want);
		}
		expect(humanDuration(undefined)).toBe('—');
	});

	it('attentionRef is FNV-1a over the title', () => {
		for (const [title, ref] of Object.entries(expected.attentionRef as Golden)) {
			expect(attentionRef(title)).toBe(ref);
		}
	});

	it('sprint status comes from the dates, not from a column', () => {
		const status = Object.fromEntries(
			board.sprints.map((s) => [s.name, sprintStatus(s, plan.today)])
		);
		expect(status).toEqual({
			'Sprint 1': (expected['sprintStatusOn2026-01-15'] as Record<string, string>)['Sprint 1']
		});
		const sprint = board.sprints[0]!;
		expect(sprintStatus(sprint, '2026-01-04')).toBe('planned');
		expect(sprintStatus(sprint, '2026-01-20')).toBe('closed');
	});

	it('the five columns, in order, sorted by priority then phase then epic', () => {
		const columns = boardColumns([...index.values()]);
		const got = Object.fromEntries(
			Object.entries(columns).map(([status, tasks]) => [status, tasks.map((t) => t.id)])
		);
		expect(got).toEqual(withoutNotes(expected.boardColumns as Golden));
		expect(Object.keys(columns)).toEqual(['parked', 'blocked', 'in-progress', 'next-up', 'done']);
	});

	it('only Exit criteria and Tasks are computed live', () => {
		const live = liveGates(plan, board, index);
		expect(live).toEqual(withoutNotes(expected.liveGates as Golden));
		const rows = readinessRows(plan, live);
		expect(rows.map((r) => [r.name, r.live])).toEqual([
			['Exit criteria', true],
			['Tasks', true],
			['Tests', false],
			['Risks', false]
		]);
		// Everything else passes through exactly as /setup wrote it.
		expect(rows.find((r) => r.name === 'Risks')).toMatchObject({
			met: false,
			why: '1 rule firing'
		});
		expect(rows.find((r) => r.name === 'Tests')).toMatchObject({ met: true });
	});

	it('with no readiness written, the seven gates all read unmet', () => {
		const rows = readinessRows({ ...plan, readiness: [] }, {});
		expect(rows).toHaveLength(7);
		expect(rows.every((r) => !r.met)).toBe(true);
	});

	it('the sidebar counts open tasks, epics in the current phase and people; Status has none', () => {
		expect(sidebarCounts(plan, board, index)).toEqual(
			withoutNotes(expected.sidebarCounts as Golden)
		);
	});

	it('phase progress leaves parked work out of the denominator', () => {
		expect(phaseProgress(index, 0)).toBe(expected.phaseProgressPhase0);
	});
});

describe('the lifecycle fixtures', () => {
	const lplan = load<Plan>('lifecycle/plan.json');
	const lboard = load<Board>('lifecycle/board.json');
	const lexpected = load<Golden>('lifecycle/expected.json');
	const lindex = buildTaskIndex(lplan, lboard);

	it('a consumed advance no longer moves the phase, and readiness follows a verified phase', () => {
		expect(effectivePhase(lplan, lboard)).toBe(lexpected.effectivePhase);
		expect(advancePending(lplan, lboard)).toBe(lexpected.advancePending);
		expect(readinessPhase(lplan, lboard)).toBe(lexpected.readinessPhase);
	});

	it('unconfirmed, unverified and rejected completions', () => {
		const golden = withoutNotes(lexpected.taskIndex as Golden);
		for (const [id, want] of Object.entries(golden)) {
			expect(pinned(lindex.get(id)!, want as Golden), id).toEqual(withoutNotes(want as Golden));
		}
	});

	it('an at-release criterion is satisfied for the gate but never done', () => {
		const got = criteriaOf(lplan, lboard, 0).map(
			({ text, done, parked, atRelease, satisfied }) => ({
				text,
				done,
				parked,
				atRelease,
				satisfied
			})
		);
		expect(got).toEqual((lexpected.criteriaOfPhase0 as Golden[]).map(withoutNotes));
	});
});

describe('wording', () => {
	it('writes singular and plural both out', () => {
		const gate = (n: number) => {
			const tasks = Array.from({ length: n }, (_, i) => ({
				id: `TSK-${i}`,
				text: 't',
				done: false
			}));
			const p: Plan = {
				...plan,
				phases: [{ ...plan.phases[0]!, exitCriteria: [{ text: 'x', done: false }] }],
				epics: [{ ...plan.epics[0]!, phase: 0, tasks }]
			};
			return phaseGate(
				p,
				{ ...board, meta: [], statuses: [], authored: [], parkedCriteria: [] },
				buildTaskIndex(p, { ...board, meta: [], statuses: [], authored: [], parkedCriteria: [] }),
				0
			);
		};
		expect(gate(1).leftUnfinished).toBe('1 exit criterion unmet, 1 task not done');
		expect(gate(3).leftUnfinished).toBe('1 exit criterion unmet, 3 tasks not done');
	});
});
