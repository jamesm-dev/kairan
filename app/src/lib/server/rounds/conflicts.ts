/**
 * The clashes on a document as one reader may see them, for Conflicts beside it (ADR-0020; epic "Document
 * Activity Panel"): every version of the step with who wants it and why, old against new, and what each
 * author answered. It only reads, and is bounded like Pending: at most CLASHES_SHOWN clashes, of each
 * SIDES_SHOWN versions, of each STEP_CHARACTERS a side, compared on the page's one budget.
 *
 * It asks nothing about access: `documentPending` has shown that they read the document.
 */
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import {
	relayMessage,
	checkerName,
	type Answer,
	type RelayParts,
	type Role,
	type WaitsFor
} from '#lib/clashes.ts';
import { compareText, type DiffBudget, type DiffLine } from '#lib/documents/diff.ts';
import { submissionStep, suggestion } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { STEP_CHARACTERS } from '#lib/server/documents/history.ts';
import { keeps, seenOf, settledByOf, waitsFor, type Clash, type Standing } from './clash.ts';
import type { TieBreaker } from '#lib/owners.ts';
import { offeredCombine, seenFor, standingOfFound, type FoundView } from './found.ts';
import { plainWords } from './merge.ts';

export type VersionShown = {
	/** The change it is in. */
	change: string;
	who: string;
	you: boolean;
	/** Why its author wants the change, or why they revised it. */
	reason: string;
	/** When it was written; null when that is not known (an official line with no entry to say). */
	at: Date | null;
	/** It takes the step out, instead of saying it in other words. */
	removes: boolean;
	lines: DiffLine[];
	/** Only the start of it is shown. */
	partial: boolean;
	/** Its author keeps it against every other version. False: they have not answered. */
	kept: boolean;
};

/** What is shown of a clash the checker found, besides the versions (ADR-0032). All of it is plain text. */
export type FoundShown = {
	/** The other side is an official line. */
	line: boolean;
	/** Both sides are official lines: nothing waits. */
	bothOfficial: boolean;
	/** The steps of the two versions, to mark unresolved where the document shows them. */
	unresolved: { sectionId: string; words: string }[];
	/** Each version whole, as it stands now, and the piece the checker quoted of it. */
	change: { words: string; quote: string };
	other: { words: string; quote: string };
	/** The checker's own reading, apart from anything a person wrote. */
	why: string;
	practice: boolean;
	checker: string;
	/** Which side the reader is on, if either. */
	you: Role | null;
	/** What each side answered. */
	sides: {
		role: Role;
		who: string;
		you: boolean;
		answer: Answer | null;
		/** Only shown for "not a clash", where everyone sees why. */
		reason: string | null;
	}[];
	/** What the reader is told of the other side, in separate parts. Null: they are on neither side. */
	relay: RelayParts | null;
	/** A combined version the checker offered, if any. */
	proposal: { text: string; practice: boolean } | null;
	outcome: WaitsFor['outcome'];
	/** The people it still waits for, by label. */
	waitsFor: string[];
	/** The reader would break a tie as the document's owner or the creator, and must say why. */
	reasonRequired: boolean;
	/** Who settles it when the sides cannot agree, for everyone's page: the document's owner (with the team owner), the team owner, or the creator when there is neither. */
	settledBy: TieBreaker;
	/** The reader may say it is not a clash: a side, the team owner or the document's creator. */
	mayDismiss: boolean;
};

export type ClashShown = {
	/** The step's id, with which an answer names the clash; for one the checker found, its own id. */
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
	/** A combined version the checker offered, if any: for a found clash and a same-step one alike. */
	proposal: { text: string; practice: boolean } | null;
	/** Set for a clash the checker found. */
	found: FoundShown | null;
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

	const proposals = new Map(
		await Promise.all(
			shown.map(
				async ({ clash }) =>
					[
						clash.sectionId,
						await offeredCombine(db, clash.sides[0]!.change.documentId, clash.sectionId, null)
					] as const
			)
		)
	);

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
			stuck: kept.every(Boolean),
			proposal: proposals.get(clash.sectionId) ?? null,
			found: null
		};
	});
}

/**
 * The open clashes the checker found, as one reader may see them: both versions as they stand, the checker's
 * reading apart and marked, what each side answered, and what the reader is told of the other side.
 * `breaks`: the reader settles ties here (the owner, or the creator when there is no owner).
 */
export async function foundClashesShown(
	db: Db,
	views: FoundView[],
	reader: {
		id: string;
		breaks: boolean;
		/** Breaking a tie here takes a reason everyone sees: the document's owner and the creator. */
		reasonRequired: boolean;
		/** The reader's standing on the document: team owner, document owner, creator, and whether the team still has an owner. */
		standing: Standing;
		name: (accountId: string) => { who: string; you: boolean };
	},
	/** The document's steps as they are. */
	current: { id: string; text: string }[],
	budget: DiffBudget
): Promise<ClashShown[]> {
	const shown = views
		.map((view) => ({ view, tie: standingOfFound(view, reader.id, reader.breaks) }))
		.sort((a, b) => Number(b.tie.forYou) - Number(a.tie.forYou))
		.slice(0, CLASHES_SHOWN);
	if (shown.length === 0) return [];
	const offered = await db
		.select({
			foundClashId: suggestion.foundClashId,
			text: suggestion.text,
			practice: suggestion.practice
		})
		.from(suggestion)
		.where(
			and(
				eq(suggestion.documentId, shown[0]!.view.clash.documentId),
				inArray(
					suggestion.foundClashId,
					shown.map(({ view }) => view.clash.id)
				),
				sql`${suggestion.kind} = 'combined' and ${suggestion.state} = 'offered'`
			)
		)
		.orderBy(desc(suggestion.at));
	const cut = (text: string | null) => text && text.slice(0, STEP_CHARACTERS);
	const person = (accountId: string | null) =>
		accountId ? reader.name(accountId) : { who: 'Nobody', you: false };

	return shown.map(({ view, tie }): ClashShown => {
		const c = view.clash;
		const mine = view.sides.find((s) => s.accountId === reader.id) ?? null;
		const textOf = (role: Role) => (role === 'change' ? c.changeText : c.otherText);
		const changeOf = (role: Role) => (role === 'change' ? view.change : view.other);
		const sectionOf = (role: Role) => (role === 'change' ? c.sectionId : c.otherSectionId);
		const versionOf = (role: Role): VersionShown => {
			const side = view.sides.find((s) => s.role === role)!;
			const change = changeOf(role);
			const text = textOf(role);
			// A waiting change is shown against the step as it is; an official line, as it stands.
			const before = change ? (current.find((s) => s.id === sectionOf(role))?.text ?? null) : text;
			return {
				change: change?.id ?? '',
				...person(side.accountId),
				reason: change ? (change.revisionReason ?? change.reason) : '',
				at:
					(change ? (change.revisedAt ?? change.submittedAt) : null) ??
					(role === 'change' ? view.changeLineAt : view.lineAt) ??
					null,
				removes: false,
				lines: compareText(cut(before), cut(text), budget),
				partial: text.length > STEP_CHARACTERS,
				kept: side.answer?.kind === 'kept'
			};
		};
		const order: Role[] = mine?.role === 'change' ? ['other', 'change'] : ['change', 'other'];
		const other: Role | null = mine ? (mine.role === 'change' ? 'other' : 'change') : null;
		const otherSide = other ? view.sides.find((s) => s.role === other)! : null;
		const proposal = offered.find((o) => o.foundClashId === c.id) ?? null;
		return {
			id: c.id,
			seen: seenFor(c, mine?.role ?? null),
			versions: order.map(versionOf),
			more: 0,
			yours: mine
				? {
						change: changeOf(mine.role)?.id ?? '',
						words: ownWords(c, mine.role),
						kept: mine.answer?.kind === 'kept'
					}
				: null,
			forYou: tie.forYou,
			held: view.change?.heldAt != null,
			stuck: tie.outcome === 'stuck',
			proposal: proposal ? { text: proposal.text, practice: proposal.practice } : null,
			found: {
				line: view.other === null,
				bothOfficial: view.change === null && view.other === null,
				unresolved: [
					{ sectionId: c.sectionId, words: c.changeText },
					{ sectionId: c.otherSectionId, words: c.otherText }
				],
				change: { words: c.changeText, quote: c.changeQuote },
				other: { words: c.otherText, quote: c.otherQuote },
				why: c.why,
				practice: c.practice,
				checker: checkerName(c.practice ? 'practice' : 'claude'),
				you: mine?.role ?? null,
				sides: view.sides.map((s) => ({
					role: s.role,
					...person(s.accountId),
					answer: s.answer?.kind ?? null,
					reason: s.answer?.kind === 'not_a_clash' ? (s.answer.reason ?? null) : null
				})),
				relay:
					mine && other && otherSide
						? relayMessage({
								forSide: person(mine.accountId).who,
								otherLabel: person(otherSide.accountId).who,
								otherWords: textOf(other),
								otherReason: changeOf(other)
									? (changeOf(other)!.revisionReason ?? changeOf(other)!.reason)
									: null,
								why: c.why,
								checker: c.practice ? 'practice' : 'claude'
							})
						: null,
				proposal: proposal ? { text: proposal.text, practice: proposal.practice } : null,
				outcome: tie.outcome,
				waitsFor: tie.labels,
				reasonRequired: reader.reasonRequired,
				settledBy: settledByOf(reader.standing),
				mayDismiss:
					mine !== null ||
					reader.standing.owner ||
					reader.standing.documentOwner ||
					reader.standing.creator
			}
		};
	});
}

/** A side's own words, to write others from: without the step's number or bullet. Not for one too long to show. */
const ownWords = (c: { changeText: string; otherText: string }, role: Role) => {
	const words = role === 'change' ? c.changeText : c.otherText;
	return words.length > STEP_CHARACTERS ? '' : plainWords(words);
};
