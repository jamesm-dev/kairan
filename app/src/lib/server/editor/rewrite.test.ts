import { applyChanges, diffBlocks } from '#lib/documents/markdown/index.ts';
import { describe, expect, it } from 'vitest';
import { diffPinned } from './rewrite.ts';

/** TSK-CAC64D: pinned pairing: the new words of one step always pair to that step. */
const base = [
	{ id: 'a', kind: 'step' as const, position: 0, text: '1. Open the shop\n' },
	{ id: 'b', kind: 'step' as const, position: 1, text: '2. Yes\n' },
	{ id: 'c', kind: 'step' as const, position: 2, text: '3. Lock the door\n' }
];

describe('diffPinned', () => {
	it('pairs words nothing like the old ones to the pinned step, as one edit', () => {
		const text = '1. Open the shop\n2. Two people count the cash together\n3. Lock the door\n';
		expect(diffBlocks(base, text).map((c) => c.type)).toContain('add');
		expect(diffPinned(base, text, 'b')).toEqual([
			{
				type: 'edit',
				id: 'b',
				before: '2. Yes\n',
				after: '2. Two people count the cash together\n'
			}
		]);
	});

	it('pairs the pinned step even when its new words equal another line’s, and changes nothing else', () => {
		const text = '1. Open the shop\n2. Lock the door\n3. Lock the door\n';
		const changes = diffPinned(base, text, 'b');
		expect(changes).toEqual([
			{ type: 'edit', id: 'b', before: '2. Yes\n', after: '2. Lock the door\n' }
		]);
		expect(applyChanges(base, changes).join('')).toBe(text);
	});

	it('is plain diffBlocks without a pin, with an unknown pin, or when the block count differs', () => {
		const text = '1. Open the shop\n2. Two people count the cash together\n3. Lock the door\n';
		expect(diffPinned(base, text)).toEqual(diffBlocks(base, text));
		expect(diffPinned(base, text, null)).toEqual(diffBlocks(base, text));
		expect(diffPinned(base, text, 'zz')).toEqual(diffBlocks(base, text));
		const longer = text + '4. Sweep up\n';
		expect(diffPinned(base, longer, 'b')).toEqual(diffBlocks(base, longer));
	});

	it('gives no change for a pinned step whose words did not change', () => {
		const text = base.map((b) => b.text).join('');
		expect(diffPinned(base, text, 'b')).toEqual([]);
	});
});
