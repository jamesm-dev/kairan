/**
 * The record of one line of a document, in plain sentences, oldest first (TSK-B808FA; epic "Decision
 * Record Beside The Document"): a reading of the event log, never a second store (ADR-0005). Who added
 * it and why, every change to it, and for each change people were asked about, what each of them said,
 * silent answers included (ADR-0018). Names follow History's rule: the team owner sees emails, everyone
 * else sees labels, the reader sees "you". Only someone who can read the document gets it, through
 * `#lib/server/access`; anyone else gets null, whatever the reason.
 *
 * What one page costs is bounded: LINE_PAGE entries at a time, however long the line's history is.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { permissionsOn } from '#lib/server/access/index.ts';
import {
	account,
	document,
	event,
	membership,
	organization,
	section,
	submission
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { OWNER_EDITED } from '#lib/server/editor/owner.ts';
import { answersGiven, type AnswerShown } from '#lib/server/rounds/answers.ts';
import {
	CLASH_ACCEPTED,
	CLASH_ASKED,
	CLASH_COMBINE_ASKED,
	CLASH_FOUND,
	CLASH_NOT_A_CLASH,
	CLASH_SETTLED,
	SUGGESTION_IGNORED,
	SUGGESTION_OFFERED,
	SUGGESTION_TAKEN
} from '#lib/server/rounds/events.ts';
import { PRACTICE_CHECKER_LABEL } from '#lib/clashes.ts';
import { words } from './history.ts';

export type LineEntry = {
	at: Date;
	/** One sentence: who did what to the line, as the reader may name them. */
	said: string;
	/** Why, in the words of whoever did it. */
	reason: string | null;
	/** For a change people were asked about: what each said, objections first. Null when none were asked. */
	answers: { sentence: string; answer: AnswerShown['answer'] }[] | null;
};

export type LineRecord = {
	/** What the line says now, cut short; null when it is no longer in the document. */
	words: string | null;
	/** Oldest first; the page starting at `from`. */
	entries: LineEntry[];
	total: number;
	from: number;
	/** Where the page before and the page after start, or null. */
	earlier: number | null;
	later: number | null;
};

/** Entries a page shows. */
export const LINE_PAGE = 20;
/** Characters of the line's words that the record shows. */
const WORDS_SHOWN = 300;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** The entries a line's record shows, whoever reads it: the page and `get_decision_record` alike. */
export const LINE_TYPES = [
	'section.added',
	'section.edited',
	'section.moved',
	'section.removed',
	CLASH_ACCEPTED,
	CLASH_SETTLED,
	// What came of the checker's part, and of what people did with its advice.
	CLASH_FOUND,
	CLASH_ASKED,
	'clash.kept',
	'clash.combined',
	'clash.dropped',
	CLASH_NOT_A_CLASH,
	CLASH_COMBINE_ASKED,
	SUGGESTION_OFFERED,
	SUGGESTION_TAKEN,
	SUGGESTION_IGNORED
];

/** The line a page asks for: its id, or null for none or something that cannot be one. */
export function lineFrom(url: URL): string | null {
	const asked = url.searchParams.get('line');
	return asked !== null && UUID.test(asked) ? asked.toLowerCase() : null;
}

/** Where a page of a line's record starts, as a place in that line's own record; 0 for the first. */
export function lineStart(url: URL): number {
	const asked = Number(url.searchParams.get('from') ?? 0);
	return Number.isSafeInteger(asked) && asked > 0 ? asked : 0;
}

/** A sentence about what one person said: "Ana objected: …", "You did not answer by the deadline…". */
export function sentenceOf(a: AnswerShown): string {
	const who = a.you ? 'You' : a.who;
	switch (a.answer) {
		case 'agree':
			return `${who} agreed.`;
		case 'object':
			return a.reason ? `${who} objected: ${a.reason}` : `${who} objected.`;
		case 'silent':
			return `${who} did not answer by the deadline, counted as agreeing.`;
		default:
			return `${who} ${a.you ? 'were' : 'was'} left out: no longer able to approve here, so not counted.`;
	}
}

/**
 * The line's record, `LINE_PAGE` entries from `from`. Null when the person cannot read the document, for
 * every reason alike. A line that never existed has an empty record, the same as one nothing happened to.
 */
export async function lineRecord(
	db: Db,
	viewerId: string,
	documentId: string,
	lineId: string,
	from = 0
): Promise<LineRecord | null> {
	if (!(await permissionsOn(db, viewerId, documentId)).has('doc:read')) return null;
	const [doc] = await db
		.select({
			organizationId: document.organizationId,
			ownerId: organization.ownerAccountId
		})
		.from(document)
		.innerJoin(organization, eq(organization.id, document.organizationId))
		.where(eq(document.id, documentId));
	if (!doc?.organizationId) return null;

	// Current members only: someone who left is their label, as on every other page.
	const members = await db
		.select({ accountId: membership.accountId, label: membership.label, email: account.email })
		.from(membership)
		.innerJoin(account, eq(account.id, membership.accountId))
		.where(and(eq(membership.organizationId, doc.organizationId), isNull(membership.removedAt)));
	const viewerIsOwner = doc.ownerId === viewerId;
	const myLabel = members.find((m) => m.accountId === viewerId)?.label;
	const nameOf = (label: string) =>
		viewerIsOwner ? (members.find((m) => m.label === label)?.email ?? label) : label;
	const person = (label: string) => (label === myLabel ? 'You' : nameOf(label));

	const [now] = await db
		.select({ text: section.text })
		.from(section)
		.where(and(eq(section.documentId, documentId), eq(section.id, lineId)));
	const text = now?.text.trim() ?? null;

	// An edit that only moved the list number or trailing blank space is not a change to the line.
	const ofLine = and(
		eq(event.documentId, documentId),
		eq(event.sectionId, lineId),
		inArray(event.type, LINE_TYPES),
		sql`not (${event.type} = 'section.edited' and coalesce(${words(event.before)} = ${words(event.after)}, false))`
	);
	const total = await db.$count(event, ofLine);
	const start = Math.min(from, Math.max(0, total - 1));
	const read = await db
		.select({
			type: event.type,
			actorLabel: event.actorLabel,
			viaAgent: event.viaAgent,
			at: event.at,
			reason: event.reason,
			submissionId: event.submissionId,
			// A step's words are only needed for a move's places.
			before: sql<string | null>`left(${event.before}, 12)`,
			after: sql<string | null>`left(${event.after}, 12)`
		})
		.from(event)
		.where(ofLine)
		.orderBy(asc(event.id))
		.offset(start)
		.limit(LINE_PAGE);

	// The team owner's own edits are marked by an entry of the same moment, person and reason (ADR-0018).
	const marks = read.length
		? await db
				.select({ at: event.at, actorLabel: event.actorLabel, reason: event.reason })
				.from(event)
				.where(
					and(
						eq(event.documentId, documentId),
						eq(event.type, OWNER_EDITED),
						inArray(event.actorLabel, [...new Set(read.map((r) => r.actorLabel))]),
						inArray(event.at, [...new Set(read.map((r) => r.at))])
					)
				)
		: [];
	// Written when the document was: the same moment and person as its creation.
	const [created] = await db
		.select({ at: event.at, actorLabel: event.actorLabel })
		.from(event)
		.where(and(eq(event.documentId, documentId), eq(event.type, 'document.created')))
		.limit(1);

	const authorOf = new Map<string, string>();
	const taken = read.flatMap((r) =>
		(r.type === CLASH_ACCEPTED || r.type === CLASH_SETTLED) && r.submissionId
			? [r.submissionId]
			: []
	);
	if (taken.length > 0) {
		const authors = await db
			.select({ id: submission.id, label: membership.label })
			.from(submission)
			.innerJoin(
				membership,
				and(
					eq(membership.accountId, submission.accountId),
					eq(membership.organizationId, doc.organizationId)
				)
			)
			.where(inArray(submission.id, taken))
			.orderBy(asc(membership.joinedAt));
		for (const a of authors) if (!authorOf.has(a.id)) authorOf.set(a.id, a.label);
	}

	const asked = [
		...new Set(
			read.flatMap((r) => (r.type.startsWith('section.') && r.submissionId ? [r.submissionId] : []))
		)
	];
	const said = await answersGiven(db, doc.organizationId, asked, (label) => ({
		who: nameOf(label),
		you: label === myLabel
	}));

	const entries = read.map((r): LineEntry => {
		const who = person(r.actorLabel);
		const asOwner = marks.some(
			(m) =>
				m.at.getTime() === r.at.getTime() && m.actorLabel === r.actorLabel && m.reason === r.reason
		);
		const how = `${r.viaAgent ? ' through an agent' : ''}${asOwner ? ', directly as the team owner' : ''}`;
		let sentence: string;
		switch (r.type) {
			case 'section.added':
				sentence =
					created && created.at.getTime() === r.at.getTime() && created.actorLabel === r.actorLabel
						? `${who} wrote it when the document was made${how}.`
						: `${who} added it${how}.`;
				break;
			case 'section.edited':
				sentence = `${who} changed it${how}.`;
				break;
			case 'section.moved':
				sentence = `${who} moved it${
					r.before !== null && r.after !== null && /^\d+$/.test(r.before) && /^\d+$/.test(r.after)
						? ` from place ${Number(r.before) + 1} to place ${Number(r.after) + 1}`
						: ''
				}${how}.`;
				break;
			case 'section.removed':
				sentence = `${who} removed it${how}.`;
				break;
			case CLASH_FOUND:
				sentence = `${who} found a clash over it with another line.`;
				break;
			case CLASH_ASKED:
				sentence = `${who} asked a person to answer a clash over it.`;
				break;
			case 'clash.kept':
				sentence = `${who} kept their version in a clash over it${how}.`;
				break;
			case 'clash.combined':
				sentence = `${who} combined the versions in a clash over it${how}.`;
				break;
			case 'clash.dropped':
				sentence = `${who} gave up their version in a clash over it${how}.`;
				break;
			case CLASH_NOT_A_CLASH:
				sentence = `${who} said a clash over it is not a clash${how}.`;
				break;
			case CLASH_COMBINE_ASKED:
				sentence = `${who} asked for a combined version in a clash over it${how}.`;
				break;
			case SUGGESTION_OFFERED:
				sentence = `${who} offered a ${
					r.actorLabel === PRACTICE_CHECKER_LABEL ? 'practice ' : ''
				}suggestion for it.`;
				break;
			case SUGGESTION_TAKEN:
				sentence = `${who} took a suggestion for it${how}.`;
				break;
			case SUGGESTION_IGNORED:
				sentence = `${who} set a suggestion for it aside${how}.`;
				break;
			default: {
				const author = authorOf.get(r.submissionId ?? '');
				const version = !author
					? 'another version'
					: author === myLabel
						? 'your version'
						: `the version of ${nameOf(author)}`;
				sentence =
					r.type === CLASH_SETTLED
						? `${who} settled a clash over it for everyone, taking ${version}${how}.`
						: `${who} accepted ${version} in a clash over it${how}.`;
			}
		}
		const answers =
			r.type.startsWith('section.') && r.submissionId
				? (said.get(r.submissionId) ?? []).map((a) => ({
						sentence: sentenceOf(a),
						answer: a.answer
					}))
				: [];
		return {
			at: r.at,
			said: sentence,
			reason: r.reason,
			answers: answers.length > 0 ? answers : null
		};
	});
	return {
		words:
			text === null ? null : text.length > WORDS_SHOWN ? `${text.slice(0, WORDS_SHOWN)}...` : text,
		entries,
		total,
		from: start,
		earlier: start > 0 ? Math.max(0, start - LINE_PAGE) : null,
		later: start + LINE_PAGE < total ? start + LINE_PAGE : null
	};
}
