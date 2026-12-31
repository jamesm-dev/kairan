/**
 * Which waiting changes clash over a step (ADR-0020), alone in its file: it reads only the database and the
 * text, so the notices `record()` writes can ask the very question Pending asks, and never a copy of it.
 */
import { and, inArray, sql } from 'drizzle-orm';
import { submissionStep } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { sectionsOf } from '#lib/server/editor/sections.ts';
import type { Waiting } from './index.ts';
import { fingerprints, stillFits } from './merge.ts';

/** One version of the step: a waiting change that rewords it or takes it out. */
export type Side = {
	change: Waiting;
	/** Which version of which change: another as soon as its author writes other words. */
	mark: string;
	/** The marks its author kept theirs against. Null: they have not. */
	keptAgainst: string | null;
};

/** One step, and every version of it, however many there are. In the order their changes are settled. */
export type Clash = { sectionId: string; sides: Side[] };

/**
 * The clashes among a document's waiting changes, in the order of its steps. A change that does not fit
 * the text any more has no part in one: it goes back to its author when its time is up.
 */
export async function clashesOn(db: Db, documentId: string, waiting: Waiting[]): Promise<Clash[]> {
	if (new Set(waiting.map((w) => w.accountId)).size < 2) return [];
	const versions = and(
		inArray(
			submissionStep.submissionId,
			waiting.map((w) => w.id)
		),
		inArray(submissionStep.kind, ['edited', 'removed'])
	);
	// Asked first, and without any text: nearly always no step is in two changes.
	const shared = await db
		.select({ id: submissionStep.sectionId })
		.from(submissionStep)
		.where(versions)
		.groupBy(submissionStep.sectionId)
		.having(sql`count(distinct ${submissionStep.submissionId}) > 1`);
	if (shared.length === 0) return [];

	const rows = await db
		.select({
			submissionId: submissionStep.submissionId,
			sectionId: submissionStep.sectionId,
			kind: submissionStep.kind,
			makes: submissionStep.makes,
			keptAgainst: submissionStep.keptAgainst
		})
		.from(submissionStep)
		.where(
			and(
				versions,
				inArray(
					submissionStep.sectionId,
					shared.map((s) => s.id)
				)
			)
		);
	const touched = await db
		.select({
			submissionId: submissionStep.submissionId,
			sectionId: submissionStep.sectionId,
			words: submissionStep.words
		})
		.from(submissionStep)
		.where(inArray(submissionStep.submissionId, [...new Set(rows.map((r) => r.submissionId))]));
	const steps = await sectionsOf(db, documentId);
	const now = new Map(steps.map((s) => [s.id, fingerprints(s.text)]));
	const overtaken = new Set(touched.filter((s) => !stillFits(now, s)).map((s) => s.submissionId));

	return steps.flatMap(({ id }): Clash[] => {
		const here = rows.filter((r) => r.sectionId === id && !overtaken.has(r.submissionId));
		const sides = waiting.flatMap((change) => {
			const row = here.find((r) => r.submissionId === change.id);
			if (!row) return [];
			// A reworded step from before versions were told apart by their words: told apart by its revision.
			const makes =
				row.makes ?? (row.kind === 'removed' ? 'removed' : `${change.id}.${change.revision}`);
			return [{ ...row, change, makes, mark: `${change.id}:${makes}` }];
		});
		const differ = new Set(sides.map((s) => s.makes)).size > 1;
		// One person's own two changes to a step are theirs to sort out: the first counts, the other goes back.
		const people = new Set(sides.map((s) => s.change.accountId)).size;
		if (!differ || people < 2) return [];
		return [
			{
				sectionId: id,
				sides: sides.map(({ change, mark, keptAgainst }) => ({ change, mark, keptAgainst }))
			}
		];
	});
}
