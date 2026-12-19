/**
 * A draft that knows the ground moved (ADR-0038 rules 11, 13 and 14). A draft keeps the official text it was
 * written against (`draft.baseText`), so three things can be told without keeping anyone's words anywhere
 * else: which steps it changes (`touched`, read by the notices), what became official since (`changedSince`),
 * and how to put its changes on the newer text (`together`). Nothing here writes the record: the submission
 * itself shows what it replaces.
 *
 * The base's steps are paired with the steps the document has now by `diffBlocks`, and what likeness leaves over
 * by the record: a step's id stays through its edits, so a section whose own `section.edited` entry starts from
 * a base step's exact words is that step. A base step the document no longer has gets an id that starts with GONE
 * and is never a section.
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, inArray, type SQL } from 'drizzle-orm';
import { diffBlocks, splitBlocks, type BlockKind } from '#lib/documents/markdown/index.ts';
import { event } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { putTogether } from '#lib/server/rounds/index.ts';
import {
	fingerprints,
	sameWords,
	stepsOf,
	stillFits,
	versionOf,
	withoutStep,
	wordsOf as stepWords,
	type Step
} from '#lib/server/rounds/merge.ts';
import { arrange, wordsOf } from './rewrite.ts';
import type { Section } from './sections.ts';

export type Block = { id: string; kind: BlockKind; text: string };

/** The start of the made-up id of a base step the document no longer has. */
export const GONE = 'gone:';

/** How many steps "what changed since" lists; the rest are counted. */
export const SINCE_SHOWN = 20;

/** Entries of this document after the base, when it is known when that was: the event_document index serves it. */
const afterBase = (documentId: string, baseEventId: number | null): SQL[] => [
	eq(event.documentId, documentId),
	...(baseEventId === null ? [] : [gt(event.id, baseEventId)])
];

/** At most this many steps are looked up in the record to tell where a base step went. */
const LOOKED_UP = 200;

/** The base text's steps, each with the id it has in the document now where it can be told. */
export async function baseSteps(
	db: Db,
	documentId: string,
	current: Section[],
	baseText: string,
	baseEventId: number | null = null
): Promise<Block[]> {
	if (current.map((s) => s.text).join('') === baseText)
		return current.map(({ id, kind, text }) => ({ id, kind, text }));
	const blocks = splitBlocks(baseText);
	const order = arrange(current, diffBlocks(current, baseText));
	const paired =
		order.length === blocks.length && order.every((o, i) => o.text === blocks[i]!.text);
	const ids = blocks.map((_, i) => (paired ? order[i]!.id : null));
	// What likeness did not pair: a step reworded past recognition keeps its id, and its entry says what it was.
	const used = new Set(ids.filter((id) => id !== null));
	const loose = current.filter((c) => !used.has(c.id)).slice(0, LOOKED_UP);
	if (loose.length > 0 && ids.some((id) => id === null)) {
		const edits = await db
			.select({ sectionId: event.sectionId, before: event.before })
			.from(event)
			.where(
				and(
					...afterBase(documentId, baseEventId),
					eq(event.type, 'section.edited'),
					inArray(
						event.sectionId,
						loose.map((c) => c.id)
					)
				)
			)
			.orderBy(desc(event.id))
			.limit(LOOKED_UP * 10);
		// Each loose section goes to its newest edit that starts from a base step nothing paired, once each.
		const open = new Map<string, { at: number[]; next: number }>();
		blocks.forEach((b, i) => {
			if (ids[i] !== null) return;
			const slot = open.get(b.text) ?? { at: [], next: 0 };
			slot.at.push(i);
			open.set(b.text, slot);
		});
		const taken = new Set<string>();
		for (const e of edits) {
			const slot = e.before === null ? undefined : open.get(e.before);
			if (!e.sectionId || taken.has(e.sectionId) || !slot || slot.next >= slot.at.length) continue;
			taken.add(e.sectionId);
			ids[slot.at[slot.next++]!] = e.sectionId;
		}
	}
	return blocks.map((b, i) => ({ id: ids[i] ?? `${GONE}${i}`, kind: b.kind, text: b.text }));
}

/**
 * The ids of the steps `text` changes against `base`: reworded, taken out or moved. A step only renumbered, or
 * with other blank space, is not changed; a new step has no id yet and is not counted. One diff.
 */
export function touchedSteps(base: Block[], text: string): string[] {
	const ids = new Set<string>();
	for (const c of diffBlocks(base, text)) {
		if (c.type === 'add') continue;
		if (c.type === 'edit' && (c.layoutOnly || wordsOf(c.before) === wordsOf(c.after))) continue;
		if (!c.id.startsWith(GONE)) ids.add(c.id);
	}
	return [...ids];
}

/** What a step was and is, where it changed in its words (not its number or blank space). */
export type StepChange = { id: string | null; before: string | null; after: string | null };

/** The steps whose words differ between the base and the document now; `id` is null for one that is gone. */
export function changedSteps(base: Block[], current: Section[]): StepChange[] {
	const was = new Map(base.map((b) => [b.id, b.text]));
	const now = new Set(current.map((c) => c.id));
	const out: StepChange[] = [];
	for (const c of current) {
		const before = was.get(c.id);
		if (before === undefined) out.push({ id: c.id, before: null, after: c.text });
		else if (wordsOf(before) !== wordsOf(c.text)) out.push({ id: c.id, before, after: c.text });
	}
	for (const b of base) if (!now.has(b.id)) out.push({ id: null, before: b.text, after: null });
	return out;
}

/** The newest official entry about a step: who, when and why. */
export type Official = { who: string; at: Date; why: string | null };

/**
 * The newest entry that put each of these steps' words in place, by step id. Official entries only
 * (`section.edited` or `section.added`; a change that still waits writes none), this document's, and not the
 * ones that only renumber. One read, for at most the steps asked about.
 */
export async function lastOfficial(
	db: Db,
	documentId: string,
	sectionIds: string[],
	baseEventId: number | null = null
): Promise<Map<string, Official>> {
	const out = new Map<string, Official>();
	if (sectionIds.length === 0) return out;
	const rows = await db
		.select({
			sectionId: event.sectionId,
			who: event.actorLabel,
			at: event.at,
			why: event.reason,
			before: event.before,
			after: event.after
		})
		.from(event)
		.where(
			and(
				...afterBase(documentId, baseEventId),
				inArray(event.sectionId, sectionIds),
				inArray(event.type, ['section.edited', 'section.added'])
			)
		)
		.orderBy(desc(event.id))
		.limit(SINCE_SHOWN * 10);
	for (const r of rows) {
		if (!r.sectionId || out.has(r.sectionId)) continue;
		if (r.before !== null && r.after !== null && wordsOf(r.before) === wordsOf(r.after)) continue;
		out.set(r.sectionId, { who: r.who, at: r.at, why: r.why });
	}
	return out;
}

export type SinceStep = StepChange & { official: Official | null };
export type Since = { steps: SinceStep[]; more: number };

/**
 * What became official since the base: for each step that changed, who, when, why, the old words and the new.
 * Shows the first SINCE_SHOWN steps and counts the rest (`more`). The newest official entry of a step whose words
 * differ from the base is one made after the base, so no entry is read that is older. A step taken out is told by
 * the newest removal of those words.
 */
export async function changedSince(
	db: Db,
	documentId: string,
	base: Block[],
	current: Section[],
	baseEventId: number | null = null
): Promise<Since> {
	const all = changedSteps(base, current);
	const shown = all.slice(0, SINCE_SHOWN);
	const found = await lastOfficial(
		db,
		documentId,
		shown.flatMap((s) => (s.id ? [s.id] : [])),
		baseEventId
	);
	const gone = shown.filter((s) => s.id === null);
	const removals = gone.length
		? await db
				.select({ who: event.actorLabel, at: event.at, why: event.reason, before: event.before })
				.from(event)
				.where(and(...afterBase(documentId, baseEventId), eq(event.type, 'section.removed')))
				.orderBy(desc(event.id))
				.limit(SINCE_SHOWN * 5)
		: [];
	// Newest first: the first removal of some words is the one that tells. Each removal's words are worked out once.
	type Row = (typeof removals)[number];
	const exact = new Map<string, Row>();
	const loose = new Map<string, Row>();
	for (const r of removals) {
		if (r.before === null) continue;
		if (!exact.has(r.before)) exact.set(r.before, r);
		const w = stepWords(r.before);
		if (!loose.has(w)) loose.set(w, r);
	}
	const removedAs = (before: string | null) =>
		before === null ? null : (exact.get(before) ?? loose.get(stepWords(before)) ?? null);
	return {
		steps: shown.map((s) => ({
			...s,
			official: s.id ? (found.get(s.id) ?? null) : removedAs(s.before)
		})),
		more: all.length - shown.length
	};
}

/** A step both the draft and someone else changed: the two stand side by side until the author picks one. */
export type Clash = {
	id: string;
	/** The step as the draft started. */
	base: string;
	/** The draft's version; null when the draft takes the step out. */
	mine: string | null;
	/** The version that is official now; null when someone took it out. */
	theirs: string | null;
};

export type Choice = 'mine' | 'theirs';

export type Together = {
	/** Every step both changed, with or without a choice. */
	clashes: Clash[];
	/** The ids of those still without a choice: nothing is put together until there are none. */
	unresolved: string[];
	/** The draft's text on the newer version. Null while a choice is missing, or when it cannot be made. */
	text: string | null;
	/** True when every choice is made and the changes still do not fit the newer text. */
	cannot: boolean;
};

/**
 * The draft's changes made again on the document as it is now (ADR-0038 rule 13). A step the draft did not
 * change takes the newer official words; a step only the draft changed keeps the draft's; a step both changed
 * is a clash, and `choices` says whose words stay (`mine`: the draft's, replacing the newer; `theirs`: the
 * official's, so the draft's words for that step go). Where both made the same words there is no clash.
 */
export function together(
	base: Block[],
	draftText: string,
	current: Section[],
	choices: ReadonlyMap<string, Choice>
): Together {
	const changes = diffBlocks(base, draftText);
	const order = arrange(base, changes);
	let steps = stepsOf(base, changes, order).steps;
	const now = new Map(current.map((c) => [c.id, fingerprints(c.text)]));
	const there = new Map(current.map((c) => [c.id, c]));
	const clashes: Clash[] = [];
	const unresolved: string[] = [];
	for (const s of [...steps]) {
		if (s.kind === 'added') continue;
		// By id and kind, not by object: removing a step makes copies of the ones that came after it.
		const same = (x: Step) => x.sectionId === s.sectionId && x.kind === s.kind;
		const official = there.get(s.sectionId);
		if (s.kind === 'moved') {
			// A move does not depend on the step's words: it is made where the step still is.
			if (official) steps = steps.map((x) => (same(x) ? { ...x, words: null } : x));
			continue;
		}
		if (stillFits(now, s)) continue;
		// What the draft makes of the step: its words, or, for one it rewords past recognition (a step out and another in
		// its place), the words that stand there; null only when it takes the step out.
		const mine = versionOf(steps, s.sectionId);
		// Both said the same: nothing for anyone to choose.
		if (official && mine !== null && sameWords(official.text, mine)) {
			steps = withoutStep(steps, s.sectionId);
			continue;
		}
		if (!official && s.kind === 'removed' && mine === null) {
			steps = withoutStep(steps, s.sectionId);
			continue;
		}
		clashes.push({
			id: s.sectionId,
			base: s.before ?? '',
			mine,
			theirs: official?.text ?? null
		});
		const choice = choices.get(s.sectionId);
		if (choice === undefined) {
			unresolved.push(s.sectionId);
		} else if (choice === 'theirs') {
			steps = withoutStep(steps, s.sectionId);
		} else if (official) {
			// The draft's words stand, whatever the step says now: not asked to fit.
			steps = steps.map((x) => (same(x) ? { ...x, words: null } : x));
		} else if (s.kind === 'removed') {
			// Gone already, and the draft's words for it are the step that takes its place: that one stays.
			steps = steps.filter((x) => !same(x));
		} else {
			// Someone took the step out and the draft keeps it: it is put back, after the step before it that is still there.
			const at = order.findIndex((o) => o.id === s.sectionId);
			let afterId: string | null = null;
			for (let k = at - 1; k >= 0 && afterId === null; k--) {
				const id = order[k]!.id;
				if (id !== null && there.has(id)) afterId = id;
			}
			const back: Step = {
				...s,
				kind: 'added',
				sectionId: randomUUID(),
				before: null,
				words: null,
				makes: null,
				replaces: null,
				ownNumber: false,
				afterId,
				from: null,
				to: at
			};
			steps = steps.map((x) => (same(x) ? back : x));
		}
	}
	if (unresolved.length > 0) return { clashes, unresolved, text: null, cannot: false };
	const text = putTogether(current, steps);
	return { clashes, unresolved, text, cannot: text === null };
}

/** A step someone took out: which section it was, its words, who took it out and when. */
export type Removal = Official & { sectionId: string; before: string };

/**
 * For each of these words, the section whose removal had them, newest first: how a base step that is gone is told.
 * Exactly first, then with the numbers ignored (a step renumbered between the base and its removal). One read, and
 * each removal's words worked out once.
 */
export async function removedSectionsOf(
	db: Db,
	documentId: string,
	words: string[],
	baseEventId: number | null
): Promise<(string | null)[]> {
	if (words.length === 0) return [];
	const rows = await db
		.select({ sectionId: event.sectionId, before: event.before })
		.from(event)
		.where(and(...afterBase(documentId, baseEventId), eq(event.type, 'section.removed')))
		.orderBy(desc(event.id))
		.limit(LOOKED_UP);
	const exact = new Map<string, string>();
	const loose = new Map<string, string>();
	for (const r of rows) {
		if (r.before === null || r.sectionId === null) continue;
		if (!exact.has(r.before)) exact.set(r.before, r.sectionId);
		const w = stepWords(r.before);
		if (!loose.has(w)) loose.set(w, r.sectionId);
	}
	return words.map((t) => exact.get(t) ?? loose.get(stepWords(t)) ?? null);
}

/** The removal entries of these sections: one read, at most one entry (the newest) for each. */
export async function removalsOf(
	db: Db,
	documentId: string,
	sectionIds: string[]
): Promise<Removal[]> {
	if (sectionIds.length === 0) return [];
	const rows = await db
		.select({
			sectionId: event.sectionId,
			who: event.actorLabel,
			at: event.at,
			why: event.reason,
			before: event.before
		})
		.from(event)
		.where(
			and(
				eq(event.documentId, documentId),
				eq(event.type, 'section.removed'),
				inArray(event.sectionId, sectionIds.slice(0, LOOKED_UP))
			)
		)
		.orderBy(desc(event.id))
		.limit(LOOKED_UP);
	const seen = new Set<string>();
	return rows.flatMap((r) => {
		if (!r.sectionId || r.before === null || seen.has(r.sectionId)) return [];
		seen.add(r.sectionId);
		return [{ sectionId: r.sectionId, before: r.before, who: r.who, at: r.at, why: r.why }];
	});
}
