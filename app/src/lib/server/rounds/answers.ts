import type { Db } from '#lib/server/db/types.ts';
import { answersOf, labelsOf } from './index.ts';

/**
 * What someone said about a change. 'silent': nothing (counted as agreeing once its time was up).
 * 'left': they could no longer approve here when it was settled, so they were not counted.
 */
export type AnswerShown = {
	who: string;
	you: boolean;
	answer: 'agree' | 'object' | 'silent' | 'left';
	/** Why, for an objection. */
	reason: string | null;
};

const ORDER = { object: 0, agree: 1, silent: 2, left: 3 };

/**
 * What people said about these changes, objections first, then by name. `name` turns a label into what
 * this reader may see. Asks nothing about access: the caller has shown that they read the document.
 */
export async function answersGiven(
	db: Db,
	organizationId: string,
	submissionIds: string[],
	name: (label: string) => { who: string; you: boolean },
	counts: (accountId: string) => boolean = () => true
): Promise<Map<string, AnswerShown[]>> {
	const rows = await answersOf(db, submissionIds);
	const labels = await labelsOf(
		db,
		organizationId,
		rows.map((r) => r.accountId)
	);
	const out = new Map<string, (AnswerShown & { label: string })[]>();
	for (const r of rows) {
		const label = labels.get(r.accountId) ?? 'A member';
		const list = out.get(r.submissionId) ?? [];
		list.push({
			...name(label),
			label,
			answer: r.leftOut || !counts(r.accountId) ? 'left' : (r.answer ?? 'silent'),
			reason: r.answer === 'object' ? r.reason : null
		});
		out.set(r.submissionId, list);
	}
	return new Map(
		[...out].map(([id, list]) => [
			id,
			list
				.sort(
					(a, b) =>
						ORDER[a.answer] - ORDER[b.answer] ||
						a.label.localeCompare(b.label, 'en', { numeric: true })
				)
				.map(({ who, you, answer, reason }) => ({ who, you, answer, reason }))
		])
	);
}
