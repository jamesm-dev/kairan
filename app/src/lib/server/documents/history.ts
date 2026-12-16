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
import { and, asc, desc, eq, inArray, isNull, lt, lte, sql, type SQL } from 'drizzle-orm';
import { compareText, diffBudget, type DiffLine } from '#lib/documents/diff.ts';
import { permissionsOn } from '#lib/server/access/index.ts';
import { account, document, event, membership, organization } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { OWNER_EDITED } from '#lib/server/editor/owner.ts';

export type HistoryStep = {
	kind: 'edited' | 'added' | 'removed' | 'moved' | 'title';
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
	/** The team owner's own edit: official at once, without a round (ADR-0018). */
	asOwner: boolean;
	reason: string | null;
	/** What happened, in a few words: "Created it", "Changed 2 steps". */
	title: string;
	/** Changes to who can see it, in words, at most NOTES_SHOWN. */
	notes: string[];
	/** The changed steps, in the order the change recorded them, at most STEPS_SHOWN. */
	steps: HistoryStep[];
	/** How many more steps changed than are shown. */
	more: number;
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
/** Log rows looked through for the words of the moved steps on one page. */
const MOVE_ROWS = 5_000;

type Row = {
	id: number;
	sectionId: string | null;
	type: string;
	actorLabel: string;
	viaAgent: boolean;
	at: Date;
	reason: string | null;
	quiet: boolean;
};
type Text = { before: string | null; after: string | null; partial: boolean };

const STEP_TYPES = ['section.edited', 'section.added', 'section.removed'];
const NOTE_TYPES = [
	'document.placed',
	'document.shared',
	'document.unshared',
	'document.share_changed',
	'invite.created'
];

/** A step's words without its list number and trailing blank space, worked out by the database. */
const words = (column: typeof event.before | typeof event.after) =>
	sql`regexp_replace(rtrim(${column}, E' \\t\\r\\n\\f'), '^(\\s*)[0-9]{1,9}(?=[.)])', '\\1')`;

/**
 * Of these edits, the ones that only renumbered a list or changed blank space at the end: the record
 * keeps them, the panel does not show them as changes. Inserting a step renumbers every step after it.
 * Asked only for the edits of the actions a page shows, never for the whole log read: comparing means
 * reading every word, and one action's words are capped by MAX_DOCUMENT_BYTES on each side.
 */
async function quietEdits(db: Db, documentId: string, ids: number[]): Promise<Set<number>> {
	if (ids.length === 0) return new Set();
	const rows = await db
		.select({ id: event.id })
		.from(event)
		.where(
			and(
				eq(event.documentId, documentId),
				inArray(event.id, ids),
				eq(event.type, 'section.edited'),
				sql`${words(event.before)} = ${words(event.after)}`
			)
		);
	return new Set(rows.map((r) => r.id));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The rows one action wrote: same moment, person, agent and reason, next to each other in the log. */
function groups(rows: Row[]): Row[][] {
	const out: Row[][] = [];
	for (const row of rows) {
		const last = out.at(-1)?.[0];
		if (
			last &&
			last.at.getTime() === row.at.getTime() &&
			last.actorLabel === row.actorLabel &&
			last.viaAgent === row.viaAgent &&
			last.reason === row.reason
		)
			out.at(-1)!.push(row);
		else out.push([row]);
	}
	return out;
}

function titleOf(rows: Row[]): string {
	const count = (type: string) => rows.filter((r) => r.type === type && !r.quiet).length;
	if (count('document.created') > 0) return 'Created it';
	const parts: string[] = [];
	const edited = count('section.edited');
	const added = count('section.added');
	const removed = count('section.removed');
	const moved = count('section.moved');
	if (edited) parts.push(`changed ${plural(edited, 'step', 'steps')}`);
	if (added) parts.push(`added ${plural(added, 'step', 'steps')}`);
	if (removed) parts.push(`removed ${plural(removed, 'step', 'steps')}`);
	if (moved) parts.push(`moved ${plural(moved, 'step', 'steps')}`);
	if (count('document.renamed')) parts.unshift('renamed it');
	// Blank space alone is never submitted (NO_CHANGE), so an action of quiet edits only renumbered.
	if (parts.length === 0 && rows.some((r) => r.quiet)) parts.push('renumbered the steps');
	if (parts.length === 0)
		parts.push(
			rows.some((r) => NOTE_TYPES.includes(r.type)) ? 'changed who can see it' : 'changed it'
		);
	const said = new Intl.ListFormat('en', { type: 'conjunction' }).format(parts);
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

/** The older page an "Older changes" link asks for: a place in the document's own log. Null for the newest. */
export function olderFrom(url: URL): number | null {
	const asked = url.searchParams.get('older');
	const older = asked === null || asked === '' ? Number.NaN : Number(asked);
	return Number.isSafeInteger(older) && older >= 0 ? older : null;
}

/**
 * The document's History, newest first, a page at a time: `older` is the `older` of the page before.
 * Null when the person cannot read the document, for every reason alike.
 */
export async function documentHistory(
	db: Db,
	viewerId: string,
	documentId: string,
	options: { older?: number | null } = {}
): Promise<DocumentHistory | null> {
	if (!(await permissionsOn(db, viewerId, documentId)).has('doc:read')) return null;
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
	const ofDocument = eq(event.documentId, documentId);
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
	const read = await db
		.select({
			id: event.id,
			sectionId: event.sectionId,
			type: event.type,
			actorLabel: event.actorLabel,
			viaAgent: event.viaAgent,
			at: event.at,
			reason: event.reason
		})
		.from(event)
		.where(and(ofDocument, below))
		.orderBy(desc(event.id))
		.limit(ROWS);
	const rows: Row[] = read.map((r) => ({ ...r, quiet: false }));

	let found = groups(rows);
	// The last group may go on past the rows read: it starts the next page, unless it is all there is.
	let next: number | null = null;
	if (rows.length === ROWS && found.length > 1) found = found.slice(0, -1);
	if (found.length > HISTORY_PAGE) found = found.slice(0, HISTORY_PAGE);
	const shownRows = found.reduce((n, g) => n + g.length, 0);
	if (shownRows < rows.length || rows.length === ROWS) {
		// Where the next page starts: how many of the document's entries are older than the last shown.
		const oldest = found.at(-1)!.at(-1)!.id;
		next = await db.$count(event, and(ofDocument, lt(event.id, oldest)));
		if (next === 0) next = null;
	}

	// Then, for the shown actions only, which of their edits only renumbered.
	const quiet = await quietEdits(
		db,
		documentId,
		found.flatMap((g) => g.filter((r) => r.type === 'section.edited').map((r) => r.id))
	);
	for (const group of found) for (const row of group) row.quiet = quiet.has(row.id);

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

	// What each shown entry needs read: its first steps, its notes, its title, its moves' words.
	const plan = found.map((newestFirst) => {
		const inOrder = [...newestFirst].reverse();
		const steps = inOrder.filter(
			(r) => !r.quiet && (STEP_TYPES.includes(r.type) || r.type === 'section.moved')
		);
		return {
			inOrder,
			upTo: newestFirst[0]!.id,
			shownSteps: steps.slice(0, STEPS_SHOWN),
			changed: steps.length,
			notes: inOrder.filter((r) => NOTE_TYPES.includes(r.type)).slice(0, NOTES_SHOWN),
			renamed: inOrder.filter((r) => r.type === 'document.renamed').slice(0, 1)
		};
	});
	const moves = plan.flatMap((p) =>
		p.shownSteps
			.filter((r) => r.type === 'section.moved' && r.sectionId)
			.map((row) => ({ row, upTo: p.upTo }))
	);
	const sources = await sourcesOfMoves(db, documentId, moves);
	const text = await textOf(db, documentId, [
		...plan.flatMap((p) => [...p.shownSteps, ...p.notes, ...p.renamed].map((r) => r.id)),
		...sources.values()
	]);
	const none: Text = { before: null, after: null, partial: false };
	const budget = diffBudget();

	const entries = plan.map((p): HistoryEntry => {
		const first = p.inOrder[0]!;
		const steps: HistoryStep[] = [];
		for (const r of p.renamed) {
			const t = text.get(r.id) ?? none;
			steps.push({ kind: 'title', lines: compareText(t.before, t.after, budget) });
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
				case 'document.unshared':
					return `Stopped sharing with ${personAndRole(t.before).who}`;
				default:
					return `Invited someone new as ${t.after ?? ''}`;
			}
		});
		return {
			at: first.at,
			who: nameOf(first.actorLabel),
			you: first.actorLabel === myLabel,
			viaAgent: first.viaAgent,
			asOwner: asOwner(first),
			reason: first.reason,
			title: titleOf(p.inOrder),
			notes,
			steps,
			more: Math.max(0, p.changed - p.shownSteps.length)
		};
	});
	return { title: doc.title, entries, older: next };
}
