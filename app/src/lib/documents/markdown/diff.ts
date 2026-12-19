import { splitBlocks } from './blocks.ts';

/**
 * One difference between the official blocks and a draft. Positions are indexes in the draft's
 * block list (the result), except `move.from`, which is an index in the base.
 */
export type Change =
	| { type: 'edit'; id: string; before: string; after: string; layoutOnly?: true }
	| { type: 'add'; position: number; text: string }
	| { type: 'remove'; id: string; before: string }
	| { type: 'move'; id: string; from: number; to: number };

type Base = { id: string; text: string };

/** How alike two blocks must be (0 to 1) to count as the same block, edited. */
export const SIMILARITY_THRESHOLD = 0.5;

/** How many base blocks each draft block may be matched to, closest first. */
const KEEP_PER_BLOCK = 8;
const MAX_FULL_PAIRS = 250_000;
const WINDOW = 250;

/** Collapses runs of whitespace and trims. */
const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

const MARKER = /^(?:>|\d{1,9}[.)](?=\s)|[-*+](?=\s)|#{1,6}(?=\s|$)|\[[ xX]\](?=\s|$))\s*/;

/**
 * A block's words without its Markdown furniture: leading `>`, list marker (`1.`, `1)`, `-`, `*`,
 * `+`), task box and heading hashes are dropped, so renumbering a list or changing a heading's
 * level does not make blocks look different.
 */
export function stripMarkers(text: string): string {
	let t = text.trimStart();
	for (let m = MARKER.exec(t); m && m[0] !== ''; m = MARKER.exec(t)) t = t.slice(m[0].length);
	return squash(t);
}

/**
 * A block's character pairs, counted, as sorted ids so two blocks compare with one merge. A pair's id
 * is its two UTF-16 code units as one number, worked out on the spot: nothing is kept between calls,
 * so no amount of text sent to the server makes it hold on to more memory.
 */
type Grams = { ids: Uint32Array; counts: Int32Array; total: number };

function gramsOf(text: string): Grams {
	const counts = new Map<number, number>();
	for (let i = 0; i < text.length - 1; i++) {
		const id = text.charCodeAt(i) * 0x10000 + text.charCodeAt(i + 1);
		counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	const ids = Uint32Array.from(counts.keys()).sort();
	return {
		ids,
		counts: Int32Array.from(ids, (id) => counts.get(id)!),
		total: Math.max(0, text.length - 1)
	};
}

function dice(a: Grams, b: Grams): number {
	let i = 0;
	let j = 0;
	let shared = 0;
	while (i < a.ids.length && j < b.ids.length) {
		const x = a.ids[i]!;
		const y = b.ids[j]!;
		if (x === y) shared += Math.min(a.counts[i++]!, b.counts[j++]!);
		else if (x < y) i++;
		else j++;
	}
	return (2 * shared) / (a.total + b.total);
}

/** Dice coefficient on character pairs, ignoring case, markers and runs of whitespace. 1 means alike. */
export function similarity(a: string, b: string): number {
	const x = stripMarkers(a).toLowerCase();
	const y = stripMarkers(b).toLowerCase();
	if (x === y) return 1;
	if (x.length < 2 || y.length < 2) return 0;
	return dice(gramsOf(x), gramsOf(y));
}

/** The most comparing `closestEach` does in one call, counted in characters read and character pairs merged. */
export const MAX_CLOSEST_WORK = 1_000_000;

/**
 * For each text in `wanted`, in order, the index in `among` of the one it resembles most ({@link similarity} at
 * least {@link SIMILARITY_THRESHOLD}; on a tie the later one), each of `among` taken at most once; -1 when none does.
 * Each text's character pairs are worked out once, and two texts whose lengths differ more than three times are not
 * compared (they cannot reach 0.5), so the time grows with the texts, not with their product. Past `work` (see
 * {@link MAX_CLOSEST_WORK}) the rest get -1: a reply in bounded time matters more than the last match.
 */
export function closestEach(wanted: string[], among: string[], work = MAX_CLOSEST_WORK): number[] {
	const out: number[] = wanted.map(() => -1);
	type Text = { w: string; g: Grams | null };
	const prepare = (text: string): Text => ({ w: stripMarkers(text).toLowerCase(), g: null });
	let spent = 0;
	const gramsFor = (t: Text) => {
		if (t.g === null) {
			spent += t.w.length;
			t.g = gramsOf(t.w);
		}
		return t.g;
	};
	const others = among.map((text) => {
		spent += text.length;
		return prepare(text);
	});
	const taken = new Set<number>();
	for (const [k, text] of wanted.entries()) {
		spent += text.length;
		if (spent > work) break;
		const mine = prepare(text);
		let best = -1;
		let score = SIMILARITY_THRESHOLD;
		for (const [i, other] of others.entries()) {
			if (taken.has(i)) continue;
			let likeness = 1;
			if (other.w !== mine.w) {
				if (mine.w.length < 2 || other.w.length < 2) continue;
				const [short, long] =
					other.w.length < mine.w.length
						? [other.w.length, mine.w.length]
						: [mine.w.length, other.w.length];
				if (short / long < 1 / 3) continue; // even all of the shorter cannot reach 0.5
				const [x, y] = [gramsFor(mine), gramsFor(other)];
				spent += x.ids.length + y.ids.length;
				// Out of work in the middle of a search: this one is not matched on half a look, and nor is the rest.
				if (spent > work) return out;
				likeness = dice(x, y);
			}
			if (likeness >= score) {
				best = i;
				score = likeness;
			}
		}
		if (best >= 0) {
			out[k] = best;
			taken.add(best);
		}
	}
	return out;
}

/** Indexes (into `seq`) of one longest strictly increasing subsequence. */
function longestIncreasing(seq: number[]): Set<number> {
	const tails: number[] = []; // index in seq of the smallest tail for each length
	const prev = new Array<number>(seq.length).fill(-1);
	for (let i = 0; i < seq.length; i++) {
		let lo = 0;
		let hi = tails.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (seq[tails[mid]!]! < seq[i]!) lo = mid + 1;
			else hi = mid;
		}
		if (lo > 0) prev[i] = tails[lo - 1]!;
		tails[lo] = i;
	}
	const keep = new Set<number>();
	for (let k = tails[tails.length - 1]; k !== undefined && k !== -1; k = prev[k]!) keep.add(k);
	return keep;
}

/**
 * Matches a draft's blocks to the official ones it started from and lists the differences.
 *
 * Matching, in order:
 * 1. Identical text matches identical text; of several identical blocks the first in the draft
 *    takes the first in the base, and so on, so duplicates never look like moves.
 * 2. Identical text once markers are dropped ({@link stripMarkers}) matches the same way, so
 *    renumbering a list is a number-only edit on each step, not a rewrite.
 * 3. Of what is left, the most alike pairs (similarity at least {@link SIMILARITY_THRESHOLD}) are
 *    matched, closest first, nearest position breaking ties: that is an edit. Pairs whose lengths
 *    make that impossible are never scored.
 *    In a very large edit (over 250,000 candidate pairs) only blocks within 250 places of each
 *    other are compared.
 * 4. What is still unmatched is a remove (base) or an add (draft).
 * 5. Of the matched blocks, the longest run that keeps its order stays put; every other one is a
 *    move, so a single block carried elsewhere is one move, not many.
 *
 * Text is compared exactly, so a change of whitespace alone (a blank line more or less, trailing
 * spaces, the line break after the last block) counts as an edit. A block that was last and gets
 * another after it therefore shows as edited, because its text now ends with a blank line. Such an
 * edit, which differs only in trailing whitespace, carries `layoutOnly: true`.
 *
 * Positions are absolute indexes in the draft, so a change list only fits the base it was made from.
 * `applyChanges(base, diffBlocks(base, draft))` gives exactly the draft's blocks.
 */
export function diffBlocks(base: Base[], draft: string): Change[] {
	const next = splitBlocks(draft).map((b) => b.text);
	const baseFor: (number | null)[] = next.map(() => null); // draft index -> base index
	const taken = base.map(() => false);

	const pairExact = (key: (text: string) => string) => {
		const byKey = new Map<string, number[]>();
		base.forEach((b, i) => {
			if (!taken[i]) byKey.set(key(b.text), [...(byKey.get(key(b.text)) ?? []), i]);
		});
		const queues = new Map([...byKey].map(([k, v]) => [k, v.reverse()]));
		next.forEach((text, j) => {
			if (baseFor[j] !== null) return;
			const i = queues.get(key(text))?.pop();
			if (i !== undefined) {
				baseFor[j] = i;
				taken[i] = true;
			}
		});
	};
	pairExact((t) => t);
	pairExact((t) => stripMarkers(t));

	const openBase = base.map((_, i) => i).filter((i) => !taken[i]);
	const openNext = next.map((_, j) => j).filter((j) => baseFor[j] === null);
	if (openBase.length > 0 && openNext.length > 0) {
		const words = (text: string) => stripMarkers(text).toLowerCase();
		const bg = new Map(openBase.map((i) => [i, words(base[i]!.text)]));
		const baseGrams = new Map([...bg].map(([i, w]) => [i, gramsOf(w)]));
		const candidates: { i: number; j: number; score: number }[] = [];
		// Beyond this many pairs, only blocks within WINDOW places of each other are compared: a block
		// that changed AND travelled far in a very large edit shows as a remove and an add.
		const windowed = openBase.length * openNext.length > MAX_FULL_PAIRS;
		for (const j of openNext) {
			const w = words(next[j]!);
			if (w.length < 2) continue;
			const g = gramsOf(w);
			// Only the few closest base blocks of each draft block are kept, so a document where
			// everything changed does not build (and sort) millions of pairs.
			const best: { i: number; j: number; score: number }[] = [];
			for (const i of openBase) {
				if (windowed && Math.abs(i - j) > WINDOW) continue;
				const other = bg.get(i)!;
				if (other.length < 2) continue;
				const [short, long] =
					other.length < w.length ? [other.length, w.length] : [w.length, other.length];
				if (short / long < 1 / 3) continue; // even all of the shorter cannot reach 0.5
				const score = dice(baseGrams.get(i)!, g);
				if (score < SIMILARITY_THRESHOLD) continue;
				if (best.length === KEEP_PER_BLOCK && score <= best[KEEP_PER_BLOCK - 1]!.score) continue;
				best.push({ i, j, score });
				best.sort((x, y) => y.score - x.score || Math.abs(x.i - x.j) - Math.abs(y.i - y.j));
				if (best.length > KEEP_PER_BLOCK) best.pop();
			}
			candidates.push(...best);
		}
		candidates.sort(
			(a, b) =>
				b.score - a.score || Math.abs(a.i - a.j) - Math.abs(b.i - b.j) || a.j - b.j || a.i - b.i
		);
		for (const { i, j } of candidates) {
			if (taken[i] || baseFor[j] !== null) continue;
			baseFor[j] = i;
			taken[i] = true;
		}
	}

	const matched: { j: number; i: number }[] = [];
	next.forEach((_, j) => baseFor[j] !== null && matched.push({ j, i: baseFor[j]! }));
	const stays = longestIncreasing(matched.map((m) => m.i));

	const changes: Change[] = [];
	base.forEach((b, i) => {
		if (!taken[i]) changes.push({ type: 'remove', id: b.id, before: b.text });
	});
	matched.forEach(({ i, j }, k) => {
		const b = base[i]!;
		const after = next[j]!;
		if (b.text !== after) {
			changes.push({
				type: 'edit',
				id: b.id,
				before: b.text,
				after,
				...(b.text.trimEnd() === after.trimEnd() ? { layoutOnly: true as const } : {})
			});
		}
		if (!stays.has(k)) changes.push({ type: 'move', id: b.id, from: i, to: j });
	});
	next.forEach((text, j) => {
		if (baseFor[j] === null) changes.push({ type: 'add', position: j, text });
	});
	return changes;
}

/**
 * Applies changes to the base and returns the block texts of the draft. Removes and edits act on
 * ids; moved and added blocks go to their final position; every other block keeps its order.
 * Throws when a change names an id the base lacks, a position is out of range or used twice, or
 * the result would have a hole: a change list that does not fit this base must not apply quietly.
 */
export function applyChanges(base: Base[], changes: Change[]): string[] {
	const ids = new Set(base.map((b) => b.id));
	const known = (id: string) => {
		if (!ids.has(id)) throw new Error(`Change names a block that is not in the base: ${id}`);
		return id;
	};
	const removed = new Set<string>();
	const edited = new Map<string, string>();
	const moved = new Set<string>();
	for (const c of changes) {
		if (c.type === 'remove') removed.add(known(c.id));
		else if (c.type === 'edit') edited.set(known(c.id), c.after);
		else if (c.type === 'move') moved.add(known(c.id));
	}
	const kept = base.filter((b) => !removed.has(b.id));
	const placed = new Map<number, string>();
	const place = (position: number, text: string) => {
		if (!Number.isInteger(position) || position < 0 || placed.has(position)) {
			throw new Error(`Bad position in a change: ${position}`);
		}
		placed.set(position, text);
	};
	for (const c of changes) {
		if (c.type === 'add') place(c.position, c.text);
		if (c.type === 'move') {
			const b = kept.find((k) => k.id === c.id);
			if (!b) throw new Error(`A removed block cannot move: ${c.id}`);
			place(c.to, edited.get(b.id) ?? b.text);
		}
	}
	const rest = kept.filter((b) => !moved.has(b.id)).map((b) => edited.get(b.id) ?? b.text);
	const total = rest.length + placed.size;
	for (const position of placed.keys()) {
		if (position >= total)
			throw new Error(`Position ${position} is past the end (${total} blocks)`);
	}
	const out: string[] = [];
	let r = 0;
	for (let p = 0; p < total; p++) out.push(placed.get(p) ?? rest[r++]!);
	return out;
}
