import { describe, expect, it } from 'vitest';
import { formatDay, formatMoment, zoneName, zoneOf } from './time-zone.ts';

describe('TSK-FE30AE the reader’s time zone', () => {
	it('is the zone the cookie names', () => {
		expect(zoneOf('Asia/Tokyo')).toBe('Asia/Tokyo');
		expect(zoneOf('America/Los_Angeles')).toBe('America/Los_Angeles');
		expect(zoneOf('UTC')).toBe('UTC');
	});

	it('is UTC for anything missing, malformed or unknown', () => {
		for (const value of [
			undefined,
			null,
			'',
			7,
			'Mars/Base',
			'<b>',
			'Asia/Tokyo"; x=',
			'a'.repeat(200)
		])
			expect(zoneOf(value), String(value)).toBe('UTC');
	});

	it('writes a time in the reader’s zone and names it', () => {
		const at = new Date('2026-12-18T15:30:00Z');
		expect(formatMoment(at, 'Asia/Tokyo')).toBe('19 Dec 2026, 00:30 GMT+9');
		expect(formatMoment(at, 'America/Los_Angeles')).toBe('18 Dec 2026, 07:30 GMT-8');
	});

	it('follows a daylight-saving change', () => {
		// Los Angeles moved its clocks at 10:00 UTC on 8 March 2026.
		const before = new Date('2026-03-08T09:59:00Z');
		const after = new Date('2026-03-08T10:00:00Z');
		expect(formatMoment(before, 'America/Los_Angeles')).toBe('8 Mar 2026, 01:59 GMT-8');
		expect(formatMoment(after, 'America/Los_Angeles')).toBe('8 Mar 2026, 03:00 GMT-7');
		expect(zoneName(after, 'America/Los_Angeles')).toBe('GMT-7');
	});

	it('names UTC when it falls back to it', () => {
		const at = new Date('2026-12-18T23:30:00Z');
		expect(formatMoment(at, zoneOf(undefined))).toBe('18 Dec 2026, 23:30 UTC');
		expect(formatDay(at, 'UTC')).toBe('18 December 2026 UTC');
		expect(formatDay(at, 'Asia/Tokyo')).toBe('19 December 2026');
	});
});
