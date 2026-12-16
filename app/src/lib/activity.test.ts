import { describe, expect, it } from 'vitest';
import { activityShare, activityState } from './activity.ts';

describe('the activity panel’s saved width', () => {
	it('is the whole percent that was saved, half the page at most', () => {
		expect(activityShare('1')).toBe(1);
		expect(activityShare('37')).toBe(37);
		expect(activityShare('50')).toBe(50);
		expect(activityShare('99')).toBe(50);
	});

	it('is nothing for anything else, so the panel keeps its usual width', () => {
		for (const value of [
			undefined,
			null,
			'',
			'0',
			'07',
			'-5',
			'12.5',
			'100',
			'37%',
			'3 7',
			' 37',
			'37\n',
			'1e1',
			'x'
		])
			expect(activityShare(value), JSON.stringify(value)).toBeNull();
	});
});

describe('whether the activity panel is folded away', () => {
	it('is open unless the cookie says folded', () => {
		expect(activityState('folded')).toBe('folded');
		for (const value of [undefined, null, '', 'open', 'FOLDED', 'x'])
			expect(activityState(value)).toBe('open');
	});
});
