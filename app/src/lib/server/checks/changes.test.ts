import { describe, expect, it } from 'vitest';
import type { Step } from '../rounds/merge.ts';
import { asChanges, changeId, stepOf } from './changes.ts';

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
