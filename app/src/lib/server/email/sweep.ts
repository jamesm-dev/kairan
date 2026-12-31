/**
 * The two email jobs of the scheduled run (TSK-6B9F1C, TSK-7FA0DF). Each notice is emailed at most once, a
 * reminder once for each person, document and deadline, and one email goes to a person for each run.
 *
 * - Email: a notice that needs the person, that nobody picked up (no page, no assistant, not opened) for 15
 *   minutes, written in the last 24 hours. The windows count from `notice.createdAt`: `notice.at` is the
 *   entry's own clock, which a round closed late carries back in time.
 * - Reminders: everyone asked who has not answered, once the deadline is less than 6 hours away.
 *
 * Access is asked again at send time: someone who can no longer read the document gets nothing. A row is
 * claimed (marked) before it is sent, so two runs at once cannot both send it; a send that fails gives the
 * claim back, so nothing is lost and nothing is marked that did not go. The mail never holds step text or
 * a reason (`lib/email.ts` has no place for either), and nothing here is logged but fixed words.
 *
 * Packaged into the Netlify functions: nothing here may import `$app/*` or the in-process database.
 */
import { createHash } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, notExists, or, sql } from 'drizzle-orm';
import { renderEmail, type EmailItem } from '#lib/email.ts';
import { holdersOf } from '#lib/server/access/index.ts';
import {
	account,
	document,
	event,
	membership,
	notice,
	noticeSetting,
	reminderSent,
	submission,
	submissionAnswer
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { stillWaiting } from '#lib/server/notices/read.ts';
import { MailRefused, type Mailer } from './mailer.ts';

const MINUTE = 60 * 1000;
/** How long a notice waits for someone to pick it up before it is emailed. */
export const PICKUP_MINUTES = 15;
/** An older notice is no longer worth an email. */
export const EMAIL_WINDOW_HOURS = 24;
/** How long before a deadline the reminder goes. */
export const REMINDER_HOURS = 6;

export type SweepResult = {
	/** Emails handed over. */
	sent: number;
	/** Emails that failed and will be tried again by the next run. */
	failed: number;
	/** Why the mailer refused, when it did: the run stopped there. */
	refused: string | null;
};

const none = (): SweepResult => ({ sent: 0, failed: 0, refused: null });

/** Who may read each document now: asked once for each document in a run. */
async function readersOf(db: Db, documentIds: Iterable<string>) {
	const out = new Map<string, Set<string>>();
	for (const id of new Set(documentIds)) out.set(id, await holdersOf(db, id, 'doc:read'));
	return out;
}

/** What one part of an email is, and the mark that says it was sent. */
type Part = {
	item: EmailItem;
	mark:
		| { t: 'notice'; id: number }
		| { t: 'reminder'; accountId: string; documentId: string; deadline: Date };
};
type Candidate = { to: string; parts: Part[] };

/** Marks the parts this run wins, so that a run at the same time cannot send them too. */
async function claim(db: Db, now: Date, parts: Part[]): Promise<Part[]> {
	const won = new Set<Part>();
	const ids = parts.flatMap((p) => (p.mark.t === 'notice' ? [p.mark.id] : []));
	if (ids.length > 0) {
		// Picked up or opened since it was chosen: not emailed after all.
		const rows = await db
			.update(notice)
			.set({ emailedAt: now })
			.where(
				and(
					inArray(notice.id, ids),
					isNull(notice.emailedAt),
					isNull(notice.pickedUpAt),
					isNull(notice.readAt)
				)
			)
			.returning({ id: notice.id });
		const got = new Set(rows.map((r) => r.id));
		for (const p of parts) if (p.mark.t === 'notice' && got.has(p.mark.id)) won.add(p);
	}
	const reminders = parts.filter((p) => p.mark.t === 'reminder');
	if (reminders.length > 0) {
		const rows = await db
			.insert(reminderSent)
			.values(
				reminders.map((p) => {
					const m = p.mark as { accountId: string; documentId: string; deadline: Date };
					return {
						accountId: m.accountId,
						documentId: m.documentId,
						deadline: m.deadline,
						sentAt: now
					};
				})
			)
			.onConflictDoNothing()
			.returning({
				accountId: reminderSent.accountId,
				documentId: reminderSent.documentId,
				deadline: reminderSent.deadline
			});
		const got = new Set(
			rows.map((r) => `${r.accountId}|${r.documentId}|${r.deadline.toISOString()}`)
		);
		for (const p of reminders) {
			const m = p.mark as { accountId: string; documentId: string; deadline: Date };
			if (got.has(`${m.accountId}|${m.documentId}|${m.deadline.toISOString()}`)) won.add(p);
		}
	}
	return parts.filter((p) => won.has(p));
}

/** Gives the marks back, so the next run tries again. */
async function release(db: Db, parts: Part[]): Promise<void> {
	const ids = parts.flatMap((p) => (p.mark.t === 'notice' ? [p.mark.id] : []));
	if (ids.length > 0)
		await db.update(notice).set({ emailedAt: null }).where(inArray(notice.id, ids));
	for (const p of parts) {
		if (p.mark.t !== 'reminder') continue;
		await db
			.delete(reminderSent)
			.where(
				and(
					eq(reminderSent.accountId, p.mark.accountId),
					eq(reminderSent.documentId, p.mark.documentId),
					eq(reminderSent.deadline, p.mark.deadline)
				)
			);
	}
}

/**
 * What makes one email the same email in a run that is tried again: the notices and reminders in it, as a hash.
 * A fixed 71 characters, and no address or words (the email service keeps it for 24 hours).
 */
function keyOf(parts: Part[]): string {
	const marks = parts
		.map((p) =>
			p.mark.t === 'notice'
				? `notice:${p.mark.id}:${p.item.about}`
				: `reminder:${p.mark.accountId}:${p.mark.documentId}:${p.mark.deadline.toISOString()}`
		)
		.sort();
	return `kairan-${createHash('sha256').update(marks.join('\n')).digest('hex')}`;
}

/** Sends each person one email for everything they have had no time to pick up. */
async function deliver(
	db: Db,
	mailer: Mailer,
	now: Date,
	base: string,
	people: Candidate[]
): Promise<SweepResult> {
	const result = none();
	for (const p of people) {
		const won = await claim(db, now, p.parts);
		if (won.length === 0) continue;
		try {
			const mail = renderEmail(
				won.map((w) => w.item),
				base
			);
			await mailer.send({ to: p.to, ...mail, key: keyOf(won) }, now);
			result.sent += 1;
		} catch (error) {
			// Given back: the next run tries again. Nothing of the error is kept, it may repeat an address.
			await release(db, won);
			if (error instanceof MailRefused) {
				result.refused = error.message;
				return result;
			}
			result.failed += 1;
		}
	}
	return result;
}

/** Joins what two searches found, one candidate for each person. */
function byPerson(...lists: Map<string, Candidate>[]): Candidate[] {
	const out = new Map<string, Candidate>();
	for (const list of lists)
		for (const [id, c] of list) {
			const have = out.get(id);
			if (have) have.parts.push(...c.parts);
			else out.set(id, { to: c.to, parts: [...c.parts] });
		}
	return [...out.values()];
}

/** The notices that wait for a person and that nobody picked up, as candidates for an email. */
async function noticeCandidates(db: Db, now: Date): Promise<Map<string, Candidate>> {
	// A notice moved to the daily summary waits for it; after it, the windows count from then.
	const since = sql<Date>`coalesce(${notice.summarisedAt}, ${notice.createdAt})`;
	const rows = await db
		.select({
			id: notice.id,
			accountId: notice.accountId,
			documentId: notice.documentId,
			kind: notice.kind,
			deadline: notice.deadline,
			submissionId: notice.submissionId,
			who: event.actorLabel,
			agentName: event.agentName,
			title: document.title,
			to: account.email
		})
		.from(notice)
		.innerJoin(event, eq(event.id, notice.eventId))
		.innerJoin(document, eq(document.id, notice.documentId))
		.innerJoin(account, eq(account.id, notice.accountId))
		.leftJoin(
			noticeSetting,
			and(eq(noticeSetting.accountId, notice.accountId), eq(noticeSetting.kind, notice.kind))
		)
		.where(
			and(
				eq(notice.needsYou, true),
				isNull(notice.emailedAt),
				isNull(notice.pickedUpAt),
				isNull(notice.readAt),
				or(eq(notice.live, true), isNotNull(notice.summarisedAt)),
				lte(since, new Date(now.getTime() - PICKUP_MINUTES * MINUTE)),
				gt(since, new Date(now.getTime() - EMAIL_WINDOW_HOURS * 60 * MINUTE)),
				isNull(account.deletedAt),
				sql`${account.email} <> ''`,
				// No setting is the default, which is on; "needs your answer" and the owner's sign-off are on
				// whatever was saved.
				or(
					isNull(noticeSetting.email),
					eq(noticeSetting.email, true),
					inArray(notice.kind, ['needs_answer', 'owner_decision'])
				)
			)
		)
		.orderBy(asc(notice.id));
	const out = new Map<string, Candidate>();
	if (rows.length === 0) return out;

	const readers = await readersOf(
		db,
		rows.map((r) => r.documentId)
	);
	// Whether it still needs the person is the notice list's own rule, asked once for each person in the run
	// (a run is small: a few people, a few notices each).
	const mine = new Map<string, typeof rows>();
	for (const r of rows) mine.set(r.accountId, [...(mine.get(r.accountId) ?? []), r]);
	const waiting = new Set<number>();
	for (const [accountId, theirs] of mine)
		for (const id of await stillWaiting(db, accountId, theirs, now)) waiting.add(id);

	for (const r of rows) {
		if (!readers.get(r.documentId)?.has(r.accountId)) continue;
		if (!waiting.has(r.id)) continue;
		const c = out.get(r.accountId) ?? { to: r.to, parts: [] };
		c.parts.push({
			item: {
				about: r.kind as EmailItem['about'],
				who: r.who,
				agentName: r.agentName,
				documentId: r.documentId,
				title: r.title,
				deadline: r.deadline
			},
			mark: { t: 'notice', id: r.id }
		});
		out.set(r.accountId, c);
	}
	return out;
}

/** Everyone asked who has not answered, with a deadline less than 6 hours away. */
async function reminderCandidates(db: Db, now: Date): Promise<Map<string, Candidate>> {
	const rows = await db
		.select({
			accountId: submissionAnswer.accountId,
			documentId: submission.documentId,
			deadline: submission.deadline,
			title: document.title,
			to: account.email,
			who: membership.label
		})
		.from(submissionAnswer)
		.innerJoin(submission, eq(submission.id, submissionAnswer.submissionId))
		.innerJoin(document, eq(document.id, submission.documentId))
		.innerJoin(account, eq(account.id, submissionAnswer.accountId))
		.leftJoin(
			membership,
			and(
				eq(membership.organizationId, submission.organizationId),
				eq(membership.accountId, submission.accountId)
			)
		)
		.where(
			and(
				eq(submission.status, 'waiting'),
				isNull(submissionAnswer.answer),
				eq(submissionAnswer.leftOut, false),
				gt(submission.deadline, now),
				lte(submission.deadline, new Date(now.getTime() + REMINDER_HOURS * 60 * MINUTE)),
				isNull(account.deletedAt),
				sql`${account.email} <> ''`,
				notExists(
					db
						.select({ one: sql`1` })
						.from(reminderSent)
						.where(
							and(
								eq(reminderSent.accountId, submissionAnswer.accountId),
								eq(reminderSent.documentId, submission.documentId),
								eq(reminderSent.deadline, submission.deadline)
							)
						)
				)
			)
		)
		.orderBy(asc(submission.deadline), asc(submission.id));
	const out = new Map<string, Candidate>();
	if (rows.length === 0) return out;

	const readers = await readersOf(
		db,
		rows.map((r) => r.documentId)
	);
	// One for each person, document and deadline, whoever's change it is about.
	const seen = new Set<string>();
	for (const r of rows) {
		const key = `${r.accountId}|${r.documentId}|${r.deadline!.toISOString()}`;
		if (seen.has(key) || !readers.get(r.documentId)?.has(r.accountId)) continue;
		seen.add(key);
		const c = out.get(r.accountId) ?? { to: r.to, parts: [] };
		c.parts.push({
			item: {
				about: 'reminder',
				who: r.who ?? 'Someone',
				documentId: r.documentId,
				title: r.title,
				deadline: r.deadline
			},
			mark: {
				t: 'reminder',
				accountId: r.accountId,
				documentId: r.documentId,
				deadline: r.deadline!
			}
		});
		out.set(r.accountId, c);
	}
	return out;
}

type Options = { base?: string };

/** TSK-6B9F1C: email what needs a person and nobody has picked up. */
export async function emailSweep(db: Db, now: Date, mailer: Mailer, { base = '' }: Options = {}) {
	return deliver(db, mailer, now, base, byPerson(await noticeCandidates(db, now)));
}

/** TSK-7FA0DF: remind everyone asked who has not answered, 6 hours before the deadline. */
export async function reminderSweep(
	db: Db,
	now: Date,
	mailer: Mailer,
	{ base = '' }: Options = {}
) {
	return deliver(db, mailer, now, base, byPerson(await reminderCandidates(db, now)));
}

/**
 * What a scheduled run sends: the notices and the reminders together, so a person gets one email for the run
 * and not one for each kind.
 */
export async function emailRun(db: Db, now: Date, mailer: Mailer, { base = '' }: Options = {}) {
	const notices = await noticeCandidates(db, now);
	const reminders = await reminderCandidates(db, now);
	return deliver(db, mailer, now, base, byPerson(notices, reminders));
}
