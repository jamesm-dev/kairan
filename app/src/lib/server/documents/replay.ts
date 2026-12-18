/**
 * Rebuilds a document from its record alone (ADR-0005): its title and its steps, with ids, order and
 * text, without reading `section` or `document`. The official document must always equal this; the
 * property test in replay.test.ts holds every change to that.
 *
 * Tests and audits only: it returns a document's full text with no check of who asks, so never put it
 * behind a request without permissionsOn(…).has('doc:read').
 *
 * A full replay holds for records written since migration 0013, which added `place`. Older records
 * replay when their steps were written in order (a null place on 'section.added' goes last); an entry
 * that cannot be placed, a move without a place, or a 'document.converted' entry throws, because the
 * record before that point does not say where steps went.
 *
 * Entries are applied one by one in the order they were written. 'section.added' and 'section.moved'
 * carry `place`: the step they go right after, or 'first'.
 */
import { asc, eq } from 'drizzle-orm';
import { event } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

export type Replayed = { title: string; steps: { id: string; text: string }[] };

export async function replay(db: Db, documentId: string): Promise<Replayed> {
	const rows = await db
		.select({
			type: event.type,
			sectionId: event.sectionId,
			before: event.before,
			after: event.after,
			place: event.place
		})
		.from(event)
		.where(eq(event.documentId, documentId))
		.orderBy(asc(event.id));

	let title = '';
	let steps: { id: string; text: string }[] = [];
	const put = (step: { id: string; text: string }, place: string | null, moving: boolean) => {
		let at: number;
		if (place === 'first') at = 0;
		else if (place === null) {
			if (moving) throw new Error(`Cannot replay: step ${step.id} moved without a place.`);
			at = steps.length;
		} else {
			const found = steps.findIndex((s) => s.id === place);
			if (found < 0)
				throw new Error(`Cannot replay: step ${step.id} goes after ${place}, not found.`);
			at = found + 1;
		}
		steps.splice(at, 0, step);
	};
	for (const r of rows) {
		if (r.type === 'document.converted')
			throw new Error(
				'Cannot replay: the document was converted, and its steps were not recorded.'
			);
		if (r.type === 'document.created' || r.type === 'document.renamed') title = r.after ?? '';
		else if (r.type === 'section.added' && r.sectionId)
			put({ id: r.sectionId, text: r.after ?? '' }, r.place, false);
		else if (
			r.type === 'section.edited' ||
			r.type === 'section.removed' ||
			r.type === 'section.moved'
		) {
			const step = steps.find((s) => s.id === r.sectionId);
			if (!step) throw new Error(`Cannot replay: ${r.type} names step ${r.sectionId}, not found.`);
			if (r.type === 'section.edited') step.text = r.after ?? '';
			else steps = steps.filter((s) => s !== step);
			if (r.type === 'section.moved') put(step, r.place, true);
		}
	}
	return { title, steps };
}
