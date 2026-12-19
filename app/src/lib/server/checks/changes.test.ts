import { describe, expect, it } from 'vitest';
import type { Step } from '../rounds/merge.ts';
import { asChanges, asChangesFromEvents, changeId, stepOf } from './changes.ts';

const step = (over: Partial<Step>): Step => ({
	kind: 'edited',
	sectionId: 'a',
	before: null,
	after: null,
	words: null,
	makes: null,
	replaces: null,
	ownNumber: false,
	afterId: null,
	from: null,
	to: null,
	...over
});

describe('asChanges', () => {
	it('gives each step an id from its place, its type, and the change reason', () => {
		const changes = asChanges(
			[
				step({
					kind: 'edited',
					sectionId: 'a',
					before: '1. Laptop on day 1\n',
					after: '1. Laptop on day 3\n'
				}),
				step({ kind: 'added', sectionId: 'new', afterId: 'a', after: '2. Badge on day 1\n' }),
				step({ kind: 'added', sectionId: 'top', afterId: null, after: '# Start\n' }),
				step({ kind: 'removed', sectionId: 'b', before: '3. Old step\n' }),
				step({ kind: 'moved', sectionId: 'c', afterId: 'a', from: 4, to: 1 })
			],
			'IT needs two days'
		);
		expect(changes).toEqual([
			{
				id: 'c1',
				type: 'edit',
				sectionId: 'a',
				before: '1. Laptop on day 1\n',
				after: '1. Laptop on day 3\n',
				reason: 'IT needs two days'
			},
			{
				id: 'c2',
				type: 'add',
				sectionId: 'a',
				before: null,
				after: '2. Badge on day 1\n',
				reason: 'IT needs two days'
			},
			{
				id: 'c3',
				type: 'add',
				sectionId: null,
				before: null,
				after: '# Start\n',
				reason: 'IT needs two days'
			},
			{
				id: 'c4',
				type: 'remove',
				sectionId: 'b',
				before: '3. Old step\n',
				after: null,
				reason: 'IT needs two days'
			},
			{
				id: 'c5',
				type: 'move',
				sectionId: 'c',
				afterSectionId: 'a',
				before: null,
				after: null,
				reason: 'IT needs two days'
			}
		]);
	});
	it('finds a step again from its id, and nothing from anything else', () => {
		expect(changeId(0)).toBe('c1');
		expect(stepOf('c1', 2)).toBe(0);
		expect(stepOf('c2', 2)).toBe(1);
		for (const id of ['c3', 'c0', 'c01', 's1', 'c', '1', 'c1 ', 'c-1'])
			expect(stepOf(id, 2)).toBeNull();
	});
});

describe('asChangesFromEvents', () => {
	it('turns the entries of a direct change into steps with the real section ids', () => {
		const changes = asChangesFromEvents(
			[
				{ type: 'document.owner_edited' },
				{ type: 'section.edited', sectionId: 'a', before: 'old\n', after: 'new\n' },
				{ type: 'section.removed', sectionId: 'b', before: 'gone\n', after: null },
				{ type: 'section.added', sectionId: 'n1', after: 'top\n', place: 'first' },
				{ type: 'section.added', sectionId: 'n2', after: 'next\n', place: 'n1' },
				{ type: 'section.moved', sectionId: 'c', before: '3', after: '0', place: 'first' },
				{ type: 'section.moved', sectionId: 'd', before: '0', after: '2', place: 'a' }
			],
			'Fixed.',
			(id) => ({ c: '3. Third\n', d: '4. Fourth\n' })[id] ?? null
		);
		expect(changes).toEqual([
			{ id: 'c1', type: 'edit', sectionId: 'a', before: 'old\n', after: 'new\n', reason: 'Fixed.' },
			{ id: 'c2', type: 'remove', sectionId: 'b', before: 'gone\n', after: null, reason: 'Fixed.' },
			{ id: 'c3', type: 'add', sectionId: null, before: null, after: 'top\n', reason: 'Fixed.' },
			{ id: 'c4', type: 'add', sectionId: 'n1', before: null, after: 'next\n', reason: 'Fixed.' },
			{
				id: 'c5',
				type: 'move',
				sectionId: 'c',
				afterSectionId: null,
				before: '3. Third\n',
				after: null,
				reason: 'Fixed.'
			},
			{
				id: 'c6',
				type: 'move',
				sectionId: 'd',
				afterSectionId: 'a',
				before: '4. Fourth\n',
				after: null,
				reason: 'Fixed.'
			}
		]);
	});
	it('leaves out the lines an insertion into a numbered list only renumbers, as a waiting change does', () => {
		const changes = asChangesFromEvents(
			[
				{
					type: 'section.edited',
					sectionId: 'b',
					before: '2. Count the till\n',
					after: '3. Count the till\n'
				},
				{
					type: 'section.edited',
					sectionId: 'c',
					before: '3. Lock the door\n',
					after: '4. Lock the door\n'
				},
				{ type: 'section.added', sectionId: 'n', after: '2. Check the alarm\n', place: 'a' }
			],
			'Alarm.'
		);
		expect(changes.map((c) => [c.id, c.type, c.after])).toEqual([
			['c1', 'add', '2. Check the alarm\n']
		]);
	});
	it('keeps renumbering when nothing else changed, but not blank space alone', () => {
		const changes = asChangesFromEvents(
			[
				{ type: 'section.edited', sectionId: 'b', before: '2. Count\n', after: '3. Count\n' },
				{ type: 'section.edited', sectionId: 'c', before: '3. Lock\n', after: '3. Lock\n\n' }
			],
			'Renumbered.'
		);
		expect(changes.map((c) => c.sectionId)).toEqual(['b']);
	});
	it('gives nothing for entries that are not steps', () => {
		expect(asChangesFromEvents([{ type: 'document.renamed' }], 'x')).toEqual([]);
	});
});
