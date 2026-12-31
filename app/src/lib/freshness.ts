/**
 * How long a section stays fresh, and whom to ask when it has not been looked at (ADR-0038), in rules only:
 * no database, the time is passed in.
 */
import type { EffectiveOwner } from './owners.ts';

/** The windows a document may have, in days. Nothing else is stored. */
export const FRESH_WINDOWS = [1, 7, 30, 90, 180, 365] as const;
export type FreshWindow = (typeof FRESH_WINDOWS)[number];
export const DEFAULT_FRESH_DAYS: FreshWindow = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

export const isFreshWindow = (value: unknown): value is FreshWindow =>
	typeof value === 'number' && (FRESH_WINDOWS as readonly number[]).includes(value);

/** The window in plain words, for the record and the settings: "1 day", "90 days". */
export const windowWords = (days: number): string => (days === 1 ? '1 day' : `${days} days`);

/** Whether a section last reviewed at `reviewedAt` is past its window at `now`. */
export const isDue = (reviewedAt: Date, freshDays: number, now: Date): boolean =>
	now.getTime() - reviewedAt.getTime() >= freshDays * DAY_MS;

/** When a section reviewed at `reviewedAt` falls due. */
export const dueAt = (reviewedAt: Date, freshDays: number): Date =>
	new Date(reviewedAt.getTime() + freshDays * DAY_MS);

/**
 * Who may set a document's window: the team owner, the document's effective owner, and the creator while
 * they can still read it (ADR-0038 rule 6, ADR-0037 rule 2).
 */
export const maySetWindow = (who: {
	accountId: string;
	creatorId: string | null;
	canRead: boolean;
	effective: EffectiveOwner | null;
	teamOwnerId: string;
}): boolean =>
	who.accountId === who.teamOwnerId ||
	(who.canRead && who.creatorId !== null && who.accountId === who.creatorId) ||
	(who.effective !== null && who.accountId === who.effective.accountId);

/**
 * The one person to ask about a section past its window (ADR-0038 rule 7): the last editor while they can
 * still edit, else the document's effective owner, else the team owner. Always somebody.
 */
export function whoToAsk(people: {
	lastEditorId: string | null;
	lastEditorCanEdit: boolean;
	effective: EffectiveOwner | null;
	teamOwnerId: string;
}): string {
	if (people.lastEditorId !== null && people.lastEditorCanEdit) return people.lastEditorId;
	return people.effective?.accountId ?? people.teamOwnerId;
}
