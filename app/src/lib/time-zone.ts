/**
 * The reader's time zone, so a deadline reads in their own time and not the server's. The browser saves
 * its IANA name (`Asia/Tokyo`) in a cookie the server also reads (hooks.client.ts), so the first paint
 * already writes the same time the hydrated page does. With no cookie, or one that is not a zone, every
 * time is written in UTC and says so.
 */
export const TIME_ZONE_COOKIE = 'kairan_zone';
export const UTC = 'UTC';

/** The zone a cookie names, or UTC for anything missing, malformed or unknown. */
export function zoneOf(value: unknown): string {
	if (typeof value !== 'string' || value.length === 0 || value.length > 64) return UTC;
	if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(value)) return UTC;
	try {
		return new Intl.DateTimeFormat('en-GB', { timeZone: value }).resolvedOptions().timeZone;
	} catch {
		return UTC;
	}
}

/** A day and a time with the zone's short name, written in `zone`. */
export const formatMoment = (at: Date, zone: string) =>
	new Intl.DateTimeFormat('en-GB', {
		dateStyle: 'medium',
		timeStyle: 'short',
		timeZone: zone
	})
		.format(at)
		.concat(' ', zoneName(at, zone));

/** A day, written in `zone`; the zone is named only when it is the UTC fallback. */
export const formatDay = (at: Date, zone: string) => {
	const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: zone }).format(at);
	return zone === UTC ? `${day} UTC` : day;
};

/** The zone's short name at that moment: `UTC`, `GMT+9`, `GMT-7`. */
export function zoneName(at: Date, zone: string): string {
	const part = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'short' })
		.formatToParts(at)
		.find((p) => p.type === 'timeZoneName');
	return part?.value ?? zone;
}
