/**
 * Reopening a line (ADR-0038 rules 1 to 4; TSK-4A0F7A, TSK-95FD4C): a person who can edit a document asks
 * for one line to be changed after looking at its record, and says why. The record comes first: the
 * `seen` token names the newest entry they were shown, and a request made on an older one is refused, so
 * nobody reopens a line on a record that has since moved. The change itself is an ordinary submission
 * (`submitText`): a round where the document asks for agreement, official at once where it does not.
 * The entry "line.reopened" is written in the same `record()` call, pointing at the entry it questions.
 */
import { and, eq } from 'drizzle-orm';
import { diffBlocks, splitBlocks } from '#lib/documents/markdown/index.ts';
import { permissionsOn } from '#lib/server/access/index.ts';
import { document, section } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import {
	lineRecord,
	newestOfLine,
	LINE_PAGE,
	QUESTIONABLE,
	type LineRecord
} from '#lib/server/documents/line.ts';
import { submitText } from '#lib/server/editor/index.ts';
import { lockDocument, Stop } from '#lib/server/editor/rewrite.ts';
import { sectionsOf } from '#lib/server/editor/sections.ts';
import { checkText } from '#lib/server/editor/text.ts';
import { advanceDocument } from '#lib/server/rounds/index.ts';
import {
	NOT_FOUND,
	isId,
	memberOf,
	problem,
	type Done,
	type Problem
} from '#lib/server/team/index.ts';
import { LINE_REOPENED } from './events.ts';

export const REOPEN_NO_REASON = 'Say why this line should be reopened.';
export const REOPEN_NO_WORDS = 'Give the new words for this line.';
export const REOPEN_NO_CHANGE =
	'These are the words it has already. Change them, or leave it as it is.';
export const REOPEN_ONE_LINE =
	'These words would change more than this one line. Keep its number if it has one, write one paragraph, and leave out blank lines and code fences.';
export const REOPEN_NUMBER_ONLY =
	"Reopening keeps the step's number. Change its words, or renumber it through your draft.";
export const REOPEN_TOO_DIFFERENT =
	'These words are too different from the old ones to stay the same line. Keep more of its words, or change it through your draft.';
export const REOPEN_MOVED =
	'This line changed while you were looking at it. Read its record again, then ask.';

export type ReopenView = {
	/** The line's record: who changed it, when and why (its last page, which ends with `seen`). */
	record: LineRecord;
	/** The line's words as they are now, in full. */
	words: string;
	/** How often the line has been reopened. */
	reopened: number;
	/** The newest entry of the record shown: sent back with the request. */
	seen: string;
};

/*
 * The guard is the line record's newest entry (`newestOfLine`, the record's own `newest`): every entry the
 * record shows moves it, reopenings and confirmations included, so the same request sent twice, or one sent
 * after a confirmation, is refused. What a reopen questions is the newest of the line's own entries that are
 * not themselves a reopening or a confirmation (`QUESTIONABLE`): a person is never pointed at one they did
 * not see, nor at another person's question.
 */

/** The actor's team and the document, when it is open, in their team, and they hold doc:edit on it. */
async function editableLine(db: Db, actorId: string, documentId: unknown, sectionId: unknown) {
	const member = await memberOf(db, actorId);
	if (!member || !isId(documentId) || !isId(sectionId)) return null;
	const [doc] = await db
		.select({
			id: document.id,
			title: document.title,
			version: document.version,
			archivedAt: document.archivedAt
		})
		.from(document)
		.where(and(eq(document.id, documentId), eq(document.organizationId, member.organizationId)));
	if (!doc || doc.archivedAt) return null;
	if (!(await permissionsOn(db, actorId, doc.id)).has('doc:edit')) return null;
	const [line] = await db
		.select({ id: section.id, text: section.text })
		.from(section)
		.where(and(eq(section.documentId, doc.id), eq(section.id, sectionId)));
	if (!line) return null;
	return { member, doc, line };
}

/**
 * What the Reopen page shows: the record first. Null for anyone without doc:edit, and for a document or a
 * line that is not there, all alike.
 */
export async function reopenView(
	db: Db,
	actorId: string,
	documentId: string,
	sectionId: string
): Promise<ReopenView | null> {
	const found = await editableLine(db, actorId, documentId, sectionId);
	if (!found) return null;
	let record = await lineRecord(db, actorId, found.doc.id, sectionId);
	if (!record) return null;
	// `seen` is the newest entry, so the page that is shown is the one that ends with it.
	if (record.later !== null) {
		record = await lineRecord(db, actorId, found.doc.id, sectionId, record.total - LINE_PAGE);
		if (!record) return null;
	}
	return {
		record,
		words: found.line.text.trim(),
		reopened: record.reopened,
		seen: String(record.newest ?? 0)
	};
}

/**
 * Asks for one line to be changed. Checks doc:edit, then brings the document up to date, then the
 * record the person saw, the reason and the words. The person's own draft is not touched.
 */
export async function requestReopen(
	db: Db,
	actorId: string,
	input: { documentId: string; sectionId: string; seen: unknown; words: unknown; reason: unknown },
	now: Date
): Promise<Done<{ version: number; waiting?: true }> | Problem> {
	let found = await editableLine(db, actorId, input?.documentId, input?.sectionId);
	if (!found) return problem(NOT_FOUND);
	if ((await advanceDocument(db, found.doc.id, now)) > 0) {
		found = await editableLine(db, actorId, input.documentId, input.sectionId);
		if (!found) return problem(NOT_FOUND);
	}
	const { member, doc, line } = found;
	const sectionId = line.id;
	const seen =
		typeof input.seen === 'string' && /^[1-9]\d{0,15}$/.test(input.seen) ? input.seen : null;
	const newest = await newestOfLine(db, doc.id, sectionId);
	if (seen === null || newest === null || Number(seen) !== newest) return problem(REOPEN_MOVED);
	const reason = (typeof input.reason === 'string' ? input.reason : '').trim();
	if (reason === '' || reason.length > 500) return problem(REOPEN_NO_REASON);
	let words = typeof input.words === 'string' ? input.words.trim() : '';
	if (words === '') return problem(REOPEN_NO_WORDS);
	// The step was renumbered while the page was open: its number now is the one that stays.
	const NUMBER = /^\d{1,9}[.)](?=\s|$)/;
	const current = NUMBER.exec(line.text.trim());
	const typed = words;
	if (current && NUMBER.test(words)) words = words.replace(NUMBER, current[0]);
	if (words === line.text.trim())
		return problem(typed === words ? REOPEN_NO_CHANGE : REOPEN_NUMBER_ONLY);

	// The whole document's new text: this line's words, in the line's own place, its spacing kept.
	const base = await sectionsOf(db, doc.id);
	const lead = /^\s*/.exec(line.text)![0];
	// Not /\s*$/: on a long run of blank space inside the line that search takes time that grows with its square.
	const tail = line.text.slice(line.text.trimEnd().length);
	const joined = base.map((s) => (s.id === sectionId ? `${lead}${words}${tail}` : s.text)).join('');
	const checked = checkText(joined);
	if ('problem' in checked) return checked;
	// Only this line may change: the diff pairs blocks by likeness, so words that read as another block
	// (no number, a blank line, an open code fence, a rewording nothing like the old) change more than one.
	const changes = diffBlocks(base, checked.text).filter(
		(c) => !(c.type === 'edit' && c.layoutOnly)
	);
	const [only] = changes;
	if (changes.length !== 1 || only!.type !== 'edit' || only!.id !== sectionId)
		// The same number of blocks: the words are still one paragraph, but the diff did not pair them.
		return problem(
			splitBlocks(checked.text).length === base.length &&
				!/\n\s*\n|```|~~~/.test(words) &&
				(!current || NUMBER.test(words))
				? REOPEN_TOO_DIFFERENT
				: REOPEN_ONE_LINE
		);
	const questioned = await newestOfLine(db, doc.id, sectionId, QUESTIONABLE);

	// Under the document's row lock: what was read is read again, so a change that got in first stops this.
	const unmoved = async (tx: Db) => {
		const [now1] = await lockDocument(tx, doc.id);
		const [state] = await tx
			.select({ archivedAt: document.archivedAt })
			.from(document)
			.where(eq(document.id, doc.id));
		if (!state || state.archivedAt) throw new Stop(problem(NOT_FOUND));
		if (!now1 || now1.version !== doc.version) throw new Stop(problem(REOPEN_MOVED));
		if ((await newestOfLine(tx, doc.id, sectionId)) !== newest)
			throw new Stop(problem(REOPEN_MOVED));
	};
	return submitText(
		db,
		{ member, actorId, doc, text: checked.text, reason, fromDraft: false },
		unmoved,
		now,
		[
			{
				documentId: doc.id,
				organizationId: member.organizationId,
				sectionId,
				type: LINE_REOPENED,
				actorLabel: member.label,
				viaAgent: false,
				at: now,
				after: questioned === null ? null : String(questioned),
				reason
			}
		]
	);
}
