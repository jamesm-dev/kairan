/**
 * The Dashboard's two weeks (TSK-2DAEF9): updates counted by the reader's own day, the documents of each
 * day busiest first, and the documents most worked on. The database side is in read.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { BUSIEST, dayIn, lastDays, NAMED, tally, type Update } from './activity.ts';

const update = (documentId: string, at: string): Update => ({
	at: new Date(at),
	documentId,
	title: `Doc ${documentId}`
});

describe('TSK-2DAEF9 the Dashboard’s two weeks', () => {
	it('counts the days on the calendar, so a change of the clocks neither skips nor repeats one', () => {
		// The clocks went forward in London on 29 March 2026.
		const days = lastDays(new Date('2026-04-02T12:00:00Z'), 'Europe/London');
		expect(days).toHaveLength(14);
		expect(days[0]).toBe('2026-03-20');
		expect(days.at(-1)).toBe('2026-04-02');
		expect(new Set(days).size).toBe(14);
		expect(days).toContain('2026-03-29');
		// Late in the evening in New York is already the next day in UTC.
		expect(dayIn(new Date('2026-12-17T03:00:00Z'), 'America/New_York')).toBe('2026-12-16');
		expect(lastDays(new Date('2026-12-17T03:00:00Z'), 'America/New_York').at(-1)).toBe(
			'2026-12-16'
		);
	});

	it('names the busiest documents of a day first, counts the rest, and leaves out days outside the two weeks', () => {
		const days = lastDays(new Date('2026-12-16T12:00:00Z'), 'UTC');
		const updates = [
			...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => update(id, '2026-12-16T09:00:00Z')),
			update('c', '2026-12-16T10:00:00Z'),
			update('c', '2026-12-16T11:00:00Z'),
			update('e', '2026-12-16T11:00:00Z'),
			update('a', '2026-12-10T09:00:00Z'),
			update('a', '2026-11-01T09:00:00Z')
		];
		const { days: counted, busiest } = tally(updates, 'UTC', days);
		const today = counted.at(-1)!;
		expect(today.count).toBe(9);
		expect(today.documents).toHaveLength(NAMED);
		expect(today.documents).toEqual(['Doc c', 'Doc e', 'Doc a', 'Doc b']);
		expect(today.more).toBe(2);
		expect(counted.find((d) => d.day === '2026-12-10')).toMatchObject({
			count: 1,
			documents: ['Doc a'],
			more: 0
		});
		expect(counted.reduce((n, d) => n + d.count, 0)).toBe(10);
		expect(busiest).toHaveLength(BUSIEST);
		expect(busiest).toEqual([
			{ id: 'c', title: 'Doc c', count: 3 },
			{ id: 'a', title: 'Doc a', count: 2 },
			{ id: 'e', title: 'Doc e', count: 2 }
		]);
	});

	it('gives every day, with nothing on it, when nothing happened', () => {
		const days = lastDays(new Date('2026-12-16T12:00:00Z'), 'UTC');
		const { days: counted, busiest } = tally([], 'UTC', days);
		expect(counted.map((d) => d.day)).toEqual(days);
		expect(counted.every((d) => d.count === 0 && d.documents.length === 0 && d.more === 0)).toBe(
			true
		);
		expect(busiest).toEqual([]);
	});
});
