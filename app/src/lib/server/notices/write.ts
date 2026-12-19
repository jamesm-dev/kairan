/**
 * Who is told about what, written inside `record()`'s transaction with the entries themselves (ADR-0005):
 * one notice for each person and document in a call, of the strongest kind the call has for them. A notice
 * holds no document text. The rules (which entry tells whom) are `lib/notices.ts`; this works out the people.
 */
import { and, asc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import {
	canBeDaily,
	needsYou,
	rulesFor,
	strongest,
	type NoticeKind,
	type Rule
} from '#lib/notices.ts';
import { holdersOf } from '#lib/server/access/index.ts';
import {
	document,
	foundClash,
	foundClashSide,
	membership,
	notice,
	noticeSetting,
	submission,
	submissionAnswer,
	type event
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { clashesOn } from '#lib/server/rounds/clash-core.ts';
import type { Waiting } from '#lib/server/rounds/index.ts';

/** An entry as `record()` has just written it: only what a notice needs of it. */
export type Written = Pick<
	typeof event.$inferSelect,
	| 'id'
	| 'type'
	| 'documentId'
	| 'organizationId'
	| 'sectionId'
	| 'submissionId'
	| 'actorLabel'
	| 'at'
	| 'after'
>;

type Change = { id: string; accountId: string; deadline: Date | null; status: string };
/** A person's own waiting change that another one clashes with. */
type Own = Change;

/**
 * Writes the notices for entries written a moment ago, in the same transaction. Returns the people who
 * should get a live signal once it commits: those with a notice they did not move to the daily summary.
 */
export async function writeNotices(tx: Db, entries: Written[]): Promise<string[]> {
	const byDocument = new Map<string, Written[]>();
	for (const e of entries) {
		if (!e.documentId) continue;
		byDocument.set(e.documentId, [...(byDocument.get(e.documentId) ?? []), e]);
	}
	const toSignal = new Set<string>();
	for (const [documentId, list] of byDocument) {
		// A new document is told as one thing: its steps are not each news.
		const created = list.some((e) => e.type === 'document.created');
		const plan = list.map((entry) => ({
			entry,
			rules: created && entry.type.startsWith('section.') ? [] : rulesFor(entry)
		}));
		// Nothing to tell: nothing is asked of the database.
		if (plan.every((p) => p.rules.length === 0)) continue;
		// Entries about a team's document carry the team; the public example has none and tells nobody.
		let organizationId = list.find((e) => e.organizationId)?.organizationId ?? null;
		if (!organizationId) {
			const [doc] = await tx
				.select({ organizationId: document.organizationId })
				.from(document)
				.where(eq(document.id, documentId));
			organizationId = doc?.organizationId ?? null;
		}
		if (!organizationId) continue;
		const readers = await holdersOf(tx, documentId, 'doc:read');
		if (readers.size === 0) continue;
		for (const id of await tellDocument(tx, organizationId, documentId, list, plan, readers))
			toSignal.add(id);
	}
	return [...toSignal];
}

async function tellDocument(
	tx: Db,
	organizationId: string,
	documentId: string,
	list: Written[],
	plan: { entry: Written; rules: Rule[] }[],
	readers: Set<string>
): Promise<string[]> {
	// Whoever wrote the entries is not told of them (a membership keeps its label after the person leaves).
	const labels = [...new Set(list.map((e) => e.actorLabel))];
	const actors = new Map(
		(
			await tx
				.select({ label: membership.label, accountId: membership.accountId })
				.from(membership)
				.where(
					and(eq(membership.organizationId, organizationId), inArray(membership.label, labels))
				)
		).map((m) => [m.label, m.accountId])
	);

	const changeIds = [...new Set(list.flatMap((e) => (e.submissionId ? [e.submissionId] : [])))];
	const changes = new Map<string, Change>();
	if (changeIds.length > 0)
		for (const c of await tx
			.select({
				id: submission.id,
				accountId: submission.accountId,
				deadline: submission.deadline,
				status: submission.status
			})
			.from(submission)
			.where(inArray(submission.id, changeIds)))
			changes.set(c.id, c);

	const wants = (kind: Rule['to']) => plan.some((p) => p.rules.some((r) => r.to === kind));
	const answerers = wants('asked') ? await askedOfRounds(tx, list) : new Map<string, string[]>();
	// Only a clash asked of the last editor of an official line needs the clashes' sides.
	const lineAsked = list.some((e) => e.type === 'clash.asked' && !e.submissionId)
		? await askedOnLines(tx, documentId)
		: [];
	const overlapping = wants('overlap')
		? await overlapsOf(tx, documentId, list)
		: new Map<string, Own[]>();

	// For each person: what each entry says to them.
	const told = new Map<string, { kind: NoticeKind; entry: Written; own?: Own }[]>();
	for (const { entry, rules } of plan) {
		for (const rule of rules) {
			let people: Iterable<string>;
			const owns = new Map<string, Own>();
			const change = entry.submissionId ? changes.get(entry.submissionId) : undefined;
			if (rule.to === 'readers') people = readers;
			else if (rule.to === 'author') people = change ? [change.accountId] : [];
			else if (rule.to === 'overlap') {
				for (const o of overlapping.get(entry.id.toString()) ?? []) owns.set(o.accountId, o);
				people = owns.keys();
			} else if (entry.type === 'change.out' || entry.type === 'change.revised')
				people = entry.submissionId ? (answerers.get(entry.submissionId) ?? []) : [];
			else if (change) people = [change.accountId];
			else
				people = lineAsked
					.filter((a) =>
						a.role === 'change'
							? a.submissionId === null && a.sectionId === entry.sectionId
							: a.otherSubmissionId === null && a.otherSectionId === entry.sectionId
					)
					.map((a) => a.accountId);
			const actor = actors.get(entry.actorLabel);
			for (const id of people) {
				if (!readers.has(id)) continue;
				if (id === actor && !rule.includeActor) continue;
				const kind = rule.ifBack && change?.status === 'back' ? rule.ifBack : rule.kind;
				told.set(id, [...(told.get(id) ?? []), { kind, entry, own: owns.get(id) }]);
			}
		}
	}
	if (told.size === 0) return [];

	const daily = await dailyKinds(tx, [...told.keys()]);
	const rows = [...told].map(([accountId, said]) => {
		const kind = strongest(said.map((s) => s.kind))!;
		const { entry, own } = said.find((s) => s.kind === kind)!;
		// What waits on them is their own change when a clash is about it.
		const change = own ?? (entry.submissionId ? changes.get(entry.submissionId) : undefined);
		return {
			accountId,
			documentId,
			organizationId,
			eventId: entry.id,
			kind,
			needsYou: needsYou(kind),
			submissionId: own?.id ?? entry.submissionId,
			// A round's deadline, for what waits on the person.
			deadline: needsYou(kind) && change?.status === 'waiting' ? change.deadline : null,
			live: !(canBeDaily(kind) && daily.get(accountId)?.has(kind)),
			at: entry.at
		};
	});
	await tx.insert(notice).values(rows);
	return rows.filter((r) => r.live).map((r) => r.accountId);
}

/** For each change a round just went out for: the people whose answer it waits for. */
async function askedOfRounds(tx: Db, list: Written[]): Promise<Map<string, string[]>> {
	const ids = [
		...new Set(
			list
				.filter((e) => (e.type === 'change.out' || e.type === 'change.revised') && e.submissionId)
				.map((e) => e.submissionId!)
		)
	];
	const out = new Map<string, string[]>();
	if (ids.length === 0) return out;
	const rows = await tx
		.select({ submissionId: submissionAnswer.submissionId, accountId: submissionAnswer.accountId })
		.from(submissionAnswer)
		.where(
			and(
				inArray(submissionAnswer.submissionId, ids),
				isNull(submissionAnswer.answer),
				eq(submissionAnswer.leftOut, false)
			)
		);
	for (const r of rows) out.set(r.submissionId, [...(out.get(r.submissionId) ?? []), r.accountId]);
	return out;
}

type LineSide = {
	accountId: string;
	role: 'change' | 'other';
	submissionId: string | null;
	sectionId: string;
	otherSubmissionId: string | null;
	otherSectionId: string;
};

/** The people with an open clash they have not answered: how an official line's last editor is found. */
async function askedOnLines(tx: Db, documentId: string): Promise<LineSide[]> {
	const rows = await tx
		.select({
			accountId: foundClashSide.accountId,
			role: foundClashSide.role,
			submissionId: foundClash.submissionId,
			sectionId: foundClash.sectionId,
			otherSubmissionId: foundClash.otherSubmissionId,
			otherSectionId: foundClash.otherSectionId
		})
		.from(foundClashSide)
		.innerJoin(foundClash, eq(foundClash.id, foundClashSide.clashId))
		.where(
			and(
				eq(foundClash.documentId, documentId),
				eq(foundClash.status, 'open'),
				isNull(foundClashSide.answer)
			)
		);
	return rows.flatMap((r) => (r.accountId ? [{ ...r, accountId: r.accountId }] : []));
}

/**
 * For each entry of a change just sent in or revised: the authors of the other waiting changes it clashes
 * with. Asked of `clashesOn`, the very question Pending asks, so the two can never disagree. Keyed by the
 * entry's id.
 */
async function overlapsOf(
	tx: Db,
	documentId: string,
	list: Written[]
): Promise<Map<string, Own[]>> {
	const mine = list.filter(
		(e) => (e.type === 'change.submitted' || e.type === 'change.revised') && e.submissionId
	);
	const out = new Map<string, Own[]>();
	if (mine.length === 0) return out;
	const waits = await waitingChanges(tx, documentId);
	const clashes = await clashesOn(tx, documentId, waits);
	for (const e of mine) {
		const byAuthor = new Map<string, Own>();
		for (const clash of clashes) {
			if (!clash.sides.some((x) => x.change.id === e.submissionId)) continue;
			for (const { change } of clash.sides)
				if (change.id !== e.submissionId && !byAuthor.has(change.accountId))
					byAuthor.set(change.accountId, {
						id: change.id,
						accountId: change.accountId,
						deadline: change.deadline,
						status: change.status
					});
		}
		out.set(e.id.toString(), [...byAuthor.values()]);
	}
	return out;
}

/** The changes waiting on the document, as `waitingOn` gives them (that one lives where `record` is used). */
async function waitingChanges(tx: Db, documentId: string): Promise<Waiting[]> {
	const { text, ...columns } = getTableColumns(submission);
	void text;
	return tx
		.select(columns)
		.from(submission)
		.where(and(eq(submission.documentId, documentId), eq(submission.status, 'waiting')))
		.orderBy(
			sql`${submission.deadline} asc nulls last`,
			asc(submission.submittedAt),
			asc(submission.id)
		);
}

/** The kinds each of these people moved to the daily summary. */
async function dailyKinds(tx: Db, accountIds: string[]): Promise<Map<string, Set<string>>> {
	const rows = await tx
		.select({ accountId: noticeSetting.accountId, kind: noticeSetting.kind })
		.from(noticeSetting)
		.where(and(inArray(noticeSetting.accountId, accountIds), eq(noticeSetting.daily, true)));
	const out = new Map<string, Set<string>>();
	for (const r of rows) out.set(r.accountId, (out.get(r.accountId) ?? new Set()).add(r.kind));
	return out;
}
