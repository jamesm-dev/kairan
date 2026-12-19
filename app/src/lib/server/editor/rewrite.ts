/**
 * Turning a document's steps into a new text: what every change to the official text goes through,
 * whoever makes it (a submitted draft in index.ts, the team owner's own edit in owner.ts). It works out
 * the entries for the record (ADR-0005) and the writes behind them, so both always agree.
 *
 * It asks nothing about who may do it: the caller has checked that, and calls `write` inside its
 * record() call, holding the document's row lock.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
	applyChanges,
	diffBlocks,
	splitBlocks,
	type BlockKind,
	type Change
} from '#lib/documents/markdown/index.ts';
import type { NewEvent } from '#lib/server/db/record.ts';
import { document, section } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { sectionsOf, type Section } from './sections.ts';
import { problem, type Problem } from '#lib/server/team/index.ts';

/** Thrown inside a write to leave it, writing nothing, with this answer. */
export class Stop extends Error {
	constructor(readonly answer: Problem) {
		super('stop');
	}
}

export const STALE = 'This document changed since you started. Look at the changes again.';

/** Takes the document's row lock and gives its version and title as they are now. */
export const lockDocument = (tx: Db, documentId: string) =>
	tx
		.select({ version: document.version, title: document.title })
		.from(document)
		.where(eq(document.id, documentId))
		.for('update');

export { sectionsOf, type Section } from './sections.ts';

/** The new text's blocks in order, each as the official section it keeps (id) or a new one (null). */
export function arrange(base: { id: string; text: string }[], changes: Change[]) {
	const removed = new Set<string>();
	const edited = new Map<string, string>();
	const moved = new Set<string>();
	for (const c of changes) {
		if (c.type === 'remove') removed.add(c.id);
		else if (c.type === 'edit') edited.set(c.id, c.after);
		else if (c.type === 'move') moved.add(c.id);
	}
	const kept = base.filter((b) => !removed.has(b.id));
	const placed = new Map<number, { id: string | null; text: string }>();
	for (const c of changes) {
		if (c.type === 'add') placed.set(c.position, { id: null, text: c.text });
		if (c.type === 'move') {
			const b = kept.find((k) => k.id === c.id);
			if (b) placed.set(c.to, { id: b.id, text: edited.get(b.id) ?? b.text });
		}
	}
	const rest = kept
		.filter((b) => !moved.has(b.id))
		.map((b) => ({ id: b.id, text: edited.get(b.id) ?? b.text }));
	const out: { id: string | null; text: string }[] = [];
	let r = 0;
	for (let p = 0; p < rest.length + placed.size; p++) out.push(placed.get(p) ?? rest[r++]!);
	return out;
}

/**
 * A step's words without its list number and trailing blank space: the same test as the History page
 * (`words` in documents/history.ts) and the backfill of migration 0017, so renumbering a list is no review.
 */
export const wordsOf = (text: string): string => {
	// The blank space Postgres's rtrim(E' \t\r\n\f') takes off, by a loop: an end-anchored search for it takes
	// time that grows with the square of a long run of blank space inside the text.
	let end = text.length;
	while (end > 0 && ' \t\r\n\f'.includes(text[end - 1]!)) end--;
	return text.slice(0, end).replace(/^([ \t\n\v\f\r]*)[0-9]{1,9}(?=[.)]([ \t\n\v\f\r]|$))/, '$1\n');
};

export type Rewrite = {
	/** The document's version once written. */
	version: number;
	/** One entry per change: 'section.edited', 'section.added', 'section.removed', 'section.moved'. */
	events: NewEvent[];
	/**
	 * Writes the new sections and the version. Run it holding the document's lock, after checking that
	 * the version has not moved. Stops with STALE when the sections are not the ones it started from.
	 */
	write: (tx: Db) => Promise<void>;
};

/**
 * What it takes to make `text` (already through checkText) the official text of a document whose
 * sections are `base`: edit → text and kind updated in place, same id; add → new id; remove → deleted;
 * then every position rewritten 0..n-1. Null when nothing changes but blank space.
 */
export function rewrite(
	doc: { id: string; version: number },
	base: Section[],
	text: string,
	by: { organizationId: string; actorLabel: string; reason: string; at: Date }
): Rewrite | null {
	const changes = diffBlocks(base, text);
	if (changes.every((c) => c.type === 'edit' && c.layoutOnly)) return null;

	const target = splitBlocks(text);
	const order = arrange(base, changes);
	if (
		order.length !== target.length ||
		order.some((o, i) => o.text !== target[i]!.text) ||
		applyChanges(base, changes).join('') !== text
	)
		throw new Error('The changes do not give back the new text.');
	// Sections whose words were added or edited: they count as reviewed now (ADR-0038 rule 5). A move, or an
	// edit that only renumbers or changes blank space at the end, does not.
	const reviewed = new Set(
		changes
			.filter((c) => c.type === 'edit' && wordsOf(c.before) !== wordsOf(c.after))
			.map((c) => (c as { id: string }).id)
	);
	const added = new Map<number, string>(); // place in the new text -> new section id
	order.forEach((o, i) => {
		if (o.id === null) added.set(i, randomUUID());
	});

	const note = (
		type: string,
		sectionId: string,
		before: string | null,
		after: string | null,
		place: string | null = null
	): NewEvent => ({
		documentId: doc.id,
		organizationId: by.organizationId,
		sectionId,
		type,
		actorLabel: by.actorLabel,
		viaAgent: false,
		at: by.at,
		before,
		after,
		reason: by.reason,
		place
	});
	// Where each added or moved step ends up: after the step before it in the new text.
	const finalId = (i: number) => (order[i]!.id ?? added.get(i))!;
	const after = (i: number) => (i === 0 ? 'first' : finalId(i - 1));
	const slotOf = new Map(order.map((_, i) => [finalId(i), i]));
	const slot = (id: string) => slotOf.get(id)!;
	const events = changes.map((c) =>
		c.type === 'edit'
			? note('section.edited', c.id, c.before, c.after)
			: c.type === 'add'
				? note('section.added', added.get(c.position)!, null, c.text, after(c.position))
				: c.type === 'remove'
					? note('section.removed', c.id, c.before, null)
					: note('section.moved', c.id, String(c.from), String(c.to), after(slot(c.id)))
	);

	// Steps that are added or moved go last, in the order of their places in the new text, so that
	// replaying the entries one by one puts each right after a step that is already there.
	const placedAt = (e: NewEvent) =>
		e.type === 'section.added' || e.type === 'section.moved' ? slot(e.sectionId!) : -1;
	events.sort((a, b) => {
		const pa = placedAt(a);
		const pb = placedAt(b);
		return (pa < 0 ? 0 : 1) - (pb < 0 ? 0 : 1) || pa - pb;
	});

	const version = doc.version + 1;
	const write = async (tx: Db) => {
		const current = await sectionsOf(tx, doc.id);
		if (
			current.length !== base.length ||
			current.some((s, i) => s.id !== base[i]!.id || s.text !== base[i]!.text)
		)
			throw new Stop(problem(STALE));

		for (const c of changes)
			if (c.type === 'remove') await tx.delete(section).where(eq(section.id, c.id));
		const before = new Map(base.map((b) => [b.id, b]));
		for (let position = 0; position < order.length; position++) {
			const o = order[position]!;
			const kind: BlockKind = target[position]!.kind;
			if (o.id === null) {
				await tx.insert(section).values({
					id: added.get(position)!,
					documentId: doc.id,
					position,
					kind,
					text: o.text,
					reviewedAt: by.at
				});
				continue;
			}
			const was = before.get(o.id)!;
			if (was.position !== position || was.text !== o.text || was.kind !== kind)
				await tx
					.update(section)
					.set({
						position,
						kind,
						text: o.text,
						...(reviewed.has(o.id) ? { reviewedAt: by.at } : {})
					})
					.where(eq(section.id, o.id));
		}
		await tx.update(document).set({ version }).where(eq(document.id, doc.id));
	};
	return { version, events, write };
}
