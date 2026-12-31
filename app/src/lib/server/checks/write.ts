/**
 * What the clash checker leaves behind (ADR-0005, ADR-0008, ADR-0032): its findings, the clashes it found
 * with both sides, the people asked, and the suggestions, all written in ONE `record()` call together with
 * their events and with the waiting line's entry marked done, so nothing is ever half written. Every event
 * is signed with the checker's own label, never a person's. Nothing here touches a section, a submission or
 * an answer: the checker only advises.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { checkerName, type Checker } from '#lib/clashes.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import {
	checkEntry,
	finding,
	foundClash,
	foundClashSide,
	submission,
	submissionStep,
	suggestion
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import {
	CHANGE_CHECKED,
	CLASH_ASKED,
	CLASH_FOUND,
	SUGGESTION_OFFERED
} from '#lib/server/rounds/events.ts';
import { lockDocument } from '#lib/server/editor/rewrite.ts';
import type { Change } from '../mediator/mediator.ts';
import { stepsMatch } from './input.ts';
import type { CheckEntry } from './line.ts';

/** The change was revised or went back while the checker worked: nothing is written for it. */
export class Gone extends Error {}
/** Another worker took the entry over (its time ran out): this one leaves it alone. */
export class Lost extends Error {}
/** The change went official while the checker worked: the entry is read again, as an official change. */
export class Requeue extends Error {}

export type Outcome = {
	checker: Checker;
	model: string;
	/** What THIS run's calls used, not a total: it is added to what the entry already carries (ADR-0040). */
	tokensIn: number;
	tokensOut: number;
	ms: number;
	misquoted: number | null;
	now: Date;
};

/** A token count raised by `n` in the database itself, so what another worker added meanwhile is never overwritten. */
const plus = (column: typeof checkEntry.tokensIn | typeof checkEntry.tokensOut, n: number) =>
	sql`least(${column}::bigint + ${n}, 2000000000)`;

/** The columns that add a run's tokens to the entry's own. */
export const addedTokens = (tokensIn: number, tokensOut: number) => ({
	tokensIn: plus(checkEntry.tokensIn, tokensIn),
	tokensOut: plus(checkEntry.tokensOut, tokensOut)
});

/** Adds tokens a call spent to the entry whoever holds it now (this worker lost it): the limits count them. */
export async function addTokens(
	db: Db,
	entryId: string,
	tokensIn: number,
	tokensOut: number
): Promise<void> {
	if (!(tokensIn > 0) && !(tokensOut > 0)) return;
	await db
		.update(checkEntry)
		.set(addedTokens(tokensIn, tokensOut))
		.where(eq(checkEntry.id, entryId));
}

/** The entry's `taken_until`, which is how a worker proves the entry is still its own. */
export type Lease = { entry: CheckEntry; lease: Date };

/** Marks the entry done. Throws `Lost` when it is no longer this worker's. */
async function finish(tx: Db, { entry, lease }: Lease, o: Outcome | null, now: Date) {
	const done = await tx
		.update(checkEntry)
		.set({
			status: 'done',
			changes: null,
			error: null,
			finishedAt: now,
			...(o
				? {
						checker: o.checker,
						model: o.model,
						...addedTokens(o.tokensIn, o.tokensOut),
						ms: o.ms,
						misquoted: o.misquoted
					}
				: {
						checker: null,
						// What a call cost stays with whoever paid it: an entry with tokens keeps its payer.
						paidBy: sql`case when ${checkEntry.tokensIn} + ${checkEntry.tokensOut} > 0 then ${checkEntry.paidBy} end`
					})
		})
		.where(
			and(
				eq(checkEntry.id, entry.id),
				eq(checkEntry.status, 'taken'),
				eq(checkEntry.takenUntil, lease)
			)
		)
		.returning({ id: checkEntry.id });
	if (done.length === 0) throw new Lost();
}

/** Holds the entry for longer, only while it is still this worker's. Throws `Lost` when it is not. */
export async function renewLease(db: Db, l: Lease, until: Date): Promise<void> {
	const held = await db
		.update(checkEntry)
		.set({ takenUntil: until })
		.where(
			and(
				eq(checkEntry.id, l.entry.id),
				eq(checkEntry.status, 'taken'),
				eq(checkEntry.takenUntil, l.lease)
			)
		)
		.returning({ id: checkEntry.id });
	if (held.length === 0) throw new Lost();
	l.lease = until;
}

/** Finished without a call or a result: the change moved on, or the job had nothing to do. */
/** `paid`: a call already made keeps its checker, model and tokens, so the pace count and the cost stay right. */
export async function finishQuietly(
	db: Db,
	l: Lease,
	now: Date,
	paid: Outcome | null = null
): Promise<void> {
	try {
		await finish(db, l, paid, now);
	} catch (error) {
		if (!(error instanceof Lost)) throw error;
		// Another worker has the entry: what this call cost is still added to it.
		if (paid) await addTokens(db, l.entry.id, paid.tokensIn, paid.tokensOut);
	}
}

export type Side = { accountId: string | null; label: string };

export type ClashToWrite = {
	sectionId: string;
	text: string;
	quote: string;
	otherSubmissionId: string | null;
	otherSectionId: string;
	otherText: string;
	otherQuote: string;
	why: string;
	/** The change's author; for a direct change, its line's last editor. Null: nobody is left. */
	changeSide: string | null;
	/** The other change's author, or an official line's last editor; null when nobody is left. */
	otherSide: string | null;
	/** Why the other change was made; null for an official line, which has no reason. */
	otherReason: string | null;
	/** Why this change was made. */
	reason: string;
};

export type SuggestionToWrite = {
	kind: 'wording' | 'combined' | 'pass';
	submissionId: string | null;
	sectionId: string | null;
	foundClashId?: string | null;
	seen: string | null;
	baseVersion: number | null;
	/** The words the suggestion replaces, for the record. */
	was: string | null;
	text: string;
};

export type Ctx = {
	documentId: string;
	organizationId: string;
	now: Date;
	checker: Checker;
	practice: boolean;
};

const signed = (c: Ctx) => checkerName(c.checker);

const suggestionRows = (c: Ctx, s: SuggestionToWrite[]) =>
	s.map((x) => ({
		kind: x.kind,
		documentId: c.documentId,
		submissionId: x.submissionId,
		sectionId: x.sectionId,
		foundClashId: x.foundClashId ?? null,
		seen: x.seen,
		baseVersion: x.baseVersion,
		text: x.text,
		practice: c.practice,
		state: 'offered' as const,
		at: c.now
	}));

const offered = (c: Ctx, x: SuggestionToWrite): NewEvent => ({
	documentId: c.documentId,
	organizationId: c.organizationId,
	submissionId: x.submissionId,
	sectionId: x.sectionId,
	type: SUGGESTION_OFFERED,
	actorLabel: signed(c),
	viaAgent: false,
	at: c.now,
	before: x.was,
	after: x.text
});

/**
 * One finished check. `labels`: the checker's label for each own step (a place in the change and a label);
 * `clashes` the pairs it found; `suggestions` its wording suggestions. Everything or nothing.
 */
export async function writeCheck(
	db: Db,
	l: Lease,
	w: {
		submission: { id: string; revision: number; status: string } | null;
		/** The steps the checker was given, to be matched with the change's steps as they stand. */
		own: Change[];
		ctx: Ctx;
		outcome: Outcome;
		labels: { sectionId: string; label: 'contradiction' | 'wording' | 'addition' }[];
		clashes: ClashToWrite[];
		suggestions: SuggestionToWrite[];
		/** For each person asked, in the order of the clashes: whose words, and what they will be told. */
		asked: (c: ClashToWrite) => Asked[];
	}
): Promise<void> {
	const { ctx, submission: change } = w;
	const events: NewEvent[] = [
		{
			documentId: ctx.documentId,
			organizationId: ctx.organizationId,
			submissionId: change?.id ?? null,
			type: CHANGE_CHECKED,
			actorLabel: signed(ctx),
			viaAgent: false,
			at: ctx.now,
			after: ctx.checker
		}
	];
	await record(
		db,
		() => events,
		async (tx) => {
			// The change must still be what the checker read, and it is held still while this is written.
			// The document first, then the change: the order the rounds take their locks in, so a clash found
			// now is on record before a round decides whether the change goes on.
			await lockDocument(tx, ctx.documentId);
			// A direct change was never submitted. One whose round made it official meanwhile still opens
			// its clash (ADR-0008): only a new revision, or one sent back, is no longer what was read.
			if (change) {
				const [now] = await tx
					.select({ revision: submission.revision, status: submission.status })
					.from(submission)
					.where(eq(submission.id, change.id))
					.for('update');
				if (!now || now.revision !== change.revision || now.status === 'back') throw new Gone();
				// It went official since it was read: it is read again as an official change, no try used.
				if (now.status !== change.status) throw new Requeue();
				// Taking a step out of a change keeps its revision: the steps must still be the ones read.
				if (now.status === 'waiting') {
					const rows = await tx
						.select({
							kind: submissionStep.kind,
							sectionId: submissionStep.sectionId,
							afterId: submissionStep.afterId,
							after: submissionStep.after
						})
						.from(submissionStep)
						.where(eq(submissionStep.submissionId, change.id))
						.orderBy(asc(submissionStep.place));
					if (!stepsMatch(w.own, rows)) throw new Gone();
				}
			}
			// The other side's waiting change may have gone official or back since it was read: the id it was
			// found under was made up for a step that has since been given a real one. Read again, no try used.
			const named = [
				...new Set(w.clashes.flatMap((c) => (c.otherSubmissionId ? [c.otherSubmissionId] : [])))
			];
			if (named.length > 0) {
				const now = await tx
					.select({ id: submission.id, status: submission.status })
					.from(submission)
					.where(inArray(submission.id, named))
					.for('update');
				if (now.length !== named.length || now.some((x) => x.status !== 'waiting'))
					throw new Requeue();
			}
			await finish(tx, l, w.outcome, ctx.now);
			if (w.labels.length > 0) {
				await tx.insert(finding).values(
					w.labels.map((x) => ({
						checkId: l.entry.id,
						documentId: ctx.documentId,
						submissionId: change?.id ?? null,
						sectionId: x.sectionId,
						label: x.label,
						practice: ctx.practice,
						at: ctx.now
					}))
				);
			}
			for (const c of w.clashes) {
				const [made] = await tx
					.insert(foundClash)
					.values({
						documentId: ctx.documentId,
						organizationId: ctx.organizationId,
						checkId: l.entry.id,
						submissionId: change?.id ?? null,
						revision: change?.revision ?? null,
						sectionId: c.sectionId,
						text: c.text,
						quote: c.quote,
						otherSubmissionId: c.otherSubmissionId,
						otherSectionId: c.otherSectionId,
						otherText: c.otherText,
						otherQuote: c.otherQuote,
						why: c.why,
						practice: ctx.practice,
						status: 'open'
					})
					.returning({ id: foundClash.id });
				if (!made) throw new Error('The clash was not stored.');
				// Both sides, always: the other may be nobody.
				await tx.insert(foundClashSide).values([
					{ clashId: made.id, accountId: c.changeSide, role: 'change' as const },
					{ clashId: made.id, accountId: c.otherSide, role: 'other' as const }
				]);
				events.push({
					documentId: ctx.documentId,
					organizationId: ctx.organizationId,
					submissionId: change?.id ?? null,
					sectionId: c.sectionId,
					type: CLASH_FOUND,
					actorLabel: signed(ctx),
					viaAgent: false,
					at: ctx.now,
					before: c.quote,
					after: c.otherQuote,
					reason: c.why
				});
				for (const a of w.asked(c)) {
					events.push({
						documentId: ctx.documentId,
						organizationId: ctx.organizationId,
						submissionId: a.submissionId,
						sectionId: a.sectionId,
						type: CLASH_ASKED,
						actorLabel: signed(ctx),
						viaAgent: false,
						at: ctx.now,
						// Three parts, never joined: their words, their reason, the checker's own reading.
						before: a.words,
						reason: a.reason,
						after: c.why
					});
				}
			}
			if (w.suggestions.length > 0) {
				await tx.insert(suggestion).values(suggestionRows(ctx, w.suggestions));
				events.push(...w.suggestions.map((s) => offered(ctx, s)));
			}
		}
	);
}

/** One message to one person: what the other side wrote, and why they did. */
export type Asked = {
	/** The asked person's change; null for the last editor of an official line. */
	submissionId: string | null;
	sectionId: string;
	words: string;
	reason: string | null;
};

/** The people a clash asks, each told of the other side. Pure. */
export function whoIsAsked(c: ClashToWrite, changeId: string | null): Asked[] {
	const out: Asked[] = [];
	// The change's author is told of the other side's words and, for another change, its reason.
	if (c.changeSide !== null)
		out.push({
			submissionId: changeId,
			sectionId: c.sectionId,
			words: c.otherText,
			reason: c.otherReason
		});
	if (c.otherSide !== null) {
		out.push({
			submissionId: c.otherSubmissionId,
			sectionId: c.otherSectionId,
			words: c.text,
			reason: c.reason
		});
	}
	return out;
}

/** A combine or a pass: its suggestions (if any), and the entry marked done, in one call. */
export async function writeSuggestions(
	db: Db,
	l: Lease,
	w: {
		ctx: Ctx;
		outcome: Outcome;
		suggestions: SuggestionToWrite[];
	}
): Promise<void> {
	if (w.suggestions.length === 0) {
		// Nothing to offer: nothing changed that a record could tell of. The entry is still finished.
		// Lost is left to the caller, which adds what the call cost to the entry.
		await finish(db, l, w.outcome, w.ctx.now);
		return;
	}
	await record(
		db,
		w.suggestions.map((s) => offered(w.ctx, s)),
		async (tx) => {
			await finish(tx, l, w.outcome, w.ctx.now);
			await tx.insert(suggestion).values(suggestionRows(w.ctx, w.suggestions));
		}
	);
}
