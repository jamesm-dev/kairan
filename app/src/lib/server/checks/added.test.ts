import { describe, expect, it } from 'vitest';
import { pairAdded } from './added.ts';

describe('which section an added step became', () => {
	it('takes the entry with the same words first, and the order breaks a tie', () => {
		const steps = [{ after: 'a\n' }, { after: 'b\n' }, { after: 'a\n' }];
		const entries = [
			{ sectionId: 'x', after: 'b\n' },
			{ sectionId: 'y', after: 'a\n' },
			{ sectionId: 'z', after: 'a\n' }
		];
		expect(pairAdded(steps, entries)).toEqual(['y', 'x', 'z']);
	});
	it('pairs what is left in order when as many are left, and never guesses otherwise', () => {
		const renumbered = [{ sectionId: 'x', after: '5. b\n' }];
		expect(pairAdded([{ after: '4. b\n' }], renumbered)).toEqual(['x']);
		expect(pairAdded([{ after: 'p' }, { after: 'q' }], renumbered)).toEqual([null, null]);
		expect(pairAdded([{ after: 'p' }], [])).toEqual([null]);
		expect(pairAdded([{ after: 'p' }], [{ sectionId: null, after: 'p' }])).toEqual([null]);
	});
});
