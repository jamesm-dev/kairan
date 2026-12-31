/**
 * A person's notices, read (TSK-4D2A02): the one list the Dashboard, every page's layout and `get_updates`
 * all read, so they can never disagree. Only documents the person can read NOW (archived ones too): lose
 * access and the notices about that document leave the list and the count at once. The notice holds no
 * document text; the words shown are the reason its writer gave, which the writer chose to share.
 *
 * Marking a notice read or picked up is bookkeeping, written here outside `record()` as sessions and
 * drafts are (ADR-0005): it changes nothing anyone else sees.
 */
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { noticeLine, noticeTitle, isKind, type NoticeKind } from '#lib/notices.ts';
import { documentIdsWith, permissionsOn } from '#lib/server/access/index.ts';
import { effectiveOwner } from '#lib/owners.ts';
import {
	agentToken,
	document,
	draft,
	event,
	foundClash,
	foundClashSide,
	freshnessAsk,
	membership,
	notice,
	organization,
	section,
	submission,
	submissionAnswer
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { CLASH_ASKED } from '#lib/server/rounds/events.ts';

/** Who the words of a clash the checker asks about came from: the other side of it, not the checker. */
export const OTHER_SIDE = 'The other side';

export type NoticeItem = {
	id: number;
	kind: NoticeKind;
	/** The heading: what happened, in plain words. */
	title: string;
	/** One line: who, through which key, and what. */
	line: string;
	/** The label of whoever did it. */
	who: string;
	/** The name of the key it was done through, when an assistant did it for them. */
	agentName: string | null;
	/** What the writer said, with their label; null when nothing was said. */
	why: { words: string; from: string } | null;
	deadline: Date | null;
	documentId: string;
	documentTitle: string;
	needsYou: boolean;
	/** Needs the person and still has not been dealt with. Always false for what does not need them. */
	stillWaits: boolean;
	unread: boolean;
	/** Already noted as shown to the person, so showing it again writes nothing. */
	pickedUp: boolean;
	/** The entry's own clock: not when the notice was written. */
	at: Date;
};

export type NoticeOptions = {
	/** Only notices after this one (its id): the marker `get_updates` moves. */
	after?: number;
	limit: number;
	/** For an assistant: what the person moved to the daily summary waits until it is summarised. */
	forAssistant?: boolean;
	/** Oldest first, for catching up from a marker; the default is newest first. */
	oldestFirst?: boolean;
	unreadOnly?: boolean;
	/** Work out whether each notice that needs the person still waits on them. Default true; a count does not need it. */
	withWaiting?: boolean;
	now?: Date;
};

export type NoticeList = {
	items: NoticeItem[];
	/** How many are unread, of all the person can see: not only those on this list. */
	unread: number;
	/** There were more than `limit`. */
	more: boolean;
};

const NONE: NoticeList = { items: [], unread: 0, more: false };

export async function noticesFor(
	db: Db,
	accountId: string,
	options: NoticeOptions
): Promise<NoticeList> {
	// What comes from a request is checked here, before it reaches a query.
	if (!Number.isFinite(options.limit)) throw new RangeError('limit must be a number');
	if (options.after !== undefined && !Number.isFinite(options.after))
		throw new RangeError('after must be a number');
	const limit = Math.max(1, Math.min(200, Math.floor(options.limit)));
	const after = options.after === undefined ? undefined : Math.max(0, Math.floor(options.after));
	const readable = await documentIdsWith(db, accountId, 'doc:read');
	if (readable.size === 0) return NONE;
	const mine = and(
		eq(notice.accountId, accountId),
		inArray(notice.documentId, [...readable]),
		// What waits for a daily summary is not for an assistant yet.
		options.forAssistant
			? or(eq(notice.live, true), sql`${notice.summarisedAt} is not null`)
			: undefined
	);
	const [{ n } = { n: 0 }] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(notice)
		.where(and(mine, isNull(notice.readAt)));
	const rows = await db
		.select({
			id: notice.id,
			kind: notice.kind,
			needsYou: notice.needsYou,
			submissionId: notice.submissionId,
			deadline: notice.deadline,
			at: notice.at,
			readAt: notice.readAt,
			pickedUpAt: notice.pickedUpAt,
			documentId: notice.documentId,
			documentTitle: document.title,
			who: event.actorLabel,
			agentName: event.agentName,
			reason: event.reason,
			type: event.type
		})
		.from(notice)
		.innerJoin(document, eq(document.id, notice.documentId))
		.innerJoin(event, eq(event.id, notice.eventId))
		.where(
			and(
				mine,
				after === undefined ? undefined : gt(notice.id, after),
				options.unreadOnly ? isNull(notice.readAt) : undefined
			)
		)
		.orderBy(options.oldestFirst ? asc(notice.id) : desc(notice.id))
		.limit(limit + 1);
	const page = rows.slice(0, limit);
	const said = await roundWriters(db, page);
	const waits =
		options.withWaiting === false
			? new Set<number>()
			: await stillWaiting(
					db,
					accountId,
					page.filter((r) => r.needsYou),
					options.now ?? new Date()
				);
	const items = page.map((r): NoticeItem => {
		const kind: NoticeKind = isKind(r.kind) ? r.kind : 'update';
		// A round asking the person went out under Kairan's name: the words and the writer are the change's.
		const from = said.get(r.id);
		const who = from?.who ?? r.who;
		const agentName = from ? from.agentName : r.agentName;
		const words = (from ? from.reason : r.reason)?.trim() ?? '';
		return {
			id: r.id,
			kind,
			title: noticeTitle(kind),
			line: noticeLine(kind, who, agentName),
			who,
			agentName,
			// A clash the checker asks about carries the other side's own reason, not the checker's words.
			why:
				words === '' ? null : { words, from: !from && r.type === CLASH_ASKED ? OTHER_SIDE : who },
			deadline: r.deadline,
			documentId: r.documentId,
			documentTitle: r.documentTitle,
			needsYou: r.needsYou,
			stillWaits: waits.has(r.id),
			unread: r.readAt === null,
			pickedUp: r.pickedUpAt !== null,
			at: r.at
		};
	});
	return { items, unread: n, more: rows.length > limit };
}

/**
 * For a notice that a round asks of the person: who sent the change in, and why. The entry the notice is
 * about is the round going out, which nobody wrote; what the person needs is the change's own words.
 * Never reads `evidence`: only the columns named here.
 */
async function roundWriters(
	db: Db,
	rows: { id: number; kind: string; submissionId: string | null }[]
): Promise<Map<number, { who: string; agentName: string | null; reason: string | null }>> {
	const asked = rows.filter((r) => r.kind === 'needs_answer' && r.submissionId);
	const out = new Map<number, { who: string; agentName: string | null; reason: string | null }>();
	if (asked.length === 0) return out;
	const entries = await db
		.select({
			submissionId: event.submissionId,
			who: event.actorLabel,
			agentName: event.agentName,
			reason: event.reason
		})
		.from(event)
		.where(
			and(
				inArray(event.submissionId, [...new Set(asked.map((r) => r.submissionId!))]),
				inArray(event.type, ['change.submitted', 'change.revised'])
			)
		)
		.orderBy(asc(event.id));
	// The last one wins: a revision says why it was revised.
	const last = new Map(entries.map((e) => [e.submissionId, e]));
	for (const r of asked) {
		const e = last.get(r.submissionId);
		if (e) out.set(r.id, { who: e.who, agentName: e.agentName, reason: e.reason });
	}
	return out;
}

type Needing = { id: number; kind: string; documentId: string; submissionId: string | null };

/**
 * Which of the notices that need the person still wait on them: asked of what is stored now. The one rule,
 * for the notice list and for the email sweep alike.
 */
export async function stillWaiting(
	db: Db,
	accountId: string,
	needing: Needing[],
	now: Date
): Promise<Set<number>> {
	const out = new Set<number>();
	if (needing.length === 0) return out;
	const ids = [...new Set(needing.flatMap((n) => (n.submissionId ? [n.submissionId] : [])))];
	const changes = new Map<
		string,
		{ status: string; deadline: Date | null; handled: boolean; ownerDue: boolean }
	>();
	const unanswered = new Set<string>();
	if (ids.length > 0) {
		for (const c of await db
			.select({
				id: submission.id,
				status: submission.status,
				deadline: submission.deadline,
				handledAt: submission.handledAt,
				ownerDueAt: submission.ownerDueAt
			})
			.from(submission)
			.where(inArray(submission.id, ids)))
			changes.set(c.id, {
				status: c.status,
				deadline: c.deadline,
				handled: c.handledAt !== null,
				ownerDue: c.ownerDueAt !== null
			});
		for (const a of await db
			.select({ submissionId: submissionAnswer.submissionId })
			.from(submissionAnswer)
			.where(
				and(
					inArray(submissionAnswer.submissionId, ids),
					eq(submissionAnswer.accountId, accountId),
					isNull(submissionAnswer.answer),
					eq(submissionAnswer.leftOut, false)
				)
			))
			unanswered.add(a.submissionId);
	}
	// A clash the checker found that this person has not answered, by document.
	const asked = new Set(
		(
			await db
				.select({ documentId: foundClash.documentId })
				.from(foundClashSide)
				.innerJoin(foundClash, eq(foundClash.id, foundClashSide.clashId))
				.where(
					and(
						eq(foundClashSide.accountId, accountId),
						isNull(foundClashSide.answer),
						eq(foundClash.status, 'open'),
						inArray(foundClash.documentId, [...new Set(needing.map((n) => n.documentId))])
					)
				)
		).map((r) => r.documentId)
	);
	// The sign-off notices still waiting need the document's owner as it stands now.
	const decidedBy = await ownersDeciding(
		db,
		accountId,
		needing.filter((n) => n.kind === 'owner_decision').map((n) => n.documentId)
	);
	const waitingOnOwner = await documentsWaitingOnOwner(
		db,
		needing.filter((n) => n.kind === 'owner_decision').map((n) => n.documentId)
	);
	const askedAbout = await openFreshAsks(
		db,
		accountId,
		needing.filter((n) => n.kind === 'fresh_check').map((n) => n.documentId)
	);
	for (const n of needing) {
		const change = n.submissionId ? changes.get(n.submissionId) : undefined;
		const back = !!change && change.status === 'back' && !change.handled;
		const waiting = !!change && change.status === 'waiting';
		let waits: boolean;
		switch (n.kind) {
			case 'needs_answer':
				waits =
					waiting &&
					unanswered.has(n.submissionId!) &&
					(change.deadline === null || change.deadline > now);
				break;
			case 'clash_with_yours':
				waits = asked.has(n.documentId) || waiting || back;
				break;
			case 'objected_to_yours':
				waits = waiting || back;
				break;
			// Some change on the document still waits for the owner (one notice stands for all of them), and this
			// person is still the one who decides for them.
			case 'owner_decision':
				waits = waitingOnOwner.has(n.documentId) && decidedBy.has(n.documentId);
				break;
			// The ask is open while the section has not been reviewed since.
			case 'fresh_check':
				waits = askedAbout.has(n.documentId);
				break;
			default:
				waits = back;
		}
		if (waits) out.add(n.id);
	}
	return out;
}

/**
 * Of these documents, those where this person is the one who decides for the owner now: the named owner while
 * they can still read it, else the team owner (ADR-0037 rule 6). Asked of what is stored now.
 */
async function ownersDeciding(
	db: Db,
	accountId: string,
	documentIds: string[]
): Promise<Set<string>> {
	const out = new Set<string>();
	const ids = [...new Set(documentIds)];
	if (ids.length === 0) return out;
	const rows = await db
		.select({
			id: document.id,
			ownerAccountId: document.ownerAccountId,
			signOff: document.signOff,
			teamOwnerId: organization.ownerAccountId
		})
		.from(document)
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(inArray(document.id, ids));
	for (const r of rows) {
		// Only the named owner's own reach is asked (one person, one document), not everyone's.
		const ownerCanRead =
			r.ownerAccountId !== null &&
			(await permissionsOn(db, r.ownerAccountId, r.id)).has('doc:read');
		const effective = effectiveOwner(
			{ ownerAccountId: r.ownerAccountId, signOff: r.signOff },
			ownerCanRead,
			r.teamOwnerId
		);
		if (effective?.accountId === accountId) out.add(r.id);
	}
	return out;
}

/** Of these documents, those with a change that is agreed and still waits for the owner's decision. */
async function documentsWaitingOnOwner(db: Db, documentIds: string[]): Promise<Set<string>> {
	const ids = [...new Set(documentIds)];
	if (ids.length === 0) return new Set();
	const rows = await db
		.selectDistinct({ documentId: submission.documentId })
		.from(submission)
		.where(
			and(
				inArray(submission.documentId, ids),
				eq(submission.status, 'waiting'),
				isNotNull(submission.ownerDueAt)
			)
		);
	return new Set(rows.map((r) => r.documentId));
}

/**
 * Of these documents, those with a freshness check of this person that is still open: some section they were
 * asked about has not been reviewed since (its `reviewed_at` is not after `asked_at`). A section that is gone
 * closes its ask.
 */
async function openFreshAsks(
	db: Db,
	accountId: string,
	documentIds: string[]
): Promise<Set<string>> {
	const ids = [...new Set(documentIds)];
	if (ids.length === 0) return new Set();
	const rows = await db
		.selectDistinct({ documentId: freshnessAsk.documentId })
		.from(freshnessAsk)
		.innerJoin(section, eq(section.id, freshnessAsk.sectionId))
		.where(
			and(
				eq(freshnessAsk.accountId, accountId),
				inArray(freshnessAsk.documentId, ids),
				lte(section.reviewedAt, freshnessAsk.askedAt)
			)
		);
	return new Set(rows.map((r) => r.documentId));
}

/** Marks the person's own notice read. False when it is not theirs (or does not exist): nothing changes. */
export async function markRead(
	db: Db,
	accountId: string,
	noticeId: number,
	now: Date
): Promise<{ documentId: string; readable: boolean } | null> {
	if (!Number.isSafeInteger(noticeId) || noticeId < 1) return null;
	const [row] = await db
		.select({ documentId: notice.documentId })
		.from(notice)
		.where(and(eq(notice.id, noticeId), eq(notice.accountId, accountId)));
	if (!row) return null;
	await db
		.update(notice)
		.set({ readAt: now })
		.where(and(eq(notice.id, noticeId), eq(notice.accountId, accountId), isNull(notice.readAt)));
	// Whether they can still open the document: they may have lost access since.
	const readable = (await documentIdsWith(db, accountId, 'doc:read')).has(row.documentId);
	return { documentId: row.documentId, readable };
}

/**
 * Marks these of the person's own notices read: what they have already been shown in another form. With
 * `documentId`, only those about that document: the rest of a row the person opened.
 */
export async function markManyRead(
	db: Db,
	accountId: string,
	noticeIds: number[],
	now: Date,
	documentId?: string
): Promise<void> {
	if (noticeIds.length === 0) return;
	await db
		.update(notice)
		.set({ readAt: now })
		.where(
			and(
				eq(notice.accountId, accountId),
				inArray(notice.id, noticeIds),
				isNull(notice.readAt),
				documentId === undefined ? undefined : eq(notice.documentId, documentId)
			)
		);
}

/** Notes that the person was shown these, so Kairan does not email what they have already seen. */
export async function markPickedUp(
	db: Db,
	accountId: string,
	noticeIds: number[],
	now: Date
): Promise<void> {
	if (noticeIds.length === 0) return;
	await db
		.update(notice)
		.set({ pickedUpAt: now })
		.where(
			and(eq(notice.accountId, accountId), inArray(notice.id, noticeIds), isNull(notice.pickedUpAt))
		);
}

/** A key's marker (get_updates): the last notice its assistant said it dealt with. Null for a key not this person's. */
export async function markerOf(db: Db, tokenId: string, accountId: string): Promise<number | null> {
	const [row] = await db
		.select({ marker: agentToken.marker })
		.from(agentToken)
		.where(and(eq(agentToken.id, tokenId), eq(agentToken.accountId, accountId)));
	return row ? row.marker : null;
}

/**
 * Moves a key's marker past `after`, the last notice its assistant says it has dealt with, and returns where it
 * now stands (null for a key not this person's). It only goes forward, only for that key, and never past the
 * newest notice there is: a number from nowhere must not hide the next ones. What the assistant says it has
 * dealt with is what it has told the person, so only then is it noted as picked up (and the 15-minute email
 * skipped): listing a notice is not delivering it. What an assistant may not see yet (the daily summary) is left
 * alone. Bookkeeping, outside `record()`.
 */
export async function moveMarker(
	db: Db,
	{
		tokenId,
		accountId,
		after,
		now
	}: { tokenId: string; accountId: string; after: number; now: Date }
): Promise<number | null> {
	const [{ newest } = { newest: 0 }] = await db
		.select({ newest: sql<number>`coalesce(max(${notice.id}), 0)::int` })
		.from(notice)
		.where(eq(notice.accountId, accountId));
	const upTo = Math.min(after, newest);
	const [row] = await db
		.update(agentToken)
		.set({ marker: sql`greatest(${agentToken.marker}, ${upTo})` })
		.where(and(eq(agentToken.id, tokenId), eq(agentToken.accountId, accountId)))
		.returning({ marker: agentToken.marker });
	if (!row) return null;
	await db
		.update(notice)
		.set({ pickedUpAt: now })
		.where(
			and(
				eq(notice.accountId, accountId),
				lte(notice.id, upTo),
				isNull(notice.pickedUpAt),
				or(eq(notice.live, true), sql`${notice.summarisedAt} is not null`)
			)
		);
	return row.marker;
}

/**
 * The documents this person works on: made, drafted, changed or answered something there. A subset of
 * what they can read; the Dashboard puts news about these first and the rest one tap away.
 */
export async function documentsWorkedOn(
	db: Db,
	accountId: string,
	/** Only these documents are asked about: the ones on the list being shown. */
	among: Iterable<string>
): Promise<Set<string>> {
	const ids = [...new Set(among)];
	if (ids.length === 0) return new Set();
	const entries = await db
		.selectDistinct({ id: event.documentId })
		.from(event)
		.innerJoin(document, eq(document.id, event.documentId))
		.innerJoin(
			membership,
			and(
				eq(membership.organizationId, document.organizationId),
				eq(membership.label, event.actorLabel),
				eq(membership.accountId, accountId)
			)
		)
		.where(inArray(event.documentId, ids));
	const drafts = await db
		.select({ id: draft.documentId })
		.from(draft)
		.where(and(eq(draft.accountId, accountId), inArray(draft.documentId, ids)));
	return new Set([...entries, ...drafts].flatMap((r) => (r.id ? [r.id] : [])));
}
