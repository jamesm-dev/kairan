/**
 * Keeping a submitted change as its steps, and making it again later on a text that has moved on
 * (ADR-0018 rule 9, ADR-0019 rule 6). Pure: no database, no clock.
 *
 * A change is never made on words it was not written for: when a step it changes is not what it was, or
 * the step a new one comes after is gone, `mergeSteps` gives null and the change goes back to its author.
 * Everything else merges: the changes of one round each touch their own steps. List numbers and blank
 * lines are layout, not words: a list is renumbered around what was put in it. The number a list starts
 * with is the exception, when its author chose another (`ownNumber`).
 */
import { createHash, randomUUID } from 'node:crypto';
import { splitBlocks, type BlockKind, type Change } from '#lib/documents/markdown/index.ts';

export type Step = {
	kind: 'edited' | 'added' | 'removed' | 'moved';
	/** The step in the document; for a new one, a made-up id that only the steps after it name. */
	sectionId: string;
	before: string | null;
	after: string | null;
	/** One of the step's `fingerprints` when the change was written. Null for a new one. */
	words: string | null;
	/**
	 * For a step it rewords or takes out: the fingerprint of what stands there afterwards, so two changes
	 * that say the same are told from two that clash. Null: nothing stands there.
	 */
	makes: string | null;
	/**
	 * For a new step: the one it takes the place of, when the words are too different to be read as the
	 * same step reworded. To the people who wrote them they are two versions of one step.
	 */
	replaces: string | null;
	/**
	 * Its author chose its number: it starts a list, with another number than Kairan would give it ("16.
	 * December" made "17. December"). It is shown as a change, and kept, or the change goes back.
	 */
	ownNumber: boolean;
	/** For a new or moved step: the step it comes after. Null: it is the first. */
	afterId: string | null;
	from: number | null;
	to: number | null;
};

type Placed = { id: string | null; text: string };
type Current = { id: string; kind: BlockKind; text: string };

/** Blank lines before the text (only a document's first block has them). */
const LEAD = /^(?:[ \t]*\n)+/;
// A list number only with space or the end of the line after it: "1.5 ml" and "9.30 Open" are words.
const ORDERED = /^( {0,3})(\d{1,9})([.)])( +(?=\S)| *(?=\n|$))/;
/** Markdown reads a longer number as plain words, so a list cannot count past this one. */
const LAST_NUMBER = 999_999_999;

/** A list item with a number, taken apart. `offset`: how far its own content is indented. */
function numbered(body: string) {
	const m = ORDERED.exec(body);
	if (!m) return null;
	const [all, indent = '', digits = '', mark = '', gap = ''] = m;
	const offset =
		indent.length + digits.length + 1 + (gap.length >= 1 && gap.length <= 4 ? gap.length : 1);
	return {
		number: Number(digits),
		digits,
		indent,
		mark,
		gap,
		offset,
		rest: body.slice(all.length)
	};
}

/** The lines under an item's first one, moved `by` spaces: only those that belong to it by indent. */
const shifted = (rest: string, offset: number, by: number) =>
	by === 0
		? rest
		: rest
				.split('\n')
				.map((line, i) => {
					const spaces = /^ */.exec(line)![0].length;
					if (i === 0 || spaces < offset || line.trim() === '') return line;
					return by > 0 ? ' '.repeat(by) + line : line.slice(-by);
				})
				.join('\n');

/** The item with another number, what is nested in it still nested when the number is wider. */
function withNumber(body: string, number: number): string {
	const item = numbered(body);
	if (!item || item.number === number) return body;
	const digits = String(number);
	return `${item.indent}${digits}${item.mark}${item.gap}${shifted(item.rest, item.offset, digits.length - item.digits.length)}`;
}

const bodyOf = (text: string) => text.replace(LEAD, '').trimEnd();

/** A step's words: no number, no blank lines around it. Two steps with the same words are the same. */
export function wordsOf(text: string): string {
	const body = bodyOf(text);
	const item = numbered(body);
	if (!item) return body;
	// Markdown reads more than four spaces as code.
	const gap = item.gap.length > 4 ? item.gap : ' ';
	// No other step's words start with a line break, so a number taken away is a change of words.
	return `\n${item.mark}${gap}${shifted(item.rest, item.offset, -item.offset)}`;
}

const numberOf = (text: string) => numbered(bodyOf(text))?.number;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const wordsHash = (text: string) => sha256(wordsOf(text));
const exactHash = (text: string) => sha256(`exactly ${bodyOf(text)}`);
/** What a step is now: its words, and its words with its number. `stillFits` looks for either. */
export const fingerprints = (text: string) => [wordsHash(text), exactHash(text)];

/**
 * A change as its steps, in the order `diffBlocks` gave them, and the edits left out of them because they
 * only renumber a list around what came or went. `order`: the new text's blocks, each with the step it is
 * or null for a new one. Blank lines alone are left out too, unless the change is nothing else.
 */
export function stepsOf(
	base: Current[],
	changes: Change[],
	order: Placed[]
): { steps: Step[]; renumbered: Change[] } {
	const textOf = new Map(base.map((b) => [b.id, b.text]));
	const ids = order.map((o) => o.id ?? randomUUID());
	const after = (place: number) => (place === 0 ? null : ids[place - 1]!);
	const setStarts = new Set(setStartsOf(base));
	const idOf = (c: Change) => (c.type === 'add' ? ids[c.position]! : c.id);
	const replaced = replacedBy(base, changes, order, ids);
	const step = (c: Change, ownNumber: boolean): Step => {
		const nothing = { before: null, after: null, words: null, makes: null, replaces: null };
		const rest = { ...nothing, sectionId: idOf(c), ownNumber };
		const still = { afterId: null, from: null, to: null };
		switch (c.type) {
			case 'edit':
				return {
					...rest,
					...still,
					kind: 'edited',
					before: c.before,
					after: c.after,
					words: ownNumber ? exactHash(c.before) : wordsHash(c.before),
					makes: ownNumber ? exactHash(c.after) : wordsHash(c.after)
				};
			case 'remove':
				return {
					...rest,
					...still,
					kind: 'removed',
					before: c.before,
					words: setStarts.has(c.id) ? exactHash(c.before) : wordsHash(c.before),
					makes: replaced.has(c.id) ? wordsHash(replaced.get(c.id)!.text) : null
				};
			case 'move': {
				const before = textOf.get(c.id)!;
				const words = ownNumber ? exactHash(before) : wordsHash(before);
				const place = { afterId: after(c.to), from: c.from, to: c.to };
				return { ...rest, ...place, kind: 'moved', before, words };
			}
			case 'add': {
				const place = { afterId: after(c.position), from: null, to: c.position };
				const replaces = [...replaced].find(([, by]) => by.id === rest.sectionId)?.[0] ?? null;
				return { ...rest, ...place, kind: 'added', after: c.text, replaces };
			}
		}
	};
	const numbers = (c: Change) =>
		c.type === 'edit' &&
		numberOf(c.after) !== undefined &&
		numberOf(c.before) !== numberOf(c.after);
	const quiet = (c: Change) => c.type === 'edit' && wordsOf(c.before) === wordsOf(c.after);

	// Only the number a list starts with means anything to a reader. One that Kairan would not have given
	// is its author's own, so it is a change like any other.
	const loud = changes.filter((c) => !quiet(c));
	const items = assemble(
		base,
		loud.map((c) => step(c, false))
	);
	const given = new Map(items?.map((i) => [i.id, numberOf(i.body)]));
	const starts = new Set(
		ids.filter((_, i) => {
			const mark = numbered(bodyOf(order[i]!.text))?.mark;
			return mark && (i === 0 || numbered(bodyOf(order[i - 1]!.text))?.mark !== mark);
		})
	);
	const numberIn = new Map(ids.map((id, i) => [id, numberOf(order[i]!.text)]));
	const own = (c: Change) => {
		const id = idOf(c);
		if (c.type === 'remove' || !starts.has(id) || given.get(id) === numberIn.get(id)) return false;
		// A moved step whose number changed too has an edit that says so.
		if (c.type === 'move') return numberOf(textOf.get(id)!) === numberIn.get(id);
		return c.type === 'add' || numbers(c) || !quiet(c);
	};

	const kept = changes.filter((c) => !quiet(c) || own(c));
	if (kept.length > 0)
		return {
			steps: kept.map((c) => step(c, own(c))),
			renumbered: changes.filter((c) => quiet(c) && numbers(c) && !own(c))
		};
	// Nothing but numbers and blank space: then the numbers are the change.
	const rest = changes.filter((c) => !(c.type === 'edit' && c.layoutOnly));
	return { steps: rest.map((c) => step(c, numbers(c))), renumbered: [] };
}

/**
 * The new step that stands where each removed one stood, if any: the first of a run of removed steps has
 * the first of the new ones after the step before the run, and so on.
 */
function replacedBy(
	base: Current[],
	changes: Change[],
	order: Placed[],
	ids: string[]
): Map<string, { id: string; text: string }> {
	const out = new Map<string, { id: string; text: string }>();
	const removed = new Set(changes.flatMap((c) => (c.type === 'remove' ? [c.id] : [])));
	if (removed.size === 0) return out;
	const moved = new Set(changes.flatMap((c) => (c.type === 'move' ? [c.id] : [])));
	const placeOf = new Map(ids.map((id, i) => [id, i]));
	let next = 0; // where a new step would stand that takes the next removed one's place
	for (const b of base) {
		if (moved.has(b.id)) continue;
		if (!removed.has(b.id)) {
			next = placeOf.get(b.id)! + 1;
			continue;
		}
		const there = order[next];
		if (there?.id === null && splitBlocks(there.text)[0]?.kind === b.kind) {
			out.set(b.id, { id: ids[next]!, text: there.text });
			next++;
		} else next = order.length;
	}
	return out;
}

/** The kept steps that make up a change's version of one step: its own, and the new one that replaces it. */
const ofStep = (s: Pick<Step, 'sectionId' | 'replaces'>, sectionId: string) =>
	s.sectionId === sectionId || s.replaces === sectionId;

/** What a change makes of a step: its words there, or null when it takes the step out. */
export const versionOf = (
	steps: Pick<Step, 'kind' | 'sectionId' | 'replaces' | 'after'>[],
	sectionId: string
): string | null =>
	steps.find((s) => ofStep(s, sectionId) && (s.kind === 'edited' || s.kind === 'added'))?.after ??
	null;

/** The change without what it does to one step, which then stays as it is. The rest of it stays the same. */
export function withoutStep<T extends Step>(steps: T[], sectionId: string): T[] {
	const gone = new Set(
		steps.filter((s) => s.replaces === sectionId).map((s) => s.sectionId as string | null)
	);
	return steps
		.filter((s) => !ofStep(s, sectionId))
		.map((s) => (gone.has(s.afterId) ? { ...s, afterId: sectionId } : s));
}

/** The change with `after` as its version of a step that it rewords or takes out. */
export function withVersion<T extends Step>(steps: T[], sectionId: string, after: string): T[] {
	const own = steps.find(
		(s) => s.sectionId === sectionId && (s.kind === 'edited' || s.kind === 'removed')
	);
	if (!own) return steps;
	const ownNumber = own.kind === 'edited' && own.ownNumber;
	const makes = ownNumber ? exactHash(after) : wordsHash(after);
	return [
		{ ...own, kind: 'edited', after, ownNumber, makes },
		// Moving it as well is not a version of its words: that stays.
		...steps.filter((s) => s.sectionId === sectionId && s.kind === 'moved'),
		...withoutStep(steps, sectionId)
	];
}

/** The number, bullet or heading marks a step starts with, and the space after them. */
const MARKS = /^ {0,3}(?:(?:\d{1,9}[.)]|[-*+])(?: {1,4}(?=\S)| *(?=\n|$))|#{1,6} +)/;

/** A step's own words, for a person to write others: without its number or bullet, and nothing indented. */
export function plainWords(text: string): string {
	const body = bodyOf(text);
	const marks = MARKS.exec(body)?.[0] ?? '';
	const rest = body.slice(marks.length);
	return marks.includes('#') ? rest : shifted(rest, marks.length, -marks.length);
}

/**
 * The step `like` with other words, typed without its number or bullet. Null when they are not one step of
 * the same sort: nothing, or a second paragraph where there is no list item for it to belong to.
 */
export function reworded(like: string, typed: string): string | null {
	const body = bodyOf(like);
	const marks = MARKS.exec(body)?.[0] ?? '';
	const words = bodyOf(typed).trimStart();
	if (words === '') return null;
	const inside = marks === '' || marks.includes('#') ? '' : ' '.repeat(marks.length);
	const text = words
		.split('\n')
		.map((line, i) => (i === 0 ? marks : line.trim() === '' ? '' : inside) + line)
		.join('\n');
	const blocks = splitBlocks(`${text}\n`);
	return blocks.length === 1 && blocks[0]!.kind === splitBlocks(like)[0]?.kind ? `${text}\n` : null;
}

/** Whether two steps say the same, whatever their numbers. */
export const sameWords = (a: string, b: string) => wordsOf(a) === wordsOf(b);

type Item = {
	id: string;
	kind: BlockKind;
	body: string;
	/** What followed it, and where it was, in the text now. Null for a new one. */
	was: { tail: string; place: number; kind: BlockKind } | null;
};

/** True when the text now still has every step a change touches, with the words it was written for. */
export const stillFits = (now: Map<string, string[]>, step: Pick<Step, 'sectionId' | 'words'>) =>
	step.words === null || now.get(step.sectionId)?.includes(step.words) === true;

/**
 * The text these steps make of the document as it is now, or null when they no longer fit it: a step
 * they change has other words or is gone, the step a new one comes after is gone, or a list would count
 * past the last number there is.
 */
export function mergeSteps(current: Current[], steps: Step[]): string | null {
	const items = assemble(current, steps);
	if (!items) return null;
	const text = items.map((item, i) => item.body + seam(item, items[i + 1], current)).join('');

	// Whatever was put together must read back as the same blocks: a text that does not is not what
	// anyone agreed to.
	const back = splitBlocks(text);
	if (
		back.length !== items.length ||
		back.some((b, i) => bodyOf(b.text) !== bodyOf(items[i]!.body))
	)
		return null;
	return text;
}

/** The blocks `mergeSteps` makes its text of, in order and numbered, or null as it says. */
function assemble(current: Current[], steps: Step[]): Item[] | null {
	const now = new Map(current.map((c) => [c.id, fingerprints(c.text)]));
	if (!steps.every((s) => stillFits(now, s))) return null;

	let items: Item[] = current.map((c, place) => {
		const body = place === 0 ? c.text.trimEnd() : bodyOf(c.text);
		return {
			id: c.id,
			kind: c.kind,
			body,
			was: { tail: c.text.slice(c.text.trimEnd().length), place, kind: c.kind }
		};
	});
	const find = (id: string) => items.find((i) => i.id === id);

	for (const s of steps) {
		if (s.kind !== 'edited') continue;
		const item = find(s.sectionId)!;
		const number = numberOf(item.body);
		const next = bodyOf(s.after ?? '');
		// Its number is its place in the list now, unless its author chose it.
		item.body = number === undefined || s.ownNumber ? next : withNumber(next, number);
		item.kind = splitBlocks(s.after ?? '')[0]?.kind ?? item.kind;
	}
	const gone = new Set(steps.filter((s) => s.kind === 'removed').map((s) => s.sectionId));
	items = items.filter((i) => !gone.has(i.id));

	const placing = steps
		.filter((s) => s.kind === 'added' || s.kind === 'moved')
		.sort((a, b) => a.to! - b.to!);
	const moving = new Map<string, Item>();
	for (const s of placing) {
		if (s.kind !== 'moved') continue;
		const item = find(s.sectionId);
		if (!item) return null;
		moving.set(s.sectionId, item);
	}
	items = items.filter((i) => !moving.has(i.id));
	for (const s of placing) {
		const item: Item = moving.get(s.sectionId) ?? {
			id: s.sectionId,
			kind: splitBlocks(s.after ?? '')[0]?.kind ?? 'paragraph',
			body: bodyOf(s.after ?? ''),
			was: null
		};
		const at = s.afterId === null ? 0 : items.findIndex((i) => i.id === s.afterId) + 1;
		if (s.afterId !== null && at === 0) return null;
		items.splice(at, 0, item);
	}

	const chosen = new Map(
		steps.filter((s) => s.ownNumber).map((s) => [s.sectionId, numberOf(s.after ?? s.before ?? '')])
	);
	if (!renumber(items, current, chosen)) return null;
	// A number its author chose that no longer starts its list is not what people agreed to.
	if (items.some((i) => chosen.has(i.id) && numberOf(i.body) !== chosen.get(i.id))) return null;
	return items;
}

/** The blank space after a block: what it was, or, between two blocks that are new neighbours, what they need. */
function seam(item: Item, next: Item | undefined, current: Current[]): string {
	if (!next) return item.was?.place === current.length - 1 ? item.was.tail : '\n';
	const { was } = item;
	const neighbours =
		was !== null &&
		next.was?.place === was.place + 1 &&
		was.kind === item.kind &&
		next.was.kind === next.kind;
	if (neighbours) return was.tail;
	if (item.kind !== 'step' || next.kind !== 'step') return '\n\n';
	// Between two list items: as the document's own lists do it.
	const between = current.filter((c, i) => c.kind === 'step' && current[i + 1]?.kind === 'step');
	const loose =
		between.length > 0 &&
		between.every((c) => (c.text.slice(c.text.trimEnd().length).match(/\n/g)?.length ?? 0) > 1);
	return loose ? '\n\n' : '\n';
}

/**
 * A list as the text has it now: where it starts, whether it counts up or repeats one number, and whether
 * it goes on counting from the list before it, across a heading, as many documents number their steps.
 */
type Run = { start: number; counts: boolean; same: boolean; continues: boolean };

function runsOf(current: Current[]): Map<string, Run> {
	const runs = new Map<string, Run>();
	let run = null as { run: Run; mark: string; last: number } | null;
	let before = null as { mark: string; last: number } | null;
	for (const [i, c] of current.entries()) {
		const item = c.kind === 'step' ? numbered(i === 0 ? bodyOf(c.text) : c.text) : null;
		if (!item || (run && run.mark !== item.mark)) {
			before = run ?? before;
			run = null;
			if (!item) continue;
		}
		if (!run) {
			const continues: boolean =
				before !== null && before.mark === item.mark && item.number === before.last + 1;
			run = {
				run: { start: item.number, counts: true, same: true, continues },
				mark: item.mark,
				last: item.number
			};
		} else {
			run.run.counts &&= item.number === run.last + 1;
			run.run.same &&= item.number === run.last;
			run.last = item.number;
		}
		runs.set(c.id, run.run);
	}
	return runs;
}

/** The steps that start a list with a number of its own: it only changes when someone changes it. */
function setStartsOf(current: Current[]): string[] {
	const seen = new Set<Run>();
	return [...runsOf(current)].flatMap(([id, run]) => {
		const first = !seen.has(run);
		seen.add(run);
		return first && !run.continues ? [id] : [];
	});
}

/** Numbers the lists around what was put in them. False when one would count past `LAST_NUMBER`. */
function renumber(
	items: Item[],
	current: Current[],
	chosen: Map<string, number | undefined>
): boolean {
	const runs = runsOf(current);
	const begun = new Set<Run>();
	const last = new Map<string, number>(); // the last number of the list before, by its mark
	const markOf = (item: Item) =>
		item.kind === 'step' ? numbered(item.body.replace(LEAD, ''))?.mark : undefined;
	for (let i = 0; i < items.length;) {
		const mark = markOf(items[i]!);
		let end = i + 1;
		while (mark && end < items.length && markOf(items[end]!) === mark) end++;
		const list = items.slice(i, end);
		i = end;
		if (!mark) continue;
		const run = list.map((item) => runs.get(item.id)).find((r) => r !== undefined);
		if (run?.counts) {
			const before = last.get(mark);
			// A list a heading was put into goes on counting too: its steps keep the numbers they had.
			const start =
				chosen.get(list[0]!.id) ??
				(before !== undefined && (run.continues || begun.has(run))
					? before + 1
					: run.continues
						? 1
						: run.start);
			if (start + list.length - 1 > LAST_NUMBER) return false;
			for (const [k, item] of list.entries()) item.body = numberedAs(item.body, start + k);
			begun.add(run);
		} else if (run?.same)
			for (const item of list) if (item.was === null) item.body = numberedAs(item.body, run.start);
		last.set(mark, numbered(list.at(-1)!.body.replace(LEAD, ''))!.number);
	}
	return true;
}

/** As `withNumber`, keeping the blank lines a document starts with. */
const numberedAs = (body: string, number: number) => {
	const lead = LEAD.exec(body)?.[0] ?? '';
	return lead + withNumber(body.slice(lead.length), number);
};
