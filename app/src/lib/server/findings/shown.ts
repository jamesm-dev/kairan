/**
 * What the clash checker found, as people are shown it (ADR-0008, ADR-0031, ADR-0032): for every waiting
 * change and each of its steps, where it stands with the checker, which checker it was, the labels it gave
 * and the quotes of any clash it found. Only a reading: nothing here changes state.
 *
 * Rules: the actor is looked up on every call and asked of `#lib/server/access`; someone who cannot read the
 * document gets NOT_FOUND, as every other read refuses. A wording suggestion is shown only to the author of
 * its change; the wording pass only to people who can edit the document. The checker is passed in (it is
 * chosen in one place, `mediator/choose.ts`), so this file reads no setting and no clock.
 */
import { and, desc, eq, inArray } from 'drizzle-orm';
import { checkerName, statusWords, type Checker } from '#lib/clashes.ts';
import { heldFor, type Limits } from '#lib/server/checks/costs.ts';
import {
	checkEntry,
	document,
	finding,
	foundClash,
	submissionStep,
	suggestion
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { NOT_FOUND, problem, type Done } from '#lib/server/team/index.ts';
import { lastEditorOf } from '#lib/server/documents/last-editor.ts';
import { sectionsOf } from '#lib/server/editor/rewrite.ts';
import { reader, waitingOn } from '#lib/server/rounds/index.ts';
import { fittedWords } from './suggestions.ts';
import { versionOf } from '#lib/server/rounds/merge.ts';

/** Which checker is in use, as `chooseMediator` decides. */
export type CheckerInUse = 'off' | Checker;
export type FindingLabel = 'contradiction' | 'wording' | 'addition';

export type FoundQuote = {
	id: string;
	/** The words of this step the checker quoted, exactly. */
	words: string;
	/** The words of the other side it quoted, exactly. */
	otherWords: string;
	/** The checker's own reading: show it marked as the checker's, apart from anything people wrote. */
	why: string;
	/** The practice checker found it: show that. */
	practice: boolean;
};

export type WordingOffer = {
	id: string;
	/** The step's words as they were when this was suggested. */
	seen: string;
	text: string;
	practice: boolean;
};

export type StepChecked = {
	sectionId: string;
	kind: 'edited' | 'added' | 'removed' | 'moved';
	status: string;
	findings: { label: FindingLabel; practice: boolean }[];
	clashes: FoundQuote[];
	/** Only for the author of the change, and only while it still matches the step. */
	wording: WordingOffer | null;
};

export type ChangeChecked = {
	submissionId: string;
	revision: number;
	/** The words the pages use: "Checking", "Checked for clashes"… */
	status: string;
	entry: 'unchecked' | 'checking' | 'checked';
	/** Which checker looked at it; null while nothing has. */
	checker: Checker | null;
	/** Its name, as it is signed in the record. */
	checkerName: string | null;
	practice: boolean;
	steps: StepChecked[];
};

export type PassOffer = {
	id: string;
	practice: boolean;
	at: Date;
	/** How many steps it tidies: the rows of one pass are one offer. */
	steps: number;
};

/** Wording for an official line, offered to the person who last edited it. */
export type LineOffer = {
	id: string;
	sectionId: string;
	seen: string;
	text: string;
	practice: boolean;
};

export type ChecksShown = {
	changes: ChangeChecked[];
	pass: PassOffer | null;
	lines: LineOffer[];
};

const ENTRY = {
	waiting: 'unchecked',
	failed: 'unchecked',
	taken: 'checking',
	done: 'checked'
} as const;

/** Waiting for a worker: waiting, or taken by a worker whose time has run out. */
const waits = (e: { status: string; takenUntil: Date | null }, now: Date | undefined) =>
	e.status === 'waiting' ||
	(e.status === 'taken' && !!now && (e.takenUntil?.getTime() ?? 0) <= now.getTime());

export async function checksShown(
	db: Db,
	actorId: string,
	documentId: string,
	checker: CheckerInUse,
	/** Kairan's ceilings and the time: given, a change whose check a monthly limit holds says so (ADR-0040). */
	limits?: Limits
): Promise<Done<ChecksShown>> {
	const who = await reader(db, actorId, documentId);
	if (!who) return problem(NOT_FOUND);

	const waiting = await waitingOn(db, documentId);
	const ids = waiting.map((w) => w.id);
	const mediatorOff = checker === 'off';

	// The newest check for each change, at the revision it is now.
	const entries =
		ids.length === 0
			? []
			: await db
					.select()
					.from(checkEntry)
					.where(and(inArray(checkEntry.submissionId, ids), eq(checkEntry.kind, 'check')))
					.orderBy(desc(checkEntry.enqueuedAt), desc(checkEntry.id));
	const newest = new Map<string, (typeof entries)[number]>();
	for (const e of entries) {
		const change = waiting.find((w) => w.id === e.submissionId);
		if (change && e.revision === change.revision && !newest.has(change.id))
			newest.set(change.id, e);
	}

	const entryIds = [...newest.values()].map((e) => e.id);
	const findings =
		entryIds.length === 0
			? []
			: await db.select().from(finding).where(inArray(finding.checkId, entryIds));
	const clashes =
		ids.length === 0
			? []
			: await db.select().from(foundClash).where(inArray(foundClash.submissionId, ids));
	const steps =
		ids.length === 0
			? []
			: await db
					.select()
					.from(submissionStep)
					.where(inArray(submissionStep.submissionId, ids))
					.orderBy(submissionStep.submissionId, submissionStep.place);
	// Wording suggestions belong to their change's author alone.
	// Only while they still hold the right to edit: taking it would revise their change.
	const mine = who.permissions.has('doc:edit')
		? waiting.filter((w) => w.accountId === actorId).map((w) => w.id)
		: [];
	const offers =
		mine.length === 0
			? []
			: await db
					.select()
					.from(suggestion)
					.where(
						and(
							eq(suggestion.kind, 'wording'),
							eq(suggestion.state, 'offered'),
							eq(suggestion.documentId, documentId),
							inArray(suggestion.submissionId, mine)
						)
					)
					.orderBy(desc(suggestion.at), desc(suggestion.id));

	const heldBy =
		limits && !mediatorOff && [...newest.values()].some((e) => waits(e, limits.now))
			? await heldFor(db, who.member.organizationId, limits)
			: null;
	const changes = waiting.map((change): ChangeChecked => {
		const e = newest.get(change.id);
		// Done with no checker was finished quietly (superseded, revised or skipped): it never checked anything.
		const state =
			e && !(e.status === 'done' && !e.checker)
				? e.status === 'taken' && limits && waits(e, limits.now)
					? 'unchecked'
					: ENTRY[e.status]
				: 'unchecked';
		const by = state === 'checked' ? e!.checker : null;
		const status = statusWords({
			entry: state,
			checker: by,
			mediatorOff,
			heldBy: e && waits(e, limits?.now) ? heldBy : null,
			failure:
				e?.status !== 'failed'
					? null
					: e.error === 'too_large'
						? 'tooLarge'
						: e.error === 'answer_unusable'
							? 'unusable'
							: null
		});
		const own = steps.filter((s) => s.submissionId === change.id);
		const found = e ? findings.filter((f) => f.checkId === e.id) : [];
		return {
			submissionId: change.id,
			revision: change.revision,
			status,
			entry: state,
			checker: by,
			checkerName: by ? checkerName(by) : null,
			practice: by === 'practice' || found.some((f) => f.practice),
			steps: own.map((s): StepChecked => {
				// Only the newest offer for the step, and only while it was made for the step as it is.
				const newest = offers.find(
					(o) => o.submissionId === change.id && o.sectionId === s.sectionId
				);
				const offer =
					newest && newest.seen !== null && newest.seen === versionOf(own, s.sectionId)
						? newest
						: undefined;
				return {
					sectionId: s.sectionId,
					kind: s.kind,
					status,
					findings: found
						.filter((f) => f.sectionId === s.sectionId)
						.map((f) => ({ label: f.label, practice: f.practice })),
					clashes: clashes
						.filter(
							(c) =>
								c.submissionId === change.id &&
								c.revision === change.revision &&
								c.sectionId === s.sectionId
						)
						.map((c) => ({
							id: c.id,
							words: c.quote,
							otherWords: c.otherQuote,
							why: c.why,
							practice: c.practice
						})),
					wording: offer
						? { id: offer.id, seen: offer.seen!, text: offer.text, practice: offer.practice }
						: null
				};
			})
		};
	});

	// The wording pass is offered to people who can edit, for the document as it is now.
	let pass: PassOffer | null = null;
	if (who.permissions.has('doc:edit')) {
		const [doc] = await db
			.select({ version: document.version, archivedAt: document.archivedAt })
			.from(document)
			.where(eq(document.id, documentId));
		// An archived document cannot be edited, so nothing is offered on it.
		const rows =
			doc && !doc.archivedAt
				? await db
						.select()
						.from(suggestion)
						.where(
							and(
								eq(suggestion.kind, 'pass'),
								eq(suggestion.state, 'offered'),
								eq(suggestion.documentId, documentId),
								eq(suggestion.baseVersion, doc.version)
							)
						)
						.orderBy(desc(suggestion.at), desc(suggestion.id))
				: [];
		const [first] = rows;
		if (first)
			pass = {
				id: first.id,
				practice: rows.some((r) => r.practice),
				at: first.at,
				steps: rows.length
			};
	}

	// Wording for an official line (a direct change, or a change agreed before its check) goes to the person
	// who last edited that line, while the line still says what the checker read.
	const lines: LineOffer[] = [];
	if (who.permissions.has('doc:edit')) {
		const [doc] = await db
			.select({ organizationId: document.organizationId, archivedAt: document.archivedAt })
			.from(document)
			.where(eq(document.id, documentId));
		if (doc?.organizationId && !doc.archivedAt) {
			const waitingIds = new Set(ids);
			const rows = (
				await db
					.select()
					.from(suggestion)
					.where(
						and(
							eq(suggestion.kind, 'wording'),
							eq(suggestion.state, 'offered'),
							eq(suggestion.documentId, documentId)
						)
					)
					.orderBy(desc(suggestion.at), desc(suggestion.id))
			).filter((r) => r.sectionId && !(r.submissionId && waitingIds.has(r.submissionId)));
			const sections = rows.length > 0 ? await sectionsOf(db, documentId) : [];
			const done = new Set<string>();
			const editors = new Map<string, Awaited<ReturnType<typeof lastEditorOf>>>();
			for (const row of rows) {
				// Only the newest offer for a line.
				if (done.has(row.sectionId!)) continue;
				done.add(row.sectionId!);
				const line = sections.find((x) => x.id === row.sectionId);
				if (!line || row.seen !== line.text || fittedWords(row.text, line.text) === null) continue;
				if (!editors.has(line.id))
					editors.set(line.id, await lastEditorOf(db, documentId, doc.organizationId, line.id));
				const last = editors.get(line.id);
				if (last?.accountId !== actorId) continue;
				lines.push({
					id: row.id,
					sectionId: line.id,
					seen: line.text,
					text: row.text,
					practice: row.practice
				});
			}
		}
	}
	return { ok: true, changes, pass, lines };
}
