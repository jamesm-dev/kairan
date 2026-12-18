/**
 * What the clash checker is given, and what is made of its answer (ADR-0008, ADR-0023). The input is the
 * document's official text, the change's steps (the snapshot the waiting line holds), and the steps of the
 * other changes that wait on the same document: never a draft, never another document. Reads only.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { document, event, submission, submissionStep } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { accountOfLabel, lastEditorOf as lineEditorOf } from '#lib/server/documents/last-editor.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { waitingOn, type Waiting } from '#lib/server/rounds/index.ts';
import type { Step } from '#lib/server/rounds/merge.ts';
import { pairAdded } from './added.ts';
import { asChanges, stepOf } from './changes.ts';
import type { CheckEntry } from './line.ts';
import {
	changeText,
	type Change,
	type CheckInput,
	type Contradiction
} from '../mediator/mediator.ts';

/** Most other waiting changes shown to the checker: one more would only make the call dearer. */
export const MOST_OTHER_CHANGES = 30;

/** A step of another waiting change, as the checker's id for it stands for it. */
export type OtherRef = {
	submissionId: string;
	accountId: string;
	/** Why its author made the change: a person's own words. */
	reason: string;
	sectionId: string;
	kind: Step['kind'];
	/** For a new step that takes the place of another: that one. */
	replaces: string | null;
	text: string;
};

export type Prepared = {
	input: CheckInput;
	/** The entry's own steps, in order: `c1` is the first. */
	own: Change[];
	/** Per own step: the step it touches, from the change's own steps. Null: none that can be named. */
	ownSections: (string | null)[];
	ownKinds: (Step['kind'] | null)[];
	/** Per own step: the step it takes the place of, when it is a new one that does. */
	ownReplaces: (string | null)[];
	/** Who made the change: its author, or for a direct change whoever its entries name. Null: nobody left. */
	author: string | null;
	others: Map<string, OtherRef>;
	/** Null for a direct change: it is official already and was never submitted. */
	submission: {
		id: string;
		accountId: string;
		reason: string;
		revision: number;
		status: string;
	} | null;
	/** Why the change was made: the author's own words. */
	reason: string;
	official: boolean;
	/** Every change that waits on the document, this one included while it waits. */
	waiting: Waiting[];
	title: string;
	version: number;
};

/** Why nothing is asked: the change is no longer what the entry was made for, or the entry is unusable. */
export type Skipped = { skipped: 'gone' | 'bad' };

const TYPE_TO_KIND = { edit: 'edited', add: 'added', remove: 'removed', move: 'moved' } as const;
const isText = (v: unknown): v is string | null => v === null || typeof v === 'string';

/** The snapshot as the mediator's changes, or null when it is not that. */
export function readSnapshot(value: unknown): Change[] | null {
	if (!Array.isArray(value) || value.length === 0) return null;
	const out: Change[] = [];
	for (const c of value as Record<string, unknown>[]) {
		if (
			typeof c !== 'object' ||
			c === null ||
			typeof c.id !== 'string' ||
			!(c.type === 'edit' || c.type === 'add' || c.type === 'remove' || c.type === 'move') ||
			!isText(c.sectionId) ||
			!isText(c.before) ||
			!isText(c.after) ||
			typeof c.reason !== 'string'
		)
			return null;
		out.push({
			id: c.id,
			type: c.type,
			sectionId: c.sectionId,
			...(c.afterSectionId === undefined || !isText(c.afterSectionId)
				? {}
				: { afterSectionId: c.afterSectionId }),
			before: c.before,
			after: c.after,
			reason: c.reason
		});
	}
	return out;
}

/** The entries that say a line was written, rewritten, taken out or moved. */
const LINE_ENTRIES = ['section.added', 'section.edited', 'section.removed', 'section.moved'];

/**
 * An official line's last editor, as everyone else reads it (documents/last-editor.ts): the person behind the
 * newest entry about that section, if they are still in the team (ADR-0006 rule 8). Null when nobody is left.
 */
export async function lastEditorOf(
	db: Db,
	documentId: string,
	organizationId: string,
	sectionId: string
): Promise<string | null> {
	return (await lineEditorOf(db, documentId, organizationId, sectionId))?.accountId ?? null;
}

type StepRow = {
	kind: Step['kind'];
	sectionId: string;
	afterId: string | null;
	after: string | null;
};

/**
 * Whether the steps the snapshot names are the change's steps as they stand: the same place, kind,
 * section (for a new step, the step it comes after) and words. A step taken out of a change keeps its
 * revision, so the revision alone does not say the snapshot is still what the change is.
 */
export function stepsMatch(own: Change[], rows: StepRow[]): boolean {
	return (
		own.length === rows.length &&
		own.every((c, i) => {
			const row = rows[i]!;
			return (
				TYPE_TO_KIND[c.type] === row.kind &&
				(c.type === 'add' ? c.sectionId === row.afterId : c.sectionId === row.sectionId) &&
				c.after === row.after
			);
		})
	);
}

/**
 * Reads what a `check` entry needs. A change that was revised or went back since is not checked: the
 * entry is finished without a call. One already official is checked against the text it replaced. A
 * direct change (no `submissionId`: official at once, where nobody has to agree) is checked against the
 * official text as it now stands.
 */
export async function prepareCheck(db: Db, entry: CheckEntry): Promise<Prepared | Skipped> {
	const own = readSnapshot(entry.changes);
	if (!own || entry.revision === null) return { skipped: 'bad' };
	const direct = !entry.submissionId;
	const [change] = direct
		? [null]
		: await db
				.select({
					id: submission.id,
					documentId: submission.documentId,
					accountId: submission.accountId,
					reason: submission.reason,
					revisionReason: submission.revisionReason,
					revision: submission.revision,
					status: submission.status
				})
				.from(submission)
				.where(eq(submission.id, entry.submissionId!));
	if (
		!direct &&
		(!change ||
			change.documentId !== entry.documentId ||
			change.revision !== entry.revision ||
			(change.status !== 'waiting' && change.status !== 'agreed'))
	)
		return { skipped: 'gone' };
	const [doc] = await db
		.select({ title: document.title, version: document.version })
		.from(document)
		.where(eq(document.id, entry.documentId));
	if (!doc) return { skipped: 'gone' };

	const agreed = change?.status === 'agreed';
	const official = agreed || direct;
	const current = (await sectionsOf(db, entry.documentId)).map(({ id, text }) => ({ id, text }));
	let ownSections: (string | null)[];
	let ownKinds: (Step['kind'] | null)[];
	let ownReplaces: (string | null)[];
	let sections = current;
	if (official) {
		// Its steps are not kept once it is official: the snapshot says what it did. An edited or removed
		// step is the real section. A step it added has a made-up id in the change, and is a different
		// section now, named by the change's own 'section.added' entries, in the order of its steps.
		const entries = await db
			.select({ sectionId: event.sectionId, after: event.after })
			.from(event)
			.where(
				change
					? and(eq(event.submissionId, change.id), eq(event.type, 'section.added'))
					: and(
							eq(event.documentId, entry.documentId),
							eq(event.type, 'section.added'),
							eq(event.at, entry.enqueuedAt)
						)
			)
			.orderBy(asc(event.id));
		const addIndexes = own.flatMap((c, i) => (c.type === 'add' ? [i] : []));
		const named = pairAdded(
			addIndexes.map((i) => ({ after: own[i]!.after })),
			entries
		);
		ownSections = own.map((c, i) =>
			c.type === 'add' ? (named[addIndexes.indexOf(i)] ?? null) : c.sectionId
		);
		ownReplaces = own.map(() => null);
		ownKinds = own.map((c) => TYPE_TO_KIND[c.type]);
		if (agreed) {
			// The text it replaced is the step's `before`.
			const was = new Map(
				own
					.filter((c) => c.type === 'edit' || c.type === 'remove')
					.map((c) => [c.sectionId, c.before])
			);
			const addedIds = new Set(
				own.flatMap((c, i) => (c.type === 'add' && ownSections[i] ? [ownSections[i]] : []))
			);
			sections = current
				.filter((s) => !addedIds.has(s.id))
				.map((s) => {
					const before = was.get(s.id);
					return typeof before === 'string' ? { id: s.id, text: before } : s;
				});
		}
	} else {
		const steps = await db
			.select({
				sectionId: submissionStep.sectionId,
				kind: submissionStep.kind,
				afterId: submissionStep.afterId,
				after: submissionStep.after,
				replaces: submissionStep.replaces
			})
			.from(submissionStep)
			.where(eq(submissionStep.submissionId, change!.id))
			.orderBy(asc(submissionStep.place));
		// Taking a step out keeps the revision: the snapshot must still be the steps the change has.
		if (!stepsMatch(own, steps)) return { skipped: 'gone' };
		ownSections = steps.map((s) => s.sectionId);
		ownKinds = steps.map((s) => s.kind);
		ownReplaces = steps.map((s) => s.replaces);
	}

	// Who made the change. A direct change is made of entries of its own moment: the person behind them.
	let author: string | null = change?.accountId ?? null;
	if (direct) {
		const mine = ownSections.filter((x): x is string => x !== null);
		const [made] =
			mine.length === 0
				? []
				: await db
						.select({ label: event.actorLabel })
						.from(event)
						.where(
							and(
								eq(event.documentId, entry.documentId),
								eq(event.at, entry.enqueuedAt),
								inArray(event.type, LINE_ENTRIES),
								inArray(event.sectionId, mine)
							)
						)
						.orderBy(asc(event.id))
						.limit(1);
		author = made
			? await accountOfLabel(db, entry.organizationId, made.label)
			: mine[0]
				? await lastEditorOf(db, entry.documentId, entry.organizationId, mine[0])
				: null;
	}

	// The other waiting changes of other people, in the order they are settled.
	const waiting = await waitingOn(db, entry.documentId);
	const others = waiting
		.filter((w) => w.id !== change?.id && w.accountId !== author)
		.slice(0, MOST_OTHER_CHANGES);
	const rows =
		others.length === 0
			? []
			: await db
					.select()
					.from(submissionStep)
					.where(
						inArray(
							submissionStep.submissionId,
							others.map((o) => o.id)
						)
					)
					.orderBy(asc(submissionStep.submissionId), asc(submissionStep.place));
	const refs = new Map<string, OtherRef>();
	const changes: Change[] = [...own];
	others.forEach((o, k) => {
		const mine = rows.filter((r) => r.submissionId === o.id);
		asChanges(mine, o.revisionReason ?? o.reason).forEach((c, j) => {
			const row = mine[j];
			// A move gives no words to compare, and a step with none has nothing to clash.
			if (!row || c.type === 'move' || changeText(c).trim() === '') return;
			const id = `w${k + 1}${c.id}`;
			changes.push({ ...c, id });
			refs.set(id, {
				submissionId: o.id,
				accountId: o.accountId,
				reason: o.revisionReason ?? o.reason,
				sectionId: row.sectionId,
				kind: row.kind,
				replaces: row.replaces,
				text: changeText(c)
			});
		});
	});

	return {
		input: { document: { title: doc.title, sections }, changes },
		own,
		ownSections,
		ownKinds,
		ownReplaces,
		author,
		others: refs,
		submission: change
			? {
					id: change.id,
					accountId: change.accountId,
					reason: change.revisionReason ?? change.reason,
					revision: change.revision,
					status: change.status
				}
			: null,
		reason: (change ? (change.revisionReason ?? change.reason) : null) ?? own[0]?.reason ?? '',
		official,
		waiting,
		title: doc.title,
		version: doc.version
	};
}

/** One clash between a step of the change and something else, ready to be written. */
export type Pair = {
	ownIndex: number;
	ownSectionId: string;
	ownText: string;
	changeQuote: string;
	otherQuote: string;
	why: string;
	other: { line: true; sectionId: string; text: string } | { line: false; ref: OtherRef };
};

/**
 * The checker's pairs, as pairs between a step of this change and an official line or another change's
 * step. Dropped: a pair inside one change, a pair that does not name this change at all (the other
 * change has its own check), a pair a same-step clash already
 * covers (`covered`). The step is found again by its place in the change (`stepOf`), never by what the
 * checker says about it.
 */
export function pairsOf(
	p: Prepared,
	contradictions: Contradiction[],
	/** Whether a same-step clash covers the pair: the step the own step stands for, and the other's step. */
	covered: (coverSectionId: string, other: OtherRef) => boolean
): { pairs: Pair[]; covered: Set<number> } {
	const officialText = new Map(p.input.document.sections.map((s) => [s.id, s.text]));
	const ownIndex = (id: string) => stepOf(id, p.own.length);
	const pairs: Pair[] = [];
	const held = new Set<number>();
	for (const c of contradictions) {
		let i = ownIndex(c.change);
		let other = c.other;
		let ownQuote = c.changeQuote;
		let otherQuote = c.otherQuote;
		if (i === null) {
			// The checker may name the pair the other way round.
			i = ownIndex(c.other);
			if (i === null) continue;
			other = c.change;
			ownQuote = c.otherQuote;
			otherQuote = c.changeQuote;
		}
		if (ownIndex(other) !== null) continue;
		const step = p.own[i];
		const sectionId = p.ownSections[i];
		if (!step || !sectionId) continue;
		const kind = p.ownKinds[i];
		// A new step that takes the place of another counts as a version of that step, as in a same-step clash.
		const stands = p.ownReplaces[i] ?? sectionId;
		const replaces = kind === 'edited' || kind === 'removed' || p.ownReplaces[i] != null;
		const ref = p.others.get(other);
		const line = officialText.get(other);
		let target: Pair['other'];
		if (ref) {
			if (
				replaces &&
				(ref.kind === 'edited' || ref.kind === 'removed' || ref.replaces !== null) &&
				covered(stands, ref)
			) {
				held.add(i);
				continue;
			}
			target = { line: false, ref };
		} else if (line !== undefined) {
			target = { line: true, sectionId: other, text: line };
		} else continue;
		pairs.push({
			ownIndex: i,
			ownSectionId: sectionId,
			ownText: changeText(step),
			changeQuote: ownQuote,
			otherQuote,
			why: c.why,
			other: target
		});
	}
	return { pairs, covered: held };
}
