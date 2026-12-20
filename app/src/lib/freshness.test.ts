import { describe, expect, it } from 'vitest';
import {
	DEFAULT_FRESH_DAYS,
	dueAt,
	FRESH_WINDOWS,
	isDue,
	isFreshWindow,
	maySetWindow,
	whoToAsk,
	windowWords
} from './freshness.ts';

const T0 = new Date('2026-01-01T00:00:00Z');
const days = (n: number) => new Date(T0.getTime() + n * 24 * 60 * 60 * 1000);

describe('freshness (ADR-0038)', () => {
	it('offers 1, 7, 30, 90, 180 and 365 days, 90 by default', () => {
		expect([...FRESH_WINDOWS]).toEqual([1, 7, 30, 90, 180, 365]);
		expect(DEFAULT_FRESH_DAYS).toBe(90);
		expect(FRESH_WINDOWS.every(isFreshWindow)).toBe(true);
		expect([0, 2, 91, '90', null].some(isFreshWindow)).toBe(false);
		expect(windowWords(1)).toBe('1 day');
		expect(windowWords(90)).toBe('90 days');
	});

	it('a section is due once its whole window has passed', () => {
		expect(isDue(T0, 7, days(6))).toBe(false);
		expect(isDue(T0, 7, new Date(days(7).getTime() - 1))).toBe(false);
		expect(isDue(T0, 7, days(7))).toBe(true);
		expect(isDue(T0, 1, days(2))).toBe(true);
		expect(dueAt(T0, 30)).toEqual(days(30));
	});

	it('asks the last editor while they can edit, else the owner, else the team owner', () => {
		const base = {
			lastEditorId: 'editor',
			lastEditorCanEdit: true,
			effective: { accountId: 'owner', standingIn: false },
			teamOwnerId: 'team'
		};
		expect(whoToAsk(base)).toBe('editor');
		expect(whoToAsk({ ...base, lastEditorCanEdit: false })).toBe('owner');
		expect(whoToAsk({ ...base, lastEditorId: null })).toBe('owner');
		expect(whoToAsk({ ...base, lastEditorCanEdit: false, effective: null })).toBe('team');
		expect(whoToAsk({ ...base, lastEditorId: null, effective: null })).toBe('team');
	});

	it('the creator, the owner and the team owner set the window; a creator who cannot read does not', () => {
		const who = (accountId: string, canRead = true, standingIn = false) => ({
			accountId,
			creatorId: 'maker',
			canRead,
			effective: { accountId: standingIn ? 'team' : 'owner', standingIn },
			teamOwnerId: 'team'
		});
		expect(['maker', 'owner', 'team'].every((a) => maySetWindow(who(a)))).toBe(true);
		expect(maySetWindow(who('anyone'))).toBe(false);
		expect(maySetWindow(who('maker', false))).toBe(false);
		// The named owner is gone: the team owner stands in, and the named owner no longer sets it.
		expect(maySetWindow(who('owner', true, true))).toBe(false);
		expect(maySetWindow(who('team', true, true))).toBe(true);
	});
});
