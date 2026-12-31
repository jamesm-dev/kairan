import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { event } from '#lib/server/db/schema.ts';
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
	/** Given through an assistant: the key's name, shown to every reader. Left out for an answer given by hand. */
	agentName?: string;
	/** The person's own words that made the assistant answer: only on the answer of the reader themselves. */
	evidence?: string;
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
	counts: (accountId: string) => boolean = () => true,
	/** Only History gives a person back the words they told their assistant; every other page leaves them out. */
	withEvidence = false
): Promise<Map<string, AnswerShown[]>> {
	const rows = await answersOf(db, submissionIds);
	const labels = await labelsOf(
		db,
		organizationId,
		rows.map((r) => r.accountId)
	);
	// Which answers an assistant gave: the newest 'change.answered' for each person and change, by column
	// (never whole rows: the evidence is the person's own words and goes only to them).
	const marks = new Map<string, { agentName: string; evidence: string | null } | null>();
	if (submissionIds.length > 0) {
		const said = await db
			.select({
				submissionId: event.submissionId,
				actorLabel: event.actorLabel,
				viaAgent: event.viaAgent,
				agentName: event.agentName,
				// The words are read only where they may be shown: History, to their writer.
				evidence: withEvidence ? event.evidence : sql<string | null>`null`
			})
			.from(event)
			.where(
				and(
					eq(event.organizationId, organizationId),
					eq(event.type, 'change.answered'),
					inArray(event.submissionId, submissionIds)
				)
			)
			.orderBy(desc(event.id));
		for (const e of said) {
			const key = `${e.submissionId}\u0000${e.actorLabel}`;
			if (marks.has(key) || e.submissionId === null) continue;
			// The newest entry decides, so an answer later given by hand clears the mark.
			if (e.viaAgent && e.agentName)
				marks.set(key, { agentName: e.agentName, evidence: e.evidence });
			else marks.set(key, null);
		}
	}
	const out = new Map<string, (AnswerShown & { label: string })[]>();
	for (const r of rows) {
		const label = labels.get(r.accountId) ?? 'A member';
		const list = out.get(r.submissionId) ?? [];
		const shown = name(label);
		const answer = r.leftOut || !counts(r.accountId) ? 'left' : (r.answer ?? 'silent');
		const mark =
			answer === 'agree' || answer === 'object'
				? marks.get(`${r.submissionId}\u0000${label}`)
				: undefined;
		list.push({
			...shown,
			label,
			answer,
			reason: r.answer === 'object' ? r.reason : null,
			...(mark ? { agentName: mark.agentName } : {}),
			// Evidence privacy rests on labels never being reused in a team (see history.ts).
			...(withEvidence && mark?.evidence && shown.you ? { evidence: mark.evidence } : {})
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
				.map(({ who, you, answer, reason, agentName, evidence }) => ({
					who,
					you,
					answer,
					reason,
					...(agentName ? { agentName } : {}),
					...(evidence ? { evidence } : {})
				}))
		])
	);
}
