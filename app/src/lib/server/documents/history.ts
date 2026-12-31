/**
 * A document's History, for the panel beside it (ADR-0018; epic "Document Activity Panel"): a reading
 * of the event log, never a second store (ADR-0005). The entries one action wrote together (the same
 * person, moment and reason) are one entry, newest first, and every change to a step shows its old and
 * new text through compareText. Only someone who can read the document gets it, through
 * `#lib/server/access`; anyone else gets null, whatever the reason.
 *
 * Saving or discarding a draft writes no entry (ADR-0015, ADR-0017), so nothing here comes from a
 * private draft.
 *
 * What one page costs is bounded, whatever was written: the log is read first without its text, then
 * only the text a page shows, at most STEP_CHARACTERS of each side, and every comparison on the page
 * spends from one DIFF_CELLS budget. The record is append-only, so a page must never get slower with it.
 */
import {
	and,
	asc,
	desc,
	eq,
	inArray,
	isNull,
	lt,
	lte,
	notInArray,
	sql,
	type SQL
} from 'drizzle-orm';
import { PRACTICE_CHECKER_LABEL, statusWords, type Checker, type HeldBy } from '#lib/clashes.ts';
import { heldFor, type Limits } from '#lib/server/checks/costs.ts';
import { compareText, diffBudget, type DiffBudget, type DiffLine } from '#lib/documents/diff.ts';
import { permissionsOn } from '#lib/server/access/index.ts';
import type { Permission } from '#lib/permissions.ts';
import {
	account,
	checkEntry,
	document,
	event,
	membership,
	organization,
	submission
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { OWNER_EDITED } from '#lib/server/editor/owner.ts';
import { answersGiven, type AnswerShown } from '#lib/server/rounds/answers.ts';
import {
	CHANGE_AGREED,
	CHANGE_BACK,
	CLASH_ACCEPTED,
	CLASH_NOT_A_CLASH,
	CLASH_SETTLED,
	CHANGE_OVERRIDDEN,
	CHANGE_OWNER_APPROVED,
	CHANGE_OWNER_REJECTED,
	DOCUMENT_FRESHNESS,
	DOCUMENT_OWNER_SET,
	DOCUMENT_SIGN_OFF,
	LINE_REOPENED,
	QUIET_EVENTS,
	SECTION_CONFIRMED
} from '#lib/server/rounds/events.ts';

export type HistoryStep = {
	/** 'version': the version of a step that a clash was settled with, which is not official yet. */
	kind: 'edited' | 'added' | 'removed' | 'moved' | 'title' | 'version';
	lines: DiffLine[];
	/** For a move: the step's place before and after, counted from 1, headings included. */
	from?: number;
	to?: number;
	/** Only the start of a long step is shown. */
	partial?: boolean;
};

export type HistoryEntry = {
	at: Date;
	/** As on every page: a member's email for the team owner, their label for everyone else. */
	who: string;
	you: boolean;
	viaAgent: boolean;
	/** The name of the key it was made through, shown to every reader; null when it was not made through an agent. */
	agentName: string | null;
	/**
	 * The person's own words that made the agent act: only for the person who said them, never another reader.
	 * Null for everyone else, and when nothing was kept.
	 */
	evidence: string | null;
	/** The team owner's own edit: official at once, without a round (ADR-0018). */
	asOwner: boolean;
	reason: string | null;
	/** What happened, in a few words: "Created it", "Changed 2 steps". */
	title: string;
	/** Changes to who can see it, in words, at most NOTES_SHOWN. */
	notes: string[];
	/**
	 * The changed steps, in the order the change recorded them, at most STEPS_SHOWN. Since migration 0013 a
	 * change records its edits and removals first, then its additions and moves in their new order, so the
	 * record replays (documents/replay.ts).
	 */
	steps: HistoryStep[];
	/** How many more steps changed than are shown. */
	more: number;
	/** How many other steps only got another number, because steps came, went or moved. */
	renumbered: number;
	/** For a change people were asked about: what each of them said, objections first. */
	answers: AnswerShown[] | null;
	/**
	 * For a change made directly (no round), where it stands with the clash checker, in the words the pages
	 * use. Null for every other entry, and whenever the caller did not say which checker is in use.
	 */
	check: string | null;
};

/**
 * `title`: the document's, for a page that shows only its History.
 * `older`: where the next page starts, as a place in this document's own log (how many of its entries
 * come before), so the address says nothing about anything else in Kairan. Null on the last page.
 */
export type DocumentHistory = { title: string; entries: HistoryEntry[]; older: number | null };

/** Entries a page shows, steps and notes an entry shows. */
export const HISTORY_PAGE = 20;
export const STEPS_SHOWN = 12;
const NOTES_SHOWN = 12;
/** Characters of each side of a step that a page reads, compares and shows. */
export const STEP_CHARACTERS = 2_000;
/** Log rows read for one page: enough for a document created with the most steps allowed. */
const ROWS = 2_500;
/** Rows read first: nearly every page is whole in them (HISTORY_PAGE entries of a few rows, and one more). */
const FIRST_ROWS = 150;
/** Log rows looked through for the words of the moved steps on one page. */
const MOVE_ROWS = 5_000;

export type Row = {
	id: number;
	sectionId: string | null;
	type: string;
	actorLabel: string;
	viaAgent: boolean;
	agentName: string | null;
	at: Date;
	reason: string | null;
	submissionId: string | null;
	/** Only for 'clash.not_a_clash': the checker that found the clash (its label). */
	checker: string | null;
	/** It only changed the step's list number. */
	numbers: boolean;
	/** Not shown as a change: blank space, or a number that followed from what else the action did. */
	quiet: boolean;
};
type Text = { before: string | null; after: string | null; partial: boolean };

const STEP_TYPES = ['section.edited', 'section.added', 'section.removed'];
const NOTE_TYPES = [
	'document.placed',
	'document.shared',
	'document.unshared',
	'document.share_changed',
	'document.rounds',
	'invite.created'
];
/** The entries that say how the document is run: shown as a before and after, in a note each. */
const SETTING_TYPES = [DOCUMENT_OWNER_SET, DOCUMENT_SIGN_OFF, DOCUMENT_FRESHNESS];
/** Why a change went back, as `submission.back_why` and its entry's `after` say. */
type BackWhy = NonNullable<typeof submission.$inferSelect.backWhy>;
/** The reasons History gives a sentence for; 'taken' and 'settled' get none here, as before. */
const WHY_BACK: Partial<Record<BackWhy, string>> = {
	objected: 'More than half of the people asked objected.',
	rejected: 'Rejected by the owner.',
	changed: 'A step it changes was changed by someone else before it was agreed to.',
	long: 'With the other changes, it would have made the document too long.',
	left: 'Its author left the team.'
};
/** The words for why a change went back, from its entry's `after`; undefined for none. */
const whyBack = (after: string | null | undefined): string | undefined =>
	after != null && Object.hasOwn(WHY_BACK, after) ? WHY_BACK[after as BackWhy] : undefined;

const trimmed = (column: typeof event.before | typeof event.after) =>
	sql`rtrim(${column}, E' \\t\\r\\n\\f')`;
/**
 * A step's words without its list number and trailing blank space, worked out by the database. Digits are a
 * list number only with space or the end of the line after the mark: "1.5 ml" and "9.30 Open" are words. A
 * line break takes the number's place, so one taken away is a change of words.
 */
export const words = (column: typeof event.before | typeof event.after) =>
	sql`regexp_replace(${trimmed(column)}, '^(\\s*)[0-9]{1,9}(?=[.)](\\s|$))', '\\1' || chr(10))`;

/**
 * Of these edits, the ones that only changed a list number ('number') or blank space at the end ('blank').
 * Asked only for the edits of the actions a page shows, never for the whole log read: comparing means
 * reading every word, and one action's words are capped by MAX_DOCUMENT_BYTES on each side.
 */
async function layoutEdits(
	db: Db,
	documentId: string,
	ids: number[]
): Promise<Map<number, 'number' | 'blank'>> {
	if (ids.length === 0) return new Map();
	const rows = await db
		.select({
			id: event.id,
			blank: sql<boolean>`${trimmed(event.before)} = ${trimmed(event.after)}`
		})
		.from(event)
		.where(
			and(
				eq(event.documentId, documentId),
				inArray(event.id, ids),
				eq(event.type, 'section.edited'),
				sql`${words(event.before)} = ${words(event.after)}`
			)
		);
	return new Map(rows.map((r) => [r.id, r.blank ? 'blank' : 'number']));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const listed = (parts: string[]) =>
	new Intl.ListFormat('en', { type: 'conjunction' }).format(parts);

type Kinds = Record<'edited' | 'added' | 'removed' | 'moved', number>;
/** "changed 2 steps", "added 1 step"…: one for each kind there is, with these verbs. */
export const stepsInWords = (counts: Kinds, verbs: Record<keyof Kinds, string>): string[] =>
	(['edited', 'added', 'removed', 'moved'] as const)
		.filter((kind) => counts[kind] > 0)
		.map((kind) => `${verbs[kind]} ${plural(counts[kind], 'step', 'steps')}`);

/** The change whose own outcome (agreed, or sent back) an entry holds, oldest row first; null for any other. */
const outcomeOf = (inOrder: readonly Row[]): string | null =>
	inOrder.find((r) => r.type === CHANGE_AGREED || r.type === CHANGE_BACK)?.submissionId ?? null;

/** What an owner answered, which sends the change back or makes it official under its author's label. */
const OWNER_ANSWERS = [CHANGE_OWNER_APPROVED, CHANGE_OWNER_REJECTED];

/** The rows that decide a change: the owner's answer, or an override. They are the decider's, not the author's. */
const DECIDING = [CHANGE_OWNER_APPROVED, CHANGE_OWNER_REJECTED, CHANGE_OVERRIDDEN];
/** The rows that say how a decided change ended: made official (its steps), or sent back. */
const OUTCOME = [
	CHANGE_AGREED,
	CHANGE_BACK,
	'section.edited',
	'section.added',
	'section.removed',
	'section.moved'
];
/** The row of an entry that decided its change, if one did. */
const deciderOf = (rows: readonly Row[]): Row | undefined =>
	rows.find((r) => DECIDING.includes(r.type));
const sameChange = (a: Row, b: Row) =>
	a.submissionId !== null && a.submissionId === b.submissionId && a.at.getTime() === b.at.getTime();

/** The rows one action wrote: same moment, person, agent, reason and change, next to each other in the log. */
export function groups(rows: Row[]): Row[][] {
	const out: Row[][] = [];
	for (const row of rows) {
		const last = out.at(-1)?.[0];
		// The owner's answer and the change going back (under its author's label) are one action: the owner's.
		const answered =
			!!last &&
			last.type === CHANGE_BACK &&
			OWNER_ANSWERS.includes(row.type) &&
			last.submissionId !== null &&
			last.submissionId === row.submissionId &&
			last.at.getTime() === row.at.getTime();
		// A decision and what it made of the change are one action: the decider's. Only the outcome rows of that
		// change and moment join it, in either order; nothing else (no clash entries, no other change) does.
		const group = out.at(-1);
		const decided =
			!!last &&
			group !== undefined &&
			((DECIDING.includes(row.type) &&
				group.every((r) => OUTCOME.includes(r.type) && sameChange(r, row))) ||
				(OUTCOME.includes(row.type) &&
					sameChange(last, row) &&
					group.some((r) => DECIDING.includes(r.type)) &&
					group.every((r) => DECIDING.includes(r.type) || OUTCOME.includes(r.type))));
		if (
			answered ||
			decided ||
			(last &&
				last.at.getTime() === row.at.getTime() &&
				last.actorLabel === row.actorLabel &&
				last.viaAgent === row.viaAgent &&
				last.agentName === row.agentName &&
				last.reason === row.reason &&
				last.submissionId === row.submissionId)
		)
			out.at(-1)!.push(row);
		else out.push([row]);
	}
	return out;
}

function titleOf(rows: Row[]): string {
	const count = (type: string) => rows.filter((r) => r.type === type && !r.quiet).length;
	if (count('document.created') > 0) return 'Created it';
	if (count('document.archived') > 0) return 'Archived it';
	if (count('document.restored') > 0) return 'Brought it back';
	if (count('document.link_on') > 0) return 'Turned on a public link';
	if (count('document.link_off') > 0) return 'Turned off the public link';
	// What an owner or an overrider decided comes before how it ended (sent back, or agreed).
	if (count(CHANGE_OWNER_REJECTED) > 0) return 'Rejected a change as the owner';
	if (count(CHANGE_OWNER_APPROVED) > 0) return 'Approved a change as the owner';
	if (count(CHANGE_OVERRIDDEN) > 0) return 'Made a change official over objections';
	if (count(SECTION_CONFIRMED) > 0) return 'Confirmed a step is still right';
	if (count(CHANGE_BACK) > 0) return 'Asked for a change that was sent back';
	if (count(CLASH_NOT_A_CLASH) > 0)
		return rows.some((r) => r.type === CLASH_NOT_A_CLASH && r.checker === PRACTICE_CHECKER_LABEL)
			? 'Said a clash the practice checker found was not one'
			: 'Said a clash the checker found was not one';
	if (count(CLASH_SETTLED) > 0) return 'Settled a clash over a step';
	if (count(CLASH_ACCEPTED) > 0) return 'Accepted another version of a step';
	const edits = rows.filter((r) => r.type === 'section.edited' && !r.quiet);
	const onlyNumbers = edits.length > 0 && edits.every((r) => r.numbers);
	const parts = stepsInWords(
		{
			edited: onlyNumbers ? 0 : edits.length,
			added: count('section.added'),
			removed: count('section.removed'),
			moved: count('section.moved')
		},
		{ edited: 'changed', added: 'added', removed: 'removed', moved: 'moved' }
	);
	if (count('document.renamed')) parts.unshift('renamed it');
	if (count(LINE_REOPENED)) parts.unshift('reopened a step');
	if (count(DOCUMENT_OWNER_SET)) parts.push('changed the owner');
	if (count(DOCUMENT_SIGN_OFF)) parts.push('changed the owner sign-off');
	if (count(DOCUMENT_FRESHNESS)) parts.push('changed how often steps are checked');
	if (count('document.rounds')) parts.push('changed how changes are agreed to');
	if (onlyNumbers) parts.push('renumbered the steps');
	if (parts.length === 0)
		parts.push(
			rows.some((r) => NOTE_TYPES.includes(r.type)) ? 'changed who can see it' : 'changed it'
		);
	const said = listed(parts);
	return said[0]!.toUpperCase() + said.slice(1);
}

/** The shown rows' text, each side cut to STEP_CHARACTERS: one query, at most a page's worth of rows. */
async function textOf(db: Db, documentId: string, ids: number[]): Promise<Map<number, Text>> {
	const out = new Map<number, Text>();
	if (ids.length === 0) return out;
	const rows = await db
		.select({
			id: event.id,
			before: sql<string | null>`left(${event.before}, ${STEP_CHARACTERS})`,
			after: sql<string | null>`left(${event.after}, ${STEP_CHARACTERS})`,
			// Measured on one character more than is kept, so the database never unpacks a whole long step.
			partial: sql<boolean>`coalesce(length(left(${event.before}, ${STEP_CHARACTERS + 1})) > ${STEP_CHARACTERS}, false) or coalesce(length(left(${event.after}, ${STEP_CHARACTERS + 1})) > ${STEP_CHARACTERS}, false)`
		})
		.from(event)
		.where(and(eq(event.documentId, documentId), inArray(event.id, ids)));
	for (const row of rows) out.set(row.id, row);
	return out;
}

/**
 * For each move shown, the log row that holds the moved step's words: the newest added or edited row for
 * that step up to the end of the move's own action. A move records places, not words. One bounded query.
 */
async function sourcesOfMoves(
	db: Db,
	documentId: string,
	moves: { row: Row; upTo: number }[]
): Promise<Map<number, number>> {
	const out = new Map<number, number>();
	const sections = [...new Set(moves.map((m) => m.row.sectionId!))];
	if (sections.length === 0) return out;
	const written = await db
		.select({ id: event.id, sectionId: event.sectionId })
		.from(event)
		.where(
			and(
				eq(event.documentId, documentId),
				inArray(event.sectionId, sections),
				inArray(event.type, ['section.added', 'section.edited']),
				lte(event.id, Math.max(...moves.map((m) => m.upTo)))
			)
		)
		.orderBy(desc(event.id))
		.limit(MOVE_ROWS);
	for (const { row, upTo } of moves) {
		const source = written.find((w) => w.sectionId === row.sectionId && w.id <= upTo);
		if (source) out.set(row.id, source.id);
	}
	return out;
}

/** Who wrote each of these changes, as their label in the team. */
async function authorsOf(
	db: Db,
	organizationId: string,
	submissionIds: string[]
): Promise<Map<string, string>> {
	if (submissionIds.length === 0) return new Map();
	const rows = await db
		.select({ id: submission.id, label: membership.label })
		.from(submission)
		.innerJoin(
			membership,
			and(
				eq(membership.accountId, submission.accountId),
				eq(membership.organizationId, organizationId)
			)
		)
		.where(inArray(submission.id, submissionIds))
		.orderBy(asc(membership.joinedAt));
	return new Map(rows.map((r) => [r.id, r.label]));
}

/** For each of these reopen entries: the entry it questions (its `after` is that entry's id), as who wrote it and when. */
async function questionedEntries(
	db: Db,
	documentId: string,
	reopenIds: number[]
): Promise<Map<number, { label: string; at: Date }>> {
	const out = new Map<number, { label: string; at: Date }>();
	if (reopenIds.length === 0) return out;
	const reopens = await db
		.select({ after: event.after })
		.from(event)
		.where(and(eq(event.documentId, documentId), inArray(event.id, reopenIds)));
	const ids = [
		...new Set(
			reopens.flatMap((r) => (/^[0-9]{1,15}$/.test(r.after ?? '') ? [Number(r.after)] : []))
		)
	];
	if (ids.length === 0) return out;
	const rows = await db
		.select({ id: event.id, label: event.actorLabel, at: event.at })
		.from(event)
		.where(and(eq(event.documentId, documentId), inArray(event.id, ids)));
	for (const r of rows) out.set(r.id, { label: r.label, at: r.at });
	return out;
}

/** The older page an "Older changes" link asks for: a place in the document's own log. Null for the newest. */
export function olderFrom(url: URL): number | null {
	const asked = url.searchParams.get('older');
	const older = asked === null || asked === '' ? Number.NaN : Number(asked);
	return Number.isSafeInteger(older) && older >= 0 ? older : null;
}

/**
 * The document's History, newest first, a page at a time: `older` is the `older` of the page before.
 * `budget`: what a page that shows more than its History may spend on comparing. Null when the person
 * cannot read the document, for every reason alike.
 */
export async function documentHistory(
	db: Db,
	viewerId: string,
	documentId: string,
	options: {
		older?: number | null;
		budget?: DiffBudget;
		/** What `openDocument` already worked out for this same person and document: not asked twice. */
		permissions?: ReadonlySet<Permission>;
		/**
		 * Which clash checker is in use (ADR-0031). Given, a change made directly says where it stands with
		 * the checker; left out, History says nothing about it.
		 */
		checker?: 'off' | Checker;
		/** Kairan's ceilings and the time: given, a change a monthly limit holds says so (ADR-0040). */
		limits?: Limits;
	} = {}
): Promise<DocumentHistory | null> {
	const permissions = options.permissions ?? (await permissionsOn(db, viewerId, documentId));
	if (!permissions.has('doc:read')) return null;
	const [doc] = await db
		.select({
			title: document.title,
			organizationId: document.organizationId,
			ownerId: organization.ownerAccountId
		})
		.from(document)
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(eq(document.id, documentId));
	if (!doc?.organizationId) return null;

	// Current members only: someone who left is their label, as on every other page.
	const members = await db
		.select({ accountId: membership.accountId, label: membership.label, email: account.email })
		.from(membership)
		.innerJoin(account, eq(account.id, membership.accountId))
		.where(and(eq(membership.organizationId, doc.organizationId), isNull(membership.removedAt)));
	const viewerIsOwner = doc.ownerId === viewerId;
	const myLabel = members.find((m) => m.accountId === viewerId)?.label;
	const nameOf = (label: string) =>
		viewerIsOwner ? (members.find((m) => m.label === label)?.email ?? label) : label;
	// "<label>: <role>", as shares are written.
	const personAndRole = (text: string | null) => {
		const at = (text ?? '').indexOf(': ');
		return at < 0
			? { who: nameOf(text ?? ''), role: '' }
			: { who: nameOf(text!.slice(0, at)), role: text!.slice(at + 2) };
	};

	// An older page starts below the entry at that place in this document's log.
	const ofDocument = and(eq(event.documentId, documentId), notInArray(event.type, QUIET_EVENTS));
	let below: SQL | undefined;
	const older = options.older;
	if (typeof older === 'number' && Number.isSafeInteger(older) && older >= 0) {
		const [edge] = await db
			.select({ id: event.id })
			.from(event)
			.where(ofDocument)
			.orderBy(asc(event.id))
			.offset(older)
			.limit(1);
		if (edge) below = lt(event.id, edge.id);
	}

	// The facts first, without the text: enough to group and page.
	const facts = (limit: number) =>
		db
			.select({
				id: event.id,
				sectionId: event.sectionId,
				type: event.type,
				actorLabel: event.actorLabel,
				viaAgent: event.viaAgent,
				agentName: event.agentName,
				at: event.at,
				reason: event.reason,
				submissionId: event.submissionId,
				checker: sql<
					string | null
				>`case when ${event.type} = ${CLASH_NOT_A_CLASH} then ${event.before} else null end`
			})
			.from(event)
			.where(and(ofDocument, below))
			.orderBy(desc(event.id))
			.limit(limit);
	const toRows = (read: Awaited<ReturnType<typeof facts>>): Row[] =>
		read.map((r) => ({ ...r, numbers: false, quiet: false }));
	let limit = FIRST_ROWS;
	let rows = toRows(await facts(limit));
	let found = groups(rows);
	// An entry that another follows is whole: a short read that reaches past a page of entries has them
	// all. Otherwise (entries of hundreds of rows, a document created with all its steps) read on.
	if (rows.length === limit && found.length <= HISTORY_PAGE) {
		limit = ROWS;
		rows = toRows(await facts(limit));
		found = groups(rows);
	}

	// The last group may go on past the rows read: it starts the next page, unless it is all there is.
	let next: number | null = null;
	if (rows.length === limit && found.length > 1) found = found.slice(0, -1);
	if (found.length > HISTORY_PAGE) found = found.slice(0, HISTORY_PAGE);
	const shownRows = found.reduce((n, g) => n + g.length, 0);
	if (shownRows < rows.length || rows.length === limit) {
		// Where the next page starts: how many of the document's entries are older than the last shown.
		const oldest = found.at(-1)!.at(-1)!.id;
		next = await db.$count(event, and(ofDocument, lt(event.id, oldest)));
		if (next === 0) next = null;
	}

	// Then, for the shown actions only, which of their edits only renumbered. Where steps came, went or
	// moved, the numbers follow from that, and are only counted: inserting a step renumbers every step after
	// it. A number changed without any of those is a change like any other.
	const layout = await layoutEdits(
		db,
		documentId,
		found.flatMap((g) => g.filter((r) => r.type === 'section.edited').map((r) => r.id))
	);
	for (const group of found) {
		const shifts = group.some((r) =>
			['section.added', 'section.removed', 'section.moved'].includes(r.type)
		);
		for (const row of group) {
			const only = layout.get(row.id);
			row.numbers = only === 'number';
			row.quiet = only === 'blank' || (row.numbers && shifts);
		}
	}

	// Where each directly made change stands with the checker: its entry in the waiting line was added at the
	// moment it was made, with no waiting change behind it. Every such group but the creation is looked up
	// (a move or a renumbering is checked too); whether an entry exists decides.
	const checks = new Map<
		number,
		{
			entry: 'unchecked' | 'checking' | 'checked';
			checker: Checker | null;
			held: boolean;
			failure: 'tooLarge' | 'unusable' | null;
		}
	>();
	const isDirect = (g: Row[]) =>
		g[0]!.submissionId === null && !g.some((r) => r.type === 'document.created');
	const checkedAts = options.checker ? found.filter(isDirect).map((g) => g[0]!.at) : [];
	if (checkedAts.length > 0) {
		const entries = await db
			.select({
				at: checkEntry.enqueuedAt,
				status: checkEntry.status,
				checker: checkEntry.checker,
				takenUntil: checkEntry.takenUntil,
				error: checkEntry.error
			})
			.from(checkEntry)
			.where(
				and(
					eq(checkEntry.documentId, documentId),
					eq(checkEntry.kind, 'check'),
					isNull(checkEntry.submissionId),
					inArray(checkEntry.enqueuedAt, checkedAts)
				)
			)
			.orderBy(desc(checkEntry.revision), desc(checkEntry.enqueuedAt));
		for (const e of entries) {
			if (checks.get(e.at.getTime())?.entry === 'checked') continue;
			// Taken, but its worker's time ran out: it waits for the next worker like any other.
			const lapsed =
				e.status === 'taken' &&
				!!options.limits &&
				(e.takenUntil?.getTime() ?? 0) <= options.limits.now.getTime();
			checks.set(e.at.getTime(), {
				entry:
					e.status === 'done' && e.checker
						? 'checked'
						: lapsed
							? 'unchecked'
							: e.status === 'taken'
								? 'checking'
								: 'unchecked',
				checker: e.checker,
				held: e.status === 'waiting' || lapsed,
				// Ended for good without a result (TSK-78C2C6): said, as on the document page, so it is not waited for.
				failure:
					e.status !== 'failed'
						? null
						: e.error === 'too_large'
							? 'tooLarge'
							: e.error === 'answer_unusable'
								? 'unusable'
								: null
			});
		}
	}
	const heldBy: HeldBy | null =
		options.limits && options.checker !== 'off' && [...checks.values()].some((c) => c.held)
			? await heldFor(db, doc.organizationId, options.limits)
			: null;
	const checkOf = (at: Date): string | null => {
		const c = checks.get(at.getTime());
		return c
			? statusWords({
					entry: c.entry,
					checker: c.checker,
					mediatorOff: options.checker === 'off',
					heldBy: c.held ? heldBy : null,
					failure: c.failure
				})
			: null;
	};

	// Which of them the team owner made directly. Asked for, not looked for among the rows read: the mark
	// is the first entry such an edit writes, so one that fills the page leaves it on an older page.
	const marks = await db
		.select({ at: event.at, actorLabel: event.actorLabel, reason: event.reason })
		.from(event)
		.where(
			and(
				ofDocument,
				eq(event.type, OWNER_EDITED),
				inArray(
					event.at,
					found.map((g) => g[0]!.at)
				)
			)
		);
	const asOwner = (row: Row) =>
		marks.some(
			(m) =>
				m.at.getTime() === row.at.getTime() &&
				m.actorLabel === row.actorLabel &&
				m.reason === row.reason
		);

	// Evidence privacy rests on a label never being reused in a team: membership rows are kept, `membership_team_label`
	// is unique over all of them, and `nextLabel` counts every membership ever made (tested in history.test.ts).
	// The person's own words behind what an agent did for them: asked for only for the viewer's own entries, and
	// by column, never as whole rows, so no other reader's page can carry them.
	const mine = found.flatMap((g) =>
		g
			.filter((r) => r.viaAgent && myLabel !== undefined && r.actorLabel === myLabel)
			.map((r) => r.id)
	);
	const evidence = new Map<number, string>();
	if (mine.length > 0) {
		const kept = await db
			.select({ id: event.id, evidence: event.evidence })
			.from(event)
			.where(and(eq(event.documentId, documentId), inArray(event.id, mine)));
		for (const k of kept) if (k.evidence) evidence.set(k.id, k.evidence);
	}

	// A gated change is made official in another person's request, so its step entries carry no mark of the
	// assistant that sent it in. That mark is on the change's own 'change.submitted' or 'change.revised' entry
	// (hidden here); the newest decides, as for answers. It goes only to the entry that holds the change's own
	// outcome (agreed, or sent back), and only when that entry is written under the same label: other entries carry
	// the change's id too, such as a clash settled against it, or the author's own decision by hand on a clash
	// found with it. Named columns only, and the words are read only on the viewer's own rows.
	const sentIn = new Map<
		string,
		{ label: string; via: boolean; agentName: string | null; evidence: string | null }
	>();
	const unmarked = [
		...new Set(
			found.flatMap((g) => {
				const id = g[0]!.viaAgent ? null : outcomeOf([...g].reverse());
				return id ? [id] : [];
			})
		)
	];
	if (unmarked.length > 0) {
		// One row per change, its newest: a change revised many times costs no more to read.
		const sent = await db
			.selectDistinctOn([event.submissionId], {
				submissionId: event.submissionId,
				actorLabel: event.actorLabel,
				viaAgent: event.viaAgent,
				agentName: event.agentName,
				evidence: sql<
					string | null
				>`case when ${event.actorLabel} = ${myLabel ?? null} then ${event.evidence} else null end`
			})
			.from(event)
			.where(
				and(
					eq(event.documentId, documentId),
					inArray(event.type, ['change.submitted', 'change.revised']),
					inArray(event.submissionId, unmarked)
				)
			)
			.orderBy(event.submissionId, desc(event.id));
		for (const e of sent)
			if (e.submissionId)
				sentIn.set(e.submissionId, {
					label: e.actorLabel,
					via: e.viaAgent,
					agentName: e.agentName,
					evidence: e.evidence
				});
	}

	// What each shown entry needs read: its first steps, its notes, its title, its moves' words.
	const plan = found.map((newestFirst) => {
		const inOrder = [...newestFirst].reverse();
		const steps = inOrder.filter(
			(r) => !r.quiet && (STEP_TYPES.includes(r.type) || r.type === 'section.moved')
		);
		return {
			inOrder,
			newestFirst,
			upTo: newestFirst[0]!.id,
			shownSteps: steps.slice(0, STEPS_SHOWN),
			changed: steps.length,
			renumbered: inOrder.filter((r) => r.quiet && r.numbers).length,
			notes: inOrder.filter((r) => NOTE_TYPES.includes(r.type)).slice(0, NOTES_SHOWN),
			renamed: inOrder.filter((r) => r.type === 'document.renamed').slice(0, 1),
			settings: inOrder.filter((r) => SETTING_TYPES.includes(r.type)).slice(0, NOTES_SHOWN),
			reopened: inOrder.filter((r) => r.type === LINE_REOPENED).slice(0, NOTES_SHOWN),
			back: inOrder.filter((r) => r.type === CHANGE_BACK).slice(0, 1),
			versions: inOrder
				.filter((r) => r.type === CLASH_ACCEPTED || r.type === CLASH_SETTLED)
				.slice(0, 1),
			// What people said is kept with the change they were asked about, and frozen once it is settled.
			asked: outcomeOf(inOrder)
		};
	});
	const said = await answersGiven(
		db,
		doc.organizationId,
		plan.flatMap((p) => (p.asked ? [p.asked] : [])),
		(label) => ({ who: nameOf(label), you: label === myLabel }),
		undefined,
		true
	);
	const authors = await authorsOf(
		db,
		doc.organizationId,
		plan.flatMap((p) => p.versions.flatMap((r) => r.submissionId ?? []))
	);
	const moves = plan.flatMap((p) =>
		p.shownSteps
			.filter((r) => r.type === 'section.moved' && r.sectionId)
			.map((row) => ({ row, upTo: p.upTo }))
	);
	const sources = await sourcesOfMoves(db, documentId, moves);
	// The entries a reopen questions: who wrote each and when, named in its note.
	const questioned = await questionedEntries(
		db,
		documentId,
		plan.flatMap((p) => p.reopened.map((r) => r.id))
	);
	const text = await textOf(db, documentId, [
		...plan.flatMap((p) =>
			[
				...p.shownSteps,
				...p.notes,
				...p.settings,
				...p.reopened,
				...p.renamed,
				...p.back,
				...p.versions
			].map((r) => r.id)
		),
		...sources.values()
	]);
	const none: Text = { before: null, after: null, partial: false };
	const budget = options.budget ?? diffBudget();

	const entries = plan.map((p): HistoryEntry => {
		// A decided change is the decider's action: who, reason and assistant mark are theirs, never the first row's.
		const decider = deciderOf(p.inOrder);
		const first = decider ?? p.inOrder[0]!;
		const sent = decider || first.viaAgent || !p.asked ? undefined : sentIn.get(p.asked);
		const sentFrom =
			sent?.via && sent.agentName && sent.label === first.actorLabel
				? { agentName: sent.agentName, evidence: sent.evidence }
				: undefined;
		const steps: HistoryStep[] = [];
		for (const r of p.renamed) {
			const t = text.get(r.id) ?? none;
			steps.push({ kind: 'title', lines: compareText(t.before, t.after, budget) });
		}
		for (const r of p.versions) {
			const t = text.get(r.id) ?? none;
			steps.push({
				kind: 'version',
				lines: compareText(t.before, t.after, budget),
				...(t.partial ? { partial: true } : {})
			});
		}
		for (const r of p.shownSteps) {
			if (r.type === 'section.moved') {
				const places = text.get(r.id) ?? none;
				const source = sources.get(r.id);
				const moved = source === undefined ? none : (text.get(source) ?? none);
				steps.push({
					kind: 'moved',
					lines: compareText(moved.after, moved.after, budget),
					from: Number(places.before) + 1,
					to: Number(places.after) + 1,
					...(moved.partial ? { partial: true } : {})
				});
				continue;
			}
			const t = text.get(r.id) ?? none;
			steps.push({
				kind: r.type.slice('section.'.length) as HistoryStep['kind'],
				lines: compareText(t.before, t.after, budget),
				...(t.partial ? { partial: true } : {})
			});
		}
		const notes = p.notes.map((r) => {
			const t = text.get(r.id) ?? none;
			switch (r.type) {
				case 'document.placed':
					return t.before ? `Who can see it: ${t.before} → ${t.after}` : `Placed in ${t.after}`;
				case 'document.shared': {
					const { who, role } = personAndRole(t.after);
					return `Shared with ${who} as ${role}`;
				}
				case 'document.share_changed': {
					const was = personAndRole(t.before);
					const now = personAndRole(t.after);
					return `${now.who}: ${was.role} → ${now.role}`;
				}
				case 'document.rounds':
					return `From now on, ${t.after ?? ''}`;
				case 'document.unshared':
					return `Stopped sharing with ${personAndRole(t.before).who}`;
				default:
					return `Invited someone new as ${t.after ?? ''}`;
			}
		});
		for (const r of p.settings) {
			const t = text.get(r.id) ?? none;
			const was = t.before ?? '';
			const now = t.after ?? '';
			// An owner is a label, as a person is named everywhere else; the others are words.
			const named = (v: string) => (v === '' ? 'nobody' : v === myLabel ? 'you' : nameOf(v));
			if (r.type === DOCUMENT_OWNER_SET) notes.push(`Owner: ${named(was)} → ${named(now)}`);
			else if (r.type === DOCUMENT_SIGN_OFF) notes.push(`Owner sign-off: ${was} → ${now}`);
			else notes.push(`Steps are checked every: ${was} → ${now}`);
		}
		for (const r of p.reopened) {
			const q = questioned.get(Number((text.get(r.id) ?? none).after));
			notes.push(
				q
					? `It questions what ${q.label === myLabel ? 'you' : nameOf(q.label)} wrote.`
					: 'It questions an earlier entry of this line.'
			);
		}
		for (const r of p.back) {
			const why = whyBack(text.get(r.id)?.after);
			if (why) notes.push(why);
		}
		// What its author wrote when they sent it in stays with it.
		if (decider) {
			const wrote = p.inOrder.find((r) => !DECIDING.includes(r.type) && r.reason);
			if (wrote?.reason && wrote.reason !== decider.reason)
				notes.push(`Its author wrote: ${wrote.reason}`);
		}
		for (const r of p.versions) {
			const author = authors.get(r.submissionId ?? '');
			if (author)
				notes.push(
					author === myLabel
						? 'Your version was taken.'
						: `The version of ${nameOf(author)} was taken.`
				);
		}
		return {
			at: first.at,
			who: nameOf(first.actorLabel),
			you: first.actorLabel === myLabel,
			viaAgent: first.viaAgent || sentFrom !== undefined,
			agentName: first.viaAgent ? first.agentName : (sentFrom?.agentName ?? null),
			evidence:
				(decider
					? evidence.get(decider.id)
					: p.inOrder.map((r) => evidence.get(r.id)).find((e) => e !== undefined)) ??
				sentFrom?.evidence ??
				null,
			asOwner: asOwner(first),
			reason: first.reason,
			title: titleOf(p.inOrder),
			notes,
			steps,
			more: Math.max(0, p.changed - p.shownSteps.length),
			renumbered: p.renumbered,
			answers: p.asked ? (said.get(p.asked) ?? []) : null,
			check: isDirect(p.newestFirst) ? checkOf(first.at) : null
		};
	});
	return { title: doc.title, entries, older: next };
}
