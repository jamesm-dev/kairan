/**
 * What people do with the checker's suggestions (ADR-0008, ADR-0031): take one, edit it first, or ignore it.
 * A suggestion is only advice: nothing here applies it to the document, and nothing here is done by the
 * checker. Every answer is recorded as the person who gave it.
 *
 * - A wording suggestion belongs to the author of its change. Taking it revises their waiting step to the
 *   suggested words through `revise()`, which asks people again (ADR-0019 rule 5). Editing opens the same
 *   words as their own draft. Both are refused when the step is no longer as it was when this was suggested.
 * - The wording pass belongs to anyone who can edit the document. Taking it puts it into their own private
 *   draft, never into the document, and only when they have no draft already.
 * - Wording on a line that is official already (a direct change, or a change that was agreed before its check)
 *   belongs to the line's last editor. Taking or editing it opens their own draft with that line reworded; it
 *   never touches the document.
 * - Anyone else, and anyone who cannot read the document, gets NOT_FOUND.
 *
 * Like the rest of `server/`: the actor is looked up on every call, every state change is one `record()`
 * made holding the document's row lock, and time is passed in.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { splitBlocks } from '#lib/documents/markdown/index.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { document, draft, submission, suggestion } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { lockDocument, sectionsOf, Stop } from '#lib/server/editor/rewrite.ts';
import { checkText } from '#lib/server/editor/text.ts';
import {
	advanceDocument,
	entry,
	NO_LONGER_WAITING,
	reader,
	revise,
	stepsKept,
	stopped,
	waitingOn
} from '#lib/server/rounds/index.ts';
import { writtenWith } from '#lib/server/rounds/settling.ts';
import { SUGGESTION_IGNORED, SUGGESTION_TAKEN } from '#lib/server/rounds/events.ts';
import { versionOf, withVersion, type Step } from '#lib/server/rounds/merge.ts';
import { lastEditorOf } from '#lib/server/documents/last-editor.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { isId, NOT_FOUND, problem, type Done } from '#lib/server/team/index.ts';

const CHANGED =
	'That step is not what it was when this was suggested. Look at it again; a new suggestion may come.';
const ANSWERED = 'You answered this suggestion already.';
const HAS_DRAFT =
	'You have a draft of this document already. Submit it or discard it first, then come back to this suggestion.';
const DOES_NOT_FIT =
	'The document changed since this was suggested, so it no longer fits. Look at the document again.';
const ONE_STEP =
	'Write it as one step of the same kind. The suggestion does not fit the step, so it was not taken.';
const REASON = 'It takes the wording the clash checker suggested.';

type Suggestion = typeof suggestion.$inferSelect;
/**
 * `waiting`: the step is in a change that still waits, and its author answers. `line`: it is an official
 * line, and its last editor answers. `pass`: anyone who can edit.
 */
type Mine = {
	who: NonNullable<Awaited<ReturnType<typeof reader>>>;
	suggestion: Suggestion;
	mode: 'waiting' | 'line' | 'pass';
};

/**
 * The suggestion, when the actor may answer it: its change's author for a wording suggestion on a waiting
 * change, the last editor of an official line for one on that line, an editor for the pass. Everything else,
 * including a combined version (settled with its clash), is not found.
 */
async function answerable(
	db: Db,
	actorId: string,
	documentId: string,
	suggestionId: unknown
): Promise<Mine | null> {
	const who = await reader(db, actorId, documentId);
	if (!who || !isId(suggestionId) || !who.permissions.has('doc:edit')) return null;
	const [found] = await db
		.select()
		.from(suggestion)
		.where(and(eq(suggestion.id, suggestionId), eq(suggestion.documentId, documentId)));
	if (!found) return null;
	if (found.kind === 'pass') return { who, suggestion: found, mode: 'pass' };
	if (found.kind !== 'wording') return null;
	const [change] = found.submissionId
		? await db
				.select({ accountId: submission.accountId, status: submission.status })
				.from(submission)
				.where(eq(submission.id, found.submissionId))
		: [];
	if (change?.status === 'waiting')
		return change.accountId === actorId ? { who, suggestion: found, mode: 'waiting' } : null;
	if (!found.sectionId) return null;
	const [doc] = await db
		.select({ organizationId: document.organizationId })
		.from(document)
		.where(eq(document.id, documentId));
	if (!doc?.organizationId) return null;
	const last = await lastEditorOf(db, documentId, doc.organizationId, found.sectionId);
	return last?.accountId === actorId ? { who, suggestion: found, mode: 'line' } : null;
}

/**
 * The change's steps with `after` as its words for one step it rewords or adds. A new step that takes the
 * place of a removed one is rewritten with it as one reworded step, as combineVersions does, so the removed
 * step's fingerprint of what stands there stays right. Null: it has no such step.
 */
function withWords(steps: Step[], sectionId: string, after: string): Step[] | null {
	const own = steps.find((s) => s.sectionId === sectionId);
	if (own?.kind === 'edited') return withVersion(steps, sectionId, after);
	if (own?.kind === 'added') {
		if (own.replaces && steps.some((s) => s.sectionId === own.replaces))
			return withVersion(steps, own.replaces, after);
		return steps.map((s) => (s === own ? { ...s, after } : s));
	}
	return null;
}

/**
 * The checker's words for one step, fitted to the step as it stands: only when they are ONE block of the
 * same kind as `seen`, and then with the blank space `seen` ends with (the checker's text may lack its final
 * line break, which would join the next step). Null when they do not fit.
 */
export function fittedWords(words: string, seen: string): string | null {
	const blocks = splitBlocks(words);
	if (blocks.length !== 1 || blocks[0]!.kind !== splitBlocks(seen)[0]?.kind) return null;
	return words.trimEnd() + seen.slice(seen.trimEnd().length);
}

/** Whether a text reads back as the same blocks, in the same kinds, as another: nothing split or joined. */
function sameShape(before: string, after: string): boolean {
	const a = splitBlocks(before);
	const b = splitBlocks(after);
	return a.length === b.length && a.every((x, i) => x.kind === b[i]!.kind);
}

/** The text a wording suggestion makes of the document, looking again at everything it depends on. */
async function wordingMade(tx: Db, documentId: string, version: number, s: Suggestion) {
	const held = (await waitingOn(tx, documentId)).find((w) => w.id === s.submissionId);
	if (!held) throw new Stop(problem(NO_LONGER_WAITING));
	const steps = await stepsKept(tx, held.id);
	const mine = s.sectionId ? versionOf(steps, s.sectionId) : null;
	// Compared exactly: the author must have the words the checker read.
	if (mine === null || mine !== s.seen || !s.sectionId) throw new Stop(problem(CHANGED));
	// Still ONE step of the kind the author's step is, as combineVersions asks of a version (settling.ts).
	const blocks = splitBlocks(s.text);
	if (blocks.length !== 1 || blocks[0]!.kind !== splitBlocks(mine)[0]?.kind)
		throw new Stop(problem(ONE_STEP));
	const rest = withWords(steps, s.sectionId, s.text);
	if (!rest) throw new Stop(problem(CHANGED));
	const written = writtenWith(await sectionsOf(tx, documentId), version, rest);
	if (!written) throw new Stop(problem(DOES_NOT_FIT));
	const checked = checkText(written.text);
	if ('problem' in checked) throw new Stop(checked);
	return { held, mine, written, sectionId: s.sectionId };
}

/** The document with one official line reworded, for the editor's own draft. Never written to `section`. */
async function lineMade(tx: Db, documentId: string, s: Suggestion) {
	const sections = await sectionsOf(tx, documentId);
	const line = sections.find((x) => x.id === s.sectionId);
	// The line must still say what the checker read, exactly.
	if (!line || s.seen === null || line.text !== s.seen) throw new Stop(problem(CHANGED));
	const words = fittedWords(s.text, line.text);
	if (words === null) throw new Stop(problem(ONE_STEP));
	const official = sections.map((x) => x.text).join('');
	const made = sections.map((x) => (x === line ? words : x.text)).join('');
	if (!sameShape(official, made)) throw new Stop(problem(ONE_STEP));
	const checked = checkText(made);
	if ('problem' in checked) throw new Stop(checked);
	return { text: checked.text, before: line.text, after: words };
}

async function organizationOf(tx: Db, documentId: string): Promise<string> {
	const [doc] = await tx
		.select({ organizationId: document.organizationId })
		.from(document)
		.where(eq(document.id, documentId));
	if (!doc?.organizationId) throw new Stop(problem(NOT_FOUND));
	return doc.organizationId;
}

/** The suggestion again, under the lock: it may have been answered since it was looked at. */
async function offered(tx: Db, id: string): Promise<Suggestion> {
	const [again] = await tx.select().from(suggestion).where(eq(suggestion.id, id));
	if (!again) throw new Stop(problem(NOT_FOUND));
	if (again.state !== 'offered') throw new Stop(problem(ANSWERED));
	return again;
}

/** An archived document cannot be edited: nothing is taken, and the pass is not offered. */
async function notArchived(tx: Db, documentId: string): Promise<void> {
	const [row] = await tx
		.select({ archivedAt: document.archivedAt })
		.from(document)
		.where(eq(document.id, documentId));
	if (!row || row.archivedAt) throw new Stop(problem(NOT_FOUND));
}

/**
 * Answers a suggestion. `answered` rows get `state`; every other offer that asks the same question is
 * put aside as ignored: a check after each revision writes another wording row for the same step, and the
 * pass is one row per step. Only what was really taken counts as taken.
 */
async function answer(
	tx: Db,
	s: Suggestion,
	mode: Mine['mode'],
	state: 'taken' | 'ignored',
	answered: string[] = [s.id]
): Promise<void> {
	const rows = await tx
		.select()
		.from(suggestion)
		.where(
			and(
				eq(suggestion.documentId, s.documentId),
				eq(suggestion.kind, s.kind),
				eq(suggestion.state, 'offered')
			)
		);
	let siblings = rows.filter((r) => r.id !== s.id);
	if (mode === 'pass') siblings = siblings.filter((r) => r.baseVersion === s.baseVersion);
	else if (mode === 'waiting')
		siblings = siblings.filter(
			(r) => r.submissionId === s.submissionId && r.sectionId === s.sectionId
		);
	else {
		// An official line: every offer for it that is not about a change that still waits.
		const waiting = new Set((await waitingOn(tx, s.documentId)).map((w) => w.id));
		siblings = siblings.filter(
			(r) => r.sectionId === s.sectionId && !(r.submissionId && waiting.has(r.submissionId))
		);
	}
	const ids = new Set([s.id, ...answered]);
	const rest = siblings.filter((r) => !ids.has(r.id)).map((r) => r.id);
	await tx
		.update(suggestion)
		.set({ state })
		.where(and(inArray(suggestion.id, [...ids]), eq(suggestion.state, 'offered')));
	if (rest.length > 0)
		await tx
			.update(suggestion)
			.set({ state: 'ignored' })
			.where(and(inArray(suggestion.id, rest), eq(suggestion.state, 'offered')));
}

async function hasDraft(tx: Db, documentId: string, accountId: string): Promise<boolean> {
	const [mine] = await tx
		.select({ at: draft.savedAt })
		.from(draft)
		.where(and(eq(draft.documentId, documentId), eq(draft.accountId, accountId)));
	return mine !== undefined;
}

/**
 * Takes a suggestion. Wording on a waiting change: the author's change says the suggested words from now
 * on, and everyone is asked again. Wording on an official line, and the pass: it becomes the actor's own
 * draft, to review and submit like any other.
 */
export async function takeSuggestion(
	db: Db,
	actorId: string,
	documentId: string,
	suggestionId: string,
	now: Date
): Promise<Done> {
	const found = await answerable(db, actorId, documentId, suggestionId);
	if (!found) return problem(NOT_FOUND);
	await advanceDocument(db, documentId, now);
	const { member } = found.who;
	const events: NewEvent[] = [];
	const done = await stopped(
		record(
			db,
			() => events,
			async (tx) => {
				const [doc] = await lockDocument(tx, documentId);
				if (!doc) throw new Stop(problem(NOT_FOUND));
				const s = await offered(tx, found.suggestion.id);
				let answered = [s.id];
				if (found.mode === 'waiting') {
					const { held, mine, written, sectionId } = await wordingMade(
						tx,
						documentId,
						doc.version,
						s
					);
					await revise(tx, held, written, { label: member.label, reason: REASON }, now, events);
					events.push(
						entry(held, SUGGESTION_TAKEN, member.label, now, {
							sectionId,
							before: mine,
							after: s.text
						})
					);
				} else if (found.mode === 'line') {
					await notArchived(tx, documentId);
					if (await hasDraft(tx, documentId, actorId)) throw new Stop(problem(HAS_DRAFT));
					const made = await lineMade(tx, documentId, s);
					await tx.insert(draft).values({
						documentId,
						accountId: actorId,
						text: made.text,
						baseVersion: doc.version,
						savedAt: now,
						submissionId: null
					});
					events.push({
						documentId,
						organizationId: await organizationOf(tx, documentId),
						submissionId: s.submissionId,
						sectionId: s.sectionId,
						type: SUGGESTION_TAKEN,
						actorLabel: member.label,
						viaAgent: false,
						at: now,
						before: made.before,
						after: made.after
					});
				} else {
					await notArchived(tx, documentId);
					if (s.baseVersion !== doc.version) throw new Stop(problem(DOES_NOT_FIT));
					if (await hasDraft(tx, documentId, actorId)) throw new Stop(problem(HAS_DRAFT));
					// One row per changed step: each is put in only while its step still says what the checker read
					// and what it says is ONE step of the same kind. The rest are left as they are.
					const rows = await tx
						.select()
						.from(suggestion)
						.where(
							and(
								eq(suggestion.kind, 'pass'),
								eq(suggestion.documentId, documentId),
								eq(suggestion.state, 'offered'),
								eq(suggestion.baseVersion, doc.version)
							)
						);
					const sections = await sectionsOf(tx, documentId);
					const used: string[] = [];
					const made = sections
						.map((sec) => {
							const row = rows.find((r) => r.sectionId === sec.id && r.seen === sec.text);
							const words = row ? fittedWords(row.text, sec.text) : null;
							if (!row || words === null) return sec.text;
							used.push(row.id);
							return words;
						})
						.join('');
					if (used.length === 0) throw new Stop(problem(DOES_NOT_FIT));
					if (!sameShape(sections.map((x) => x.text).join(''), made))
						throw new Stop(problem(ONE_STEP));
					const checked = checkText(made);
					if ('problem' in checked) throw new Stop(checked);
					await tx.insert(draft).values({
						documentId,
						accountId: actorId,
						text: checked.text,
						baseVersion: doc.version,
						savedAt: now,
						submissionId: null
					});
					answered = used;
					events.push({
						documentId,
						organizationId: await organizationOf(tx, documentId),
						type: SUGGESTION_TAKEN,
						actorLabel: member.label,
						viaAgent: false,
						at: now
					});
				}
				await answer(tx, s, found.mode, 'taken', answered);
				return { ok: true as const };
			}
		)
	);
	if (done.ok) {
		// A revised change is checked again: only the wording of a waiting change queues a check.
		// After the commit and never waited for.
		if (found.mode === 'waiting') void kick();
		await advanceDocument(db, documentId, now);
	}
	return done;
}

/**
 * Opens a wording suggestion's words as the actor's own draft: for a waiting change, the change as it would
 * be if they took it; for an official line, the document with that line reworded. To change further and
 * submit. Writes no event, like every draft (ADR-0017); the suggestion stays offered until it is taken or
 * ignored, or the step it was made for changes.
 */
export async function editSuggestion(
	db: Db,
	actorId: string,
	documentId: string,
	suggestionId: string,
	now: Date
): Promise<Done> {
	const found = await answerable(db, actorId, documentId, suggestionId);
	if (!found || found.mode === 'pass') return problem(NOT_FOUND);
	await advanceDocument(db, documentId, now);
	return stopped(
		db.transaction(async (tx) => {
			const [doc] = await lockDocument(tx, documentId);
			if (!doc) throw new Stop(problem(NOT_FOUND));
			await notArchived(tx, documentId);
			const s = await offered(tx, found.suggestion.id);
			if (await hasDraft(tx, documentId, actorId)) throw new Stop(problem(HAS_DRAFT));
			if (found.mode === 'line') {
				const made = await lineMade(tx, documentId, s);
				await tx.insert(draft).values({
					documentId,
					accountId: actorId,
					text: made.text,
					baseVersion: doc.version,
					savedAt: now,
					submissionId: null
				});
				return { ok: true as const };
			}
			const { held, written } = await wordingMade(tx, documentId, doc.version, s);
			await tx.insert(draft).values({
				documentId,
				accountId: actorId,
				text: written.text,
				baseVersion: doc.version,
				savedAt: now,
				submissionId: held.id
			});
			return { ok: true as const };
		})
	);
}

/** Puts a suggestion aside. It is not offered again, and the record says who did. */
export async function ignoreSuggestion(
	db: Db,
	actorId: string,
	documentId: string,
	suggestionId: string,
	now: Date
): Promise<Done> {
	const found = await answerable(db, actorId, documentId, suggestionId);
	if (!found) return problem(NOT_FOUND);
	const { member } = found.who;
	const events: NewEvent[] = [];
	return stopped(
		record(
			db,
			() => events,
			async (tx) => {
				await lockDocument(tx, documentId);
				await notArchived(tx, documentId);
				const s = await offered(tx, found.suggestion.id);
				await answer(tx, s, found.mode, 'ignored');
				const organizationId = await organizationOf(tx, documentId);
				events.push(
					s.submissionId
						? entry(
								{ id: s.submissionId, documentId, organizationId },
								SUGGESTION_IGNORED,
								member.label,
								now,
								{ sectionId: s.sectionId }
							)
						: {
								documentId,
								organizationId,
								type: SUGGESTION_IGNORED,
								actorLabel: member.label,
								viaAgent: false,
								at: now,
								sectionId: s.sectionId
							}
				);
				return { ok: true as const };
			}
		)
	);
}
