/**
 * How busy the team was on the person's documents over the last two weeks, for the Dashboard's chart: how
 * many updates people made each day (a change sent, an answer, an edit, a rename), and on which documents.
 * An update is what one person did to one document at one moment: a change of ten steps is one, and each
 * answer to it another. Only documents the person can read NOW, as for notices (read.ts), and only what
 * people did: Kairan's own entries and the clash checker's are left out. The days are the reader's own, in the zone
 * their browser saved (time-zone.ts), so a bar never straddles their midnight. It reads the entries' clocks
 * and the documents' titles: nothing of the text.
 */
import { and, eq, gte, inArray, isNotNull, notInArray } from 'drizzle-orm';
import { CLAUDE_CHECKER_LABEL, PRACTICE_CHECKER_LABEL } from '#lib/clashes.ts';
import { documentIdsWith } from '#lib/server/access/index.ts';
import { document, event } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

/** How many days the chart shows, today last. */
export const DAYS = 14;
/** The documents a day names, the busiest first; the rest are counted. */
export const NAMED = 4;
/** The documents most worked on over the two weeks, named under the chart. */
export const BUSIEST = 3;
/** Far more than a team makes in two weeks: past it, the busiest days read as at least this busy. */
const MOST = 5000;
const DAY_MS = 86_400_000;
/** Who is not a person at work: Kairan itself and the clash checker. */
const NOT_PEOPLE = ['Kairan', CLAUDE_CHECKER_LABEL, PRACTICE_CHECKER_LABEL];

/**
 * One day of the chart: its date in the reader's zone (YYYY-MM-DD), how many updates people made, and the
 * titles of the documents they were on, the busiest first, with how many more there were.
 */
export type ActivityDay = { day: string; count: number; documents: string[]; more: number };
/** A document most worked on over the two weeks, and how many updates it had. */
export type BusyDocument = { id: string; title: string; count: number };
export type Activity = { days: ActivityDay[]; busiest: BusyDocument[] };
/** One update, as the tally needs it. */
export type Update = { at: Date; documentId: string; title: string };

/** The calendar day `at` falls on in `zone`, as YYYY-MM-DD. */
export function dayIn(at: Date, zone: string): string {
	const parts = new Intl.DateTimeFormat('en-GB', {
		timeZone: zone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(at);
	const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
	return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * The last `days` calendar days in `zone`, oldest first, ending today. Counted on the calendar, not in
 * steps of 24 hours, so a change to or from summer time neither skips nor repeats a day.
 */
export function lastDays(now: Date, zone: string, days = DAYS): string[] {
	const [y, m, d] = dayIn(now, zone).split('-').map(Number) as [number, number, number];
	return Array.from({ length: days }, (_, i) =>
		new Date(Date.UTC(y, m - 1, d - (days - 1 - i))).toISOString().slice(0, 10)
	);
}

const busiestFirst = <T extends { count: number; title: string }>(a: T, b: T) =>
	b.count - a.count || a.title.localeCompare(b.title);

/** Updates by day, and the documents with the most of them, out of the days given. */
export function tally(updates: Update[], zone: string, days: string[]): Activity {
	const byDay = new Map(days.map((day) => [day, new Map<string, number>()]));
	const byDocument = new Map<string, BusyDocument>();
	for (const { at, documentId, title } of updates) {
		const on = byDay.get(dayIn(at, zone));
		if (!on) continue;
		on.set(title, (on.get(title) ?? 0) + 1);
		const doc = byDocument.get(documentId) ?? { id: documentId, title, count: 0 };
		byDocument.set(documentId, { ...doc, count: doc.count + 1 });
	}
	return {
		days: days.map((day) => {
			const on = [...byDay.get(day)!]
				.map(([title, count]) => ({ title, count }))
				.sort(busiestFirst);
			return {
				day,
				count: on.reduce((n, d) => n + d.count, 0),
				documents: on.slice(0, NAMED).map((d) => d.title),
				more: Math.max(0, on.length - NAMED)
			};
		}),
		busiest: [...byDocument.values()].sort(busiestFirst).slice(0, BUSIEST)
	};
}

/** What people did on the documents the person can read, each of the last `DAYS` days, in their zone. */
export async function activityFor(
	db: Db,
	accountId: string,
	zone: string,
	now: Date
): Promise<Activity> {
	const days = lastDays(now, zone);
	const readable = await documentIdsWith(db, accountId, 'doc:read');
	if (readable.size === 0) return tally([], zone, days);
	// A day more than the chart, so the first day is whole in any zone; what falls outside it is dropped.
	const since = new Date(now.getTime() - (DAYS + 1) * DAY_MS);
	// The entries of one update share their document, their person and their moment (record() writes them
	// together), so each update is one row. The person only tells updates apart: it is never shown.
	const updates = await db
		.selectDistinct({
			at: event.at,
			documentId: document.id,
			title: document.title,
			actor: event.actorLabel
		})
		.from(event)
		.innerJoin(document, eq(document.id, event.documentId))
		.where(
			and(
				isNotNull(event.documentId),
				inArray(event.documentId, [...readable]),
				gte(event.at, since),
				notInArray(event.actorLabel, NOT_PEOPLE)
			)
		)
		.limit(MOST);
	return tally(updates, zone, days);
}
