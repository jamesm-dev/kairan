/**
 * How each person wants each kind of notice (TSK-2A0386, TSK-FAADCB): live or in the daily summary, with or
 * without an email. Bookkeeping, written outside `record()`. The locks live here and, as a last line, in the
 * table's own checks: "needs your answer" and "a clash with your change" always come live, and the first
 * always by email. No row for a kind means the defaults: live, with email.
 */
import { and, eq } from 'drizzle-orm';
import {
	KINDS,
	canBeDaily,
	canSkipEmail,
	isKind,
	needsYou,
	type NoticeKind
} from '#lib/notices.ts';
import { noticeSetting } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

/** One kind as a person sees it on the Account page. */
export type KindSetting = {
	kind: NoticeKind;
	daily: boolean;
	email: boolean;
	/** Why it cannot move to the daily summary, or null. */
	dailyLocked: string | null;
	/** Why the email cannot be turned off, or null. */
	emailLocked: string | null;
};

export const DAILY_LOCK = 'This always comes straight away, because it waits for you.';
export const EMAIL_LOCK =
	'This always emails you when nobody picked it up, because your answer is needed.';

/** Refused in words meant for the person. */
export class SettingRefused extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SettingRefused';
	}
}

/** Every kind with the person's choice, in the order of the rules. */
export async function settingsOf(db: Db, accountId: string): Promise<KindSetting[]> {
	const rows = await db.select().from(noticeSetting).where(eq(noticeSetting.accountId, accountId));
	const saved = new Map(rows.map((r) => [r.kind, r]));
	return KINDS.map((kind) => ({
		kind,
		daily: canBeDaily(kind) ? (saved.get(kind)?.daily ?? false) : false,
		email: canSkipEmail(kind) ? (saved.get(kind)?.email ?? true) : true,
		dailyLocked: canBeDaily(kind) ? null : DAILY_LOCK,
		emailLocked: canSkipEmail(kind) ? null : EMAIL_LOCK
	}));
}

/** The choices in a few numbers, for the account page: how many kinds come straight away, how many wait for the
 * daily summary, and how many of the kinds that need you also email (only those can). */
export type NoticeOverview = { live: number; daily: number; emailed: number; emailable: number };

export const overviewOf = (settings: KindSetting[]): NoticeOverview => {
	const needing = settings.filter((s) => needsYou(s.kind));
	return {
		live: settings.filter((s) => !s.daily).length,
		daily: settings.filter((s) => s.daily).length,
		emailed: needing.filter((s) => s.email).length,
		emailable: needing.length
	};
};

/**
 * Saves one or both choices for one kind. A choice not given stays as it was. A locked choice is refused
 * and nothing is saved, even if the other choice was fine.
 */
export async function changeSetting(
	db: Db,
	accountId: string,
	kind: string,
	choice: { daily?: boolean; email?: boolean }
): Promise<KindSetting> {
	if (!isKind(kind)) throw new SettingRefused('That kind of notice does not exist.');
	if (choice.daily === true && !canBeDaily(kind)) throw new SettingRefused(DAILY_LOCK);
	if (choice.email === false && !canSkipEmail(kind)) throw new SettingRefused(EMAIL_LOCK);
	const [now] = await db
		.select()
		.from(noticeSetting)
		.where(and(eq(noticeSetting.accountId, accountId), eq(noticeSetting.kind, kind)));
	const daily = choice.daily ?? now?.daily ?? false;
	const email = choice.email ?? now?.email ?? true;
	await db
		.insert(noticeSetting)
		.values({ accountId, kind, daily, email })
		.onConflictDoUpdate({
			target: [noticeSetting.accountId, noticeSetting.kind],
			set: { daily, email }
		});
	return (await settingsOf(db, accountId)).find((s) => s.kind === kind)!;
}
