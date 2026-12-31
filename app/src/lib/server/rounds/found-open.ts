/**
 * The clashes the checker found that are open now (ADR-0020 rules 1 and 3, ADR-0032 rules 3 and 4): stored
 * as rows, but whether one is still open is worked out on every read, by `foundState`. It only reads, and
 * asks nothing about access: the callers have. Settling builds on the type below.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { foundState, quoteStands, type Answer, type Role } from '#lib/clashes.ts';
import {
	checkEntry,
	event,
	foundClash,
	foundClashSide,
	submission,
	submissionStep
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import type { Clash } from './clash.ts';
import type { Waiting } from './index.ts';

/** One side of an open found clash, as stored. `accountId` null: nobody can answer for it. */
export type OpenFoundSide = {
	id: string;
	accountId: string | null;
	role: Role;
	answer: Answer | null;
	reason: string | null;
	/** The other side's words as they stood when this side answered. */
	seen: string | null;
	answeredAt: Date | null;
};

/**
 * A found clash that is open now, with both texts as they stand now (not as the checker read them).
 * A side is a waiting change's step, or an official line; two official sides hold nothing, and both lines
 * show as unresolved.
 */
export type OpenFoundClash = {
	id: string;
	documentId: string;
	organizationId: string;
	checkId: string;
	/** The change: null for a direct change, which was never submitted. */
	submissionId: string | null;
	/** The revision the checker read; null with `submissionId`. */
	revision: number | null;
	/** The change's side is an official line: the change is official, or was direct. */
	changeOfficial: boolean;
	/**
	 * The change's step while it waits; the official section once it is official (for a step it added,
	 * the real section it became, not the made-up id its step had).
	 */
	sectionId: string;
	/** The change's words for that step now. */
	changeText: string;
	changeQuote: string;
	/** The other waiting or official change, or null for an official line that is no change's. */
	otherSubmissionId: string | null;
	/** The other side is an official line (a change of it that became official counts). */
	otherOfficial: boolean;
	/** The other change's step while it waits, or the official section (see `sectionId`). */
	otherSectionId: string;
	/** The other side's words now. */
	otherText: string;
	otherQuote: string;
	why: string;
	practice: boolean;
	sides: OpenFoundSide[];
};

type Judged = {
	stands: boolean;
	quote: boolean;
	official: boolean;
	sectionId: string;
	text: string;
};

/**
 * The found clashes of this document that are open: still `open` in the table, the change side still
 * stands (the change waits at the same revision, or it is official and its quote stands in its line), the
 * other quote still stands, and no same-step clash covers the pair. `waiting` and `sameStep` are what
 * `waitingOn` and `clashesOn` give for this document now.
 */
export async function openFoundClashes(
	db: Db,
	documentId: string,
	waiting: Waiting[],
	sameStep: Clash[]
): Promise<OpenFoundClash[]> {
	const rows = await db
		.select()
		.from(foundClash)
		.where(and(eq(foundClash.documentId, documentId), eq(foundClash.status, 'open')))
		.orderBy(asc(foundClash.id));
	if (rows.length === 0) return [];

	const changeIds = [
		...new Set(rows.flatMap((r) => [r.submissionId, r.otherSubmissionId]).filter((x) => x !== null))
	];
	const known = new Map<string, { status: string; revision: number }>(
		waiting.map((w) => [w.id, { status: w.status, revision: w.revision }])
	);
	const unknown = changeIds.filter((id) => !known.has(id));
	if (unknown.length > 0)
		for (const s of await db
			.select({ id: submission.id, status: submission.status, revision: submission.revision })
			.from(submission)
			.where(inArray(submission.id, unknown)))
			known.set(s.id, s);
	const waits = (id: string) => known.get(id)?.status === 'waiting';
	const official = (id: string) => known.get(id)?.status === 'agreed';

	const waitingIds = changeIds.filter(waits);
	const steps =
		waitingIds.length === 0
			? []
			: await db
					.select({
						submissionId: submissionStep.submissionId,
						sectionId: submissionStep.sectionId,
						before: submissionStep.before,
						after: submissionStep.after
					})
					.from(submissionStep)
					.where(inArray(submissionStep.submissionId, waitingIds));
	// The words a step stands for, as the checker was given them: what it makes, or what it takes out.
	const stepText = (submissionId: string, sectionId: string) => {
		const s = steps.find((x) => x.submissionId === submissionId && x.sectionId === sectionId);
		return s ? (s.after ?? s.before ?? '') : '';
	};
	const lines = new Map((await sectionsOf(db, documentId)).map((s) => [s.id, s.text]));
	// A step an official change took out is gone from the sections: its own entry says it was that change's,
	// and the words it took out are the ones the checker quoted. A direct change has no submission: its
	// entries are the ones written at the moment its check was queued (as `prepareCheck` finds additions).
	const removed = await db
		.select({ sectionId: event.sectionId, submissionId: event.submissionId, at: event.at })
		.from(event)
		.where(
			and(
				eq(event.documentId, documentId),
				eq(event.type, 'section.removed'),
				// Only the steps the clashes name.
				inArray(event.sectionId, [...new Set(rows.flatMap((r) => [r.sectionId, r.otherSectionId]))])
			)
		);
	const direct = rows.filter((r) => r.submissionId === null).map((r) => r.checkId);
	const queuedAt = new Map(
		direct.length === 0
			? []
			: (
					await db
						.select({ id: checkEntry.id, at: checkEntry.enqueuedAt })
						.from(checkEntry)
						.where(inArray(checkEntry.id, direct))
				).map((c) => [c.id, c.at])
	);

	/**
	 * An official line, found by its id (a step an official change added had its made-up id replaced by the
	 * section's own when it became official). Gone, it still stands when the change's own entry says it took
	 * the line out: `queued` is the moment of a direct change's check.
	 */
	const line = (
		submissionId: string | null,
		sectionId: string,
		storedText: string,
		quote: string,
		queued: Date | null = null
	): Judged => {
		const text = lines.get(sectionId);
		if (text !== undefined)
			return { stands: true, quote: quoteStands(text, quote), official: true, sectionId, text };
		const took = removed.some(
			(e) =>
				e.sectionId === sectionId &&
				(submissionId !== null
					? e.submissionId === submissionId
					: queued !== null && e.submissionId === null && e.at.getTime() === queued.getTime())
		);
		return {
			stands: true,
			quote: took && quoteStands(storedText, quote),
			official: true,
			sectionId,
			text: took ? storedText : ''
		};
	};

	const judged = rows.flatMap((r) => {
		let change: Judged;
		if (r.submissionId === null)
			change = line(null, r.sectionId, r.text, r.quote, queuedAt.get(r.checkId) ?? null);
		else if (waits(r.submissionId)) {
			const text = stepText(r.submissionId, r.sectionId);
			change = {
				stands: known.get(r.submissionId)!.revision === r.revision,
				quote: quoteStands(text, r.quote),
				official: false,
				sectionId: r.sectionId,
				text
			};
		} else if (official(r.submissionId)) {
			change = line(r.submissionId, r.sectionId, r.text, r.quote);
			// About one version of the change: another is another matter, once official too.
			change.stands = known.get(r.submissionId)!.revision === r.revision;
		} else return [];
		let other: Judged;
		if (r.otherSubmissionId === null)
			other = line(null, r.otherSectionId, r.otherText, r.otherQuote);
		else if (waits(r.otherSubmissionId)) {
			const text = stepText(r.otherSubmissionId, r.otherSectionId);
			other = {
				stands: true,
				quote: quoteStands(text, r.otherQuote),
				official: false,
				sectionId: r.otherSectionId,
				text
			};
		} else if (official(r.otherSubmissionId))
			other = line(r.otherSubmissionId, r.otherSectionId, r.otherText, r.otherQuote);
		else return [];
		// A same-step clash between these two changes' versions of one step already asks about it.
		const coveredBySameStep =
			r.sectionId === r.otherSectionId &&
			r.submissionId !== null &&
			r.otherSubmissionId !== null &&
			sameStep.some(
				(c) =>
					c.sectionId === r.sectionId &&
					c.sides.some((s) => s.change.id === r.submissionId) &&
					c.sides.some((s) => s.change.id === r.otherSubmissionId)
			);
		const state = foundState({
			status: r.status,
			changeStands: change.stands,
			changeQuoteStands: change.quote,
			otherQuoteStands: other.quote,
			coveredBySameStep
		});
		return state === 'open' ? [{ row: r, change, other }] : [];
	});
	if (judged.length === 0) return [];

	const sides = await db
		.select()
		.from(foundClashSide)
		.where(
			inArray(
				foundClashSide.clashId,
				judged.map((j) => j.row.id)
			)
		)
		.orderBy(asc(foundClashSide.id));
	return judged.map(({ row, change, other }) => ({
		id: row.id,
		documentId: row.documentId,
		organizationId: row.organizationId,
		checkId: row.checkId,
		submissionId: row.submissionId,
		revision: row.revision,
		changeOfficial: change.official,
		sectionId: change.sectionId,
		changeText: change.text,
		changeQuote: row.quote,
		otherSubmissionId: row.otherSubmissionId,
		otherOfficial: other.official,
		otherSectionId: other.sectionId,
		otherText: other.text,
		otherQuote: row.otherQuote,
		why: row.why,
		practice: row.practice,
		sides: sides
			.filter((s) => s.clashId === row.id)
			.map((s) => ({
				id: s.id,
				accountId: s.accountId,
				role: s.role,
				answer: s.answer,
				reason: s.reason,
				seen: s.seen,
				answeredAt: s.answeredAt
			}))
	}));
}
