/**
 * The clashes on a document as one reader may see them, for Conflicts beside it (ADR-0020; epic "Document
 * Activity Panel"): every version of the step with who wants it and why, old against new, and what each
 * author answered. It only reads, and is bounded like Pending: at most CLASHES_SHOWN clashes, of each
 * SIDES_SHOWN versions, of each STEP_CHARACTERS a side, compared on the page's one budget.
 *
 * It asks nothing about access: `documentPending` has shown that they read the document.
 */
import { and, inArray, or, sql } from 'drizzle-orm';
import { compareText, type DiffBudget, type DiffLine } from '#lib/documents/diff.ts';
import { submissionStep } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { STEP_CHARACTERS } from '#lib/server/documents/history.ts';
import { keeps, seenOf, waitsFor, type Clash } from './clash.ts';
import { plainWords } from './merge.ts';

export type VersionShown = {
	/** The change it is in. */
	change: string;
	who: string;
	you: boolean;
	/** Why its author wants the change, or why they revised it. */
	reason: string;
	at: Date;
	/** It takes the step out, instead of saying it in other words. */
	removes: boolean;
	lines: DiffLine[];
	/** Only the start of it is shown. */
	partial: boolean;
	/** Its author keeps it against every other version. False: they have not answered. */
	kept: boolean;
};

export type ClashShown = {
	/** The step's id, with which an answer names the clash. */
	id: string;
	/** What is shown here, sent back with an answer. */
	seen: string;
	versions: VersionShown[];
	/** Versions beyond those shown. */
	more: number;
	/** The reader wrote one of them: the change it is in, and its words, to write others from. */
	yours: { change: string; words: string; kept: boolean } | null;
	/** It waits for the reader's answer. */
	forYou: boolean;
	/** A change in it would be official by now, were it not for the clash. */
	held: boolean;
	/** Every author keeps theirs, so only the team owner can settle it. */
	stuck: boolean;
};

export const CLASHES_SHOWN = 10;
export const SIDES_SHOWN = 8;

export async function clashesShown(
	db: Db,
	clashes: Clash[],
	reader: {
		id: string;
		/** The team owner. */
		manages: boolean;
		name: (accountId: string) => { who: string; you: boolean };
	},
	/** The document's steps as they are. */
	current: { id: string; text: string }[],
	budget: DiffBudget
): Promise<ClashShown[]> {
	// Those that wait for the reader first, then as the document has them.
	const shown = clashes
		.map((clash) => ({ clash, forYou: waitsFor(clash, reader.id, reader.manages) }))
		.sort((a, b) => Number(b.forYou) - Number(a.forYou))
		.slice(0, CLASHES_SHOWN);
	if (shown.length === 0) return [];
	const sections = shown.map(({ clash }) => clash.sectionId);
	const rows = await db
		.select({
			submissionId: submissionStep.submissionId,
			kind: submissionStep.kind,
			sectionId: submissionStep.sectionId,
			replaces: submissionStep.replaces,
			before: sql<string | null>`left(${submissionStep.before}, ${STEP_CHARACTERS + 1})`,
			after: sql<string | null>`left(${submissionStep.after}, ${STEP_CHARACTERS + 1})`
		})
		.from(submissionStep)
		.where(
			and(
				inArray(submissionStep.submissionId, [
					...new Set(shown.flatMap(({ clash }) => clash.sides.map((s) => s.change.id)))
				]),
				inArray(submissionStep.kind, ['edited', 'removed', 'added']),
				or(inArray(submissionStep.sectionId, sections), inArray(submissionStep.replaces, sections))
			)
		);
	const cut = (text: string | null) => text && text.slice(0, STEP_CHARACTERS);
	const long = (text: string | null) => (text?.length ?? 0) > STEP_CHARACTERS;

	return shown.map(({ clash, forYou }): ClashShown => {
		const versionIn = (changeId: string) => {
			const of = rows.filter((r) => r.submissionId === changeId);
			const own = of.find((r) => r.sectionId === clash.sectionId && r.kind !== 'added');
			const instead = of.find((r) => r.replaces === clash.sectionId);
			return { before: own?.before ?? null, after: own?.after ?? instead?.after ?? null };
		};
		const mine = clash.sides.filter((s) => s.change.accountId === reader.id);
		// The reader's own come last, under the ones they answer.
		const sides = [...clash.sides.filter((s) => !mine.includes(s)), ...mine];
		const kept = clash.sides.map((s) => keeps(clash, s));
		const own = mine[0];
		const official = current.find((s) => s.id === clash.sectionId)?.text ?? '';
		return {
			id: clash.sectionId,
			seen: seenOf(clash),
			versions: (sides.length > SIDES_SHOWN
				? [...sides.slice(0, SIDES_SHOWN - mine.length), ...mine].slice(0, SIDES_SHOWN)
				: sides
			).map((side): VersionShown => {
				const { before, after } = versionIn(side.change.id);
				return {
					change: side.change.id,
					...reader.name(side.change.accountId),
					reason: side.change.revisionReason ?? side.change.reason,
					at: side.change.revisedAt ?? side.change.submittedAt,
					removes: after === null,
					lines: compareText(cut(before), cut(after), budget),
					partial: long(before) || long(after),
					kept: keeps(clash, side)
				};
			}),
			more: Math.max(0, sides.length - SIDES_SHOWN),
			yours: own
				? {
						change: own.change.id,
						// A version too long to show is not written over from its start.
						words: long(versionIn(own.change.id).after)
							? ''
							: plainWords(versionIn(own.change.id).after ?? official),
						kept: mine.every((s) => keeps(clash, s))
					}
				: null,
			forYou,
			held: clash.sides.some((s) => s.change.heldAt !== null),
			stuck: kept.every(Boolean)
		};
	});
}
