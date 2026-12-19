/**
 * The person's own words, as the proof that they decided (ADR-0009, TSK-7162F8, TSK-AD356A). An assistant
 * answers for a person only when the person has said so, and what they said goes into the record for them
 * alone. Words that are not theirs are refused: anything an assistant may have read in the document, in a
 * change's reason or text, in another person's words, or in a notice is no proof of what this person said.
 *
 * Only text this person may be shown NOW is compared, and every read is bounded, so the check neither grows
 * with the record (documents/history.ts: a page must never get slower with it) nor can be used to find out
 * words the person may not see: a hidden text is simply not compared, and the answer is the same whether or
 * not it matches. Never a whole `event` row, whose `evidence` is for its own person.
 */
import { and, asc, desc, eq, inArray, isNotNull, notInArray, or, sql } from 'drizzle-orm';
import { KINDS, noticeLine, noticeTitle } from '#lib/notices.ts';
import { documentIdsWith, listDocumentsFor } from '#lib/server/access/index.ts';
import { event, section, submission, submissionAnswer } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { LINE_TYPES } from '#lib/server/documents/line.ts';
import { noticesFor } from '#lib/server/notices/read.ts';
import { CHANGE_AGREED, CHANGE_BACK, QUIET_EVENTS } from '#lib/server/rounds/events.ts';
import { ownerDecisions } from '#lib/server/rounds/owner-decisions.ts';
import { documentPending, waitingFor } from '#lib/server/rounds/pending.ts';
import { sectionsOf } from '#lib/server/editor/sections.ts';
import { NOT_FOUND } from '#lib/server/team/index.ts';

export const MIN_EVIDENCE = 10;
export const MAX_EVIDENCE = 1000;
/** A text this short could sit inside anything: only longer words are looked for inside the evidence. */
const SHORTEST_QUOTED = 20;
/** The newest reasons looked at, of the document asked about and of the person's own notices. */
const MOST_REASONS = 200;
/** Official lines looked at across the documents the person reads: they grow with the documents, not the record. */
const MOST_LINES = 5_000;
/** What a call may be told to look at, so a test can make a team "over the limit" cheaply. */
export type Limits = { lines?: number };
/** Documents with something waiting that are looked into: as get_pending's. */
const MOST_WAITING = 20;

export const NO_EVIDENCE = `Say what the person told you, in their own words (at least ${MIN_EVIDENCE} characters), as the evidence. Ask them if they have not said.`;
export const NOT_THEIR_WORDS =
	'That is not the person’s own words: it is in the document, in a change, in what someone else wrote, or in a notice. Ask the person, and pass on what they say.';

/** Words made comparable: lower case, letters and digits only, one space between words. */
export const plain = (value: string) =>
	value
		.normalize('NFKC')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

/** Every notice wording a person may have received: titles and the one-line form, with no names. */
function noticeWords(): string[] {
	return KINDS.flatMap((kind) => [noticeTitle(kind), noticeLine(kind, '')]);
}

/** Every piece of text in something a page or tool shows: strings, and a diff line's pieces as one. */
function wordsIn(value: unknown, into: string[], depth = 0): void {
	if (depth > 12 || value === null || value === undefined) return;
	if (typeof value === 'string') {
		if (value !== '') into.push(value);
		return;
	}
	if (typeof value !== 'object' || value instanceof Date) return;
	const pieces = (value as { pieces?: unknown }).pieces;
	if (Array.isArray(pieces))
		into.push(
			pieces
				.map((p) => {
					const text = (p as { text?: unknown } | null)?.text;
					return typeof text === 'string' ? text : '';
				})
				.join('')
		);
	for (const v of Object.values(value)) wordsIn(v, into, depth + 1);
}

/**
 * The words an assistant of this person may have read, and no others: what get_pending and read_document
 * show (the same `documentPending` the pages use, bounded as they are), the lines and titles of the
 * documents they can read, the newest reasons and settled objections on the document asked about, as History and
 * its lines' records show them, and what their own notices say. A suggestion only its author sees, a wording pass, and the entries that carry them are NOT here.
 */
export async function wordsShownTo(
	db: Db,
	accountId: string,
	documentId: string,
	readable: ReadonlySet<string>,
	now: Date,
	limits: Limits = {}
): Promise<string[]> {
	const into: string[] = [];
	const waiting = await waitingFor(db, accountId, now);
	const open = new Set([documentId]);
	for (const d of [...waiting.answer, ...waiting.settle, ...waiting.back]) {
		if (open.size > MOST_WAITING) break;
		open.add(d.id);
	}
	// Changes that wait for this person as the owner: get_pending shows them, so they are compared too.
	for (const d of await ownerDecisions(db, accountId)) open.add(d.id);
	for (const id of [...open].sort()) {
		const pending = await documentPending(db, accountId, id, { now });
		wordsIn(pending, into);
	}
	for (const d of await listDocumentsFor(db, accountId)) wordsIn(d.title, into);
	const ids = [...readable];
	// The official lines. The document asked about is read in full, always: it is one document's worth. Then
	// those with something waiting, then the rest, until the limit; they grow with the documents, not the record.
	const target = await sectionsOf(db, documentId);
	for (const l of target) into.push(l.text);
	let room = Math.max(0, (limits.lines ?? MOST_LINES) - target.length);
	const lines = async (where: ReturnType<typeof inArray>) => {
		if (room === 0) return;
		const rows = await db
			.select({ text: section.text })
			.from(section)
			.where(where)
			.orderBy(asc(section.documentId), asc(section.id))
			.limit(room);
		for (const l of rows) into.push(l.text);
		room -= rows.length;
	};
	// Only documents the person can read, whatever `waitingFor` lists.
	const waitingIds = [...open].filter((id) => id !== documentId && readable.has(id));
	if (waitingIds.length > 0) await lines(inArray(section.documentId, waitingIds));
	const others = ids.filter((id) => id !== documentId && !open.has(id));
	if (others.length > 0) await lines(inArray(section.documentId, others));
	// Reasons, as History and a line's record (`get_decision_record` too) show them to every reader: the words
	// people gave on this document, newest first. History leaves out QUIET_EVENTS, and a line's record shows some
	// of them again, those on a line, such as the checker's explanation of a clash it found. Any other quiet
	// entry nobody is shown: what of it a person sees, Pending shows, and that is read above.
	for (const e of await db
		.select({ reason: event.reason })
		.from(event)
		.where(
			and(
				eq(event.documentId, documentId),
				or(
					notInArray(event.type, QUIET_EVENTS),
					and(inArray(event.type, LINE_TYPES), isNotNull(event.sectionId))
				)
			)
		)
		.orderBy(desc(event.id))
		.limit(MOST_REASONS))
		wordsIn(e.reason, into);
	// Objections, as History and a line's record show them once the change is settled: everyone sees why.
	// The newest settled changes only, so the check never grows with the record.
	const settled = db
		.select({ id: event.submissionId })
		.from(event)
		.where(and(eq(event.documentId, documentId), inArray(event.type, [CHANGE_AGREED, CHANGE_BACK])))
		.orderBy(desc(event.id))
		.limit(MOST_REASONS);
	for (const a of await db
		.select({ reason: submissionAnswer.reason })
		.from(submissionAnswer)
		.innerJoin(submission, eq(submission.id, submissionAnswer.submissionId))
		.where(
			and(
				eq(submission.documentId, documentId),
				eq(submissionAnswer.answer, 'object'),
				inArray(submissionAnswer.submissionId, settled)
			)
		)
		.orderBy(sql`${submissionAnswer.answeredAt} desc nulls last`)
		.limit(MOST_REASONS))
		wordsIn(a.reason, into);
	// And what the person's notices say, as their list builds them: a round's notice shows the change's own
	// reason. Only the words someone wrote: the notices' own wording is compared apart (noticeWords).
	const listed = await noticesFor(db, accountId, { limit: MOST_REASONS, withWaiting: false, now });
	for (const n of listed.items) wordsIn(n.why?.words ?? null, into);
	return into;
}

/**
 * Null when the words may stand as the person's own; else the plain words to send back. `NOT_FOUND` first for
 * anyone who cannot read the document, so that an outsider is told what a missing document is told.
 */
export async function checkEvidence(
	db: Db,
	accountId: string,
	documentId: string,
	words: unknown,
	now: Date,
	limits: Limits = {}
): Promise<string | null> {
	const readable = await documentIdsWith(db, accountId, 'doc:read');
	if (!readable.has(String(documentId).toLowerCase())) return NOT_FOUND;
	const said = typeof words === 'string' ? words.trim() : '';
	const own = plain(said);
	if (said.length < MIN_EVIDENCE || own.length < MIN_EVIDENCE) return NO_EVIDENCE;
	if (said.length > MAX_EVIDENCE) return `Keep the evidence under ${MAX_EVIDENCE} characters.`;

	// The generic wording of notices is no document's: the person's words may not sit inside it, and that is all.
	if (noticeWords().some((w) => plain(w).includes(own))) return NOT_THEIR_WORDS;

	for (const text of await wordsShownTo(db, accountId, documentId, readable, now, limits)) {
		const them = plain(text);
		if (them === '') continue;
		// Copied from there, whole or in part: the person never said it.
		if (them.includes(own)) return NOT_THEIR_WORDS;
		// Or the evidence is only something that was written, with a few words around it.
		if (them.length >= SHORTEST_QUOTED && own.includes(them)) return NOT_THEIR_WORDS;
	}
	return null;
}
