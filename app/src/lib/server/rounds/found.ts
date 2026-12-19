/**
 * Settling the clashes the checker finds (ADR-0032, on ADR-0020): each side keeps its words, accepts the
 * other's, proposes something else, or says it is no clash; the team owner, the document's owner, or the creator when
 * there is neither, breaks a tie. The checker only advises: every answer here is recorded as the person who gave it,
 * and the checker never answers for anyone.
 *
 * The rules of `index.ts` hold here too: the actor is looked up on every call, every write is one `record()`
 * call made holding the document's row lock (so two answers at once take turns), which looks at the clash
 * again, and a clash the actor is no part of is "not found". An answer names the other side's words as it
 * saw them (`seen`): one given to words that changed since is refused (ADR-0020 rule 8). An answer belongs
 * to its side's row, so a new editor of an official line starts with none.
 */
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
	checkerName,
	waitsForFound,
	type Answer,
	type FoundClash,
	type Role,
	type SideAnswer
} from '#lib/clashes.ts';
import type { Permission } from '#lib/permissions.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { enqueueJob } from '#lib/server/checks/line.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import {
	checkEntry,
	document,
	draft,
	foundClash,
	foundClashSide,
	submission,
	submissionStep,
	suggestion
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { lockDocument, sectionsOf, Stop, type Section } from '#lib/server/editor/rewrite.ts';
import { checkText } from '#lib/server/editor/text.ts';
import type { TieBreaker } from '#lib/owners.ts';
import { isId, NOT_FOUND, problem, type Done, type Member } from '#lib/server/team/index.ts';
import { lastEditorOf } from '#lib/server/documents/last-editor.ts';
import {
	breakerOf,
	clashesOn,
	needsReason,
	standingOn,
	type Clash,
	type Standing
} from './clash.ts';
import { CLASH_ACCEPTED, CLASH_COMBINE_ASKED, CLASH_NOT_A_CLASH, CLASH_SETTLED } from './events.ts';
import { openFoundClashes, type OpenFoundClash } from './found-open.ts';
import {
	advanceDocument,
	entry,
	labelsOf,
	reader,
	revise,
	stepsKept,
	stopped,
	waitingOn,
	type Waiting
} from './index.ts';
import { reworded, sameWords, versionOf, withVersion } from './merge.ts';
import { takeStepOut, writtenWith } from './settling.ts';

/** Asking for a combined version is an entry of its own in the record, quiet like the other clash entries. */
export { CLASH_COMBINE_ASKED as COMBINE_ASKED };

const MAX_WHY = 500;
const SETTLED = 'This clash is settled already. Look at what became of it.';
const MOVED_ON = 'Another version came in since you looked at this. Read them again, then answer.';
const SAME = new Stop(problem('That is your answer already.'));
const ASKED = new Stop(problem('A combined version was asked for already.'));
const OFFERED = new Stop(
	problem('A combined version is offered already. Read it, then take it or write your own.')
);
const HAS_DRAFT =
	'You have a draft of this document already. Submit it or discard it first, then come back to this clash.';
const ONE_STEP =
	'Write it as one step. To add or move steps, revise your change instead: it is under Pending.';
const REVISE_INSTEAD =
	'This step is new in your change. Revise your change instead: it is under Pending.';
const NOBODY = 'Nobody';

/** Which found clash, and what the person was shown of it (`seenFor`). */
export type FoundInput = { clashId: string; seen: string };

/** One side as it stands now: the person on it today and what they answered, never an earlier person's. */
export type FoundSide = {
	/** The stored row. Null until one is written: every answer writes both sides' rows. */
	rowId: string | null;
	/** The side the stored row says, which is another when its person moved from one side to the other. */
	rowRole: Role | null;
	accountId: string | null;
	label: string;
	role: Role;
	answer: SideAnswer | null;
};

/** An open found clash with what is needed to read it or answer it. */
export type FoundView = {
	clash: OpenFoundClash;
	/** The waiting change the checker read; null when it was already official (a line, as the other side is). */
	change: Waiting | null;
	/** The other waiting change; null when the other side is an official line. */
	other: Waiting | null;
	/** When the change side's official line was last written, when that is what it is. */
	changeLineAt: Date | null;
	/** When the other side's official line was last written, when that is what it is. */
	lineAt: Date | null;
	/** The change's side, then the other side. */
	sides: [FoundSide, FoundSide];
	/** The same in the shape the pure rules take. */
	rule: FoundClash;
};

/**
 * What a person must send back with an answer: the other side's words as they saw them. Someone who is on
 * neither side (the team owner, the creator) is shown both, as one string.
 */
export const seenFor = (c: { changeText: string; otherText: string }, role: Role | null): string =>
	role === 'change'
		? c.otherText
		: role === 'other'
			? c.changeText
			: JSON.stringify([c.changeText, c.otherText]);

/**
 * The found clashes that are open, each with its two sides as they stand now. The change's side is its
 * author; the other side is the other change's author, or an official line's last editor, or nobody. A row
 * stored for someone else is not this side's answer.
 */
export async function foundViews(
	db: Db,
	documentId: string,
	waits: Waiting[],
	/** The same-step clashes, when the caller has them. */
	sameStep?: Clash[]
): Promise<FoundView[]> {
	// Nearly always none: nothing more is asked then.
	if (
		sameStep === undefined &&
		(await db.$count(
			foundClash,
			and(eq(foundClash.documentId, documentId), eq(foundClash.status, 'open'))
		)) === 0
	)
		return [];
	// The one place the open check is asked: the waiting changes and the same-step clashes are passed in.
	const open = await openFoundClashes(
		db,
		documentId,
		waits,
		sameStep ?? (await clashesOn(db, documentId, waits))
	);
	if (open.length === 0) return [];
	const editors = new Map<string, Awaited<ReturnType<typeof lastEditorOf>>>();
	const parts = [];
	for (const clash of open) {
		// A side that is a change which is official now (or was direct) is an official line, as the other may be.
		const change =
			clash.submissionId && !clash.changeOfficial
				? (waits.find((w) => w.id === clash.submissionId) ?? null)
				: null;
		const other =
			clash.otherSubmissionId && !clash.otherOfficial
				? (waits.find((w) => w.id === clash.otherSubmissionId) ?? null)
				: null;
		if (
			(clash.submissionId && !clash.changeOfficial && !change) ||
			(clash.otherSubmissionId && !clash.otherOfficial && !other)
		)
			continue;
		const lineOf = async (sectionId: string) => {
			if (!editors.has(sectionId))
				editors.set(sectionId, await lastEditorOf(db, documentId, clash.organizationId, sectionId));
			return editors.get(sectionId) ?? null;
		};
		parts.push({
			clash,
			change,
			other,
			changeLine: change ? null : await lineOf(clash.sectionId),
			line: other ? null : await lineOf(clash.otherSectionId)
		});
	}
	const labels = await labelsOf(db, open[0]!.organizationId, [
		...parts.flatMap((p) => {
			const a = p.change ? p.change.accountId : p.changeLine?.accountId;
			const b = p.other ? p.other.accountId : p.line?.accountId;
			return [a, b].filter((x): x is string => !!x);
		})
	]);
	return parts.map(({ clash, change, other, changeLine, line }): FoundView => {
		const expected: Record<Role, string | null> = {
			change: change ? change.accountId : (changeLine?.accountId ?? null),
			other: other ? other.accountId : (line?.accountId ?? null)
		};
		// One person on both sides (their own line against their own change) is on the change's side only, as the
		// worker stores it: the other side is then nobody.
		if (expected.other !== null && expected.other === expected.change) expected.other = null;
		const sideOf = (role: Role): FoundSide => {
			const accountId = expected[role];
			// By the person alone: someone who moved to the other side keeps their row, and `keepRows` moves it.
			const row = clash.sides.find((s) =>
				accountId === null ? s.role === role && s.accountId === null : s.accountId === accountId
			);
			return {
				rowId: row?.id ?? null,
				rowRole: row?.role ?? null,
				accountId,
				label: accountId ? (labels.get(accountId) ?? 'A member') : NOBODY,
				role,
				answer: row?.answer ? { kind: row.answer, seen: row.seen ?? '', reason: row.reason } : null
			};
		};
		const sides: [FoundSide, FoundSide] = [sideOf('change'), sideOf('other')];
		return {
			clash,
			change,
			other,
			changeLineAt: changeLine?.at ?? null,
			lineAt: line?.at ?? null,
			sides,
			rule: {
				versions: { change: clash.changeText, other: clash.otherText },
				sides
			}
		};
	});
}

/** How a found clash stands, for one person: see `waitsForFound`. */
export const standingOfFound = (view: FoundView, accountId: string, breaksTies: boolean) =>
	waitsForFound(view.rule, accountId, breaksTies);

type Hold = {
	tx: Db;
	/** The person acting. */
	actorId: string;
	doc: { id: string; version: number };
	sections: Section[];
	view: FoundView;
	member: Member;
	permissions: Set<Permission>;
	/** The actor's side, if they are on one. */
	side: FoundSide | null;
	standing: Standing;
	breaker: TieBreaker | null;
	events: NewEvent[];
	/** Set when something was queued that the worker should look at: `kick()` is called after the commit. */
	later: { kick: boolean };
	now: Date;
};

/** Who may do what: `side` an answer of one's own; `anyone` also the team owner, the document's owner and the creator; `breaker` a tie-break. */
type Who = 'side' | 'anyone' | 'asker' | 'breaker';

/** Looks at the clash again holding the document's lock, then writes what `work` does about it. */
async function acting(
	db: Db,
	actorId: string,
	documentId: string,
	input: FoundInput,
	opts: { who: Who; may: 'read' | 'edit'; seen?: boolean },
	work: (hold: Hold) => Promise<void>,
	now: Date
): Promise<Done> {
	const known = await reader(db, actorId, documentId);
	if (!known || (opts.may === 'edit' && !known.permissions.has('doc:edit')))
		return problem(NOT_FOUND);
	if (!isId(input?.clashId)) return problem(NOT_FOUND);
	await advanceDocument(db, documentId, now);
	const events: NewEvent[] = [];
	const later = { kick: false };
	const done = await stopped(
		record(
			db,
			() => events,
			async (tx) => {
				const [doc] = await lockDocument(tx, documentId);
				const waits = await waitingOn(tx, documentId);
				const view = (await foundViews(tx, documentId, waits)).find(
					(v) => v.clash.id === input.clashId
				);
				if (!doc || !view) throw new Stop(problem(SETTLED));
				const side = view.sides.find((s) => s.accountId === actorId) ?? null;
				const standing = await standingOn(tx, documentId, actorId);
				const breaker = breakerOf(standing);
				const allowed =
					opts.who === 'side'
						? side !== null
						: opts.who === 'anyone'
							? side !== null || standing.owner || standing.documentOwner || standing.creator
							: opts.who === 'asker'
								? side !== null || breaker !== null
								: breaker !== null;
				if (!allowed) throw new Stop(problem(NOT_FOUND));
				if (opts.seen !== false) {
					const shown = [
						seenFor(view.clash, null),
						...(side ? [seenFor(view.clash, side.role)] : [])
					];
					if (typeof input.seen !== 'string' || !shown.includes(input.seen))
						throw new Stop(problem(MOVED_ON));
				}
				await work({
					tx,
					actorId,
					doc: { id: documentId, version: doc.version },
					sections: await sectionsOf(tx, documentId),
					view,
					member: known.member,
					permissions: known.permissions,
					side,
					standing,
					breaker,
					events,
					later,
					now
				});
				return { ok: true as const };
			}
		)
	);
	if (!done.ok) return done;
	// Revising queued a check: not waited for. Then whatever waited only for this clash goes on.
	if (later.kick) void kick();
	await advanceDocument(db, documentId, now);
	return done;
}

/**
 * An entry for a reply, in the person's name, about the side that gave it: that side's own step, and its
 * change when it waits. An official line has no change of its own, so its reply also names the waiting change
 * it is against, when there is one, and both records show it (TSK-C47CB4).
 */
const logged = (
	h: Hold,
	type: string,
	rest: Partial<NewEvent> = {},
	role: Role = 'change'
): NewEvent => {
	const c = h.view.clash;
	const own = role === 'change' ? h.view.change : h.view.other;
	const against = role === 'change' ? h.view.other : h.view.change;
	return {
		documentId: c.documentId,
		organizationId: c.organizationId,
		submissionId: (own ?? against)?.id ?? null,
		sectionId: role === 'change' ? c.sectionId : c.otherSectionId,
		type,
		actorLabel: h.member.label,
		viaAgent: false,
		at: h.now,
		...rest
	};
};

const wordsOfSide = (c: OpenFoundClash, role: Role) =>
	role === 'change' ? c.changeText : c.otherText;

/**
 * Writes both sides' rows (always both) and, if given, one side's answer. A row stored for a person who is
 * no longer on the side loses its answer, so nobody inherits it.
 */
async function keepRows(
	h: Hold,
	answer: { role: Role; kind: Answer; reason: string | null } | null
): Promise<void> {
	const { tx, view, now } = h;
	const clashId = view.clash.id;
	for (const s of view.sides) {
		if (s.rowId !== null) continue;
		const [made] = await tx
			.insert(foundClashSide)
			.values({ clashId, accountId: s.accountId, role: s.role })
			.onConflictDoNothing()
			.returning({ id: foundClashSide.id });
		if (made) s.rowId = made.id;
		else if (s.accountId) {
			// One person on both sides has one row.
			const [row] = await tx
				.select({ id: foundClashSide.id })
				.from(foundClashSide)
				.where(and(eq(foundClashSide.clashId, clashId), eq(foundClashSide.accountId, s.accountId)));
			s.rowId = row?.id ?? null;
		}
	}
	for (const s of view.sides)
		if (s.rowId !== null && s.rowRole !== null && s.rowRole !== s.role) {
			await tx.update(foundClashSide).set({ role: s.role }).where(eq(foundClashSide.id, s.rowId));
			s.rowRole = s.role;
		}
	const current = new Set(view.sides.map((s) => s.rowId));
	for (const old of view.clash.sides)
		if (!current.has(old.id) && old.answer !== null)
			await tx
				.update(foundClashSide)
				.set({ answer: null, reason: null, seen: null, answeredAt: null })
				.where(eq(foundClashSide.id, old.id));
	if (!answer) return;
	const mine = view.sides.find((s) => s.role === answer.role)!;
	if (mine.rowId === null) throw new Stop(problem(NOT_FOUND));
	await tx
		.update(foundClashSide)
		.set({
			answer: answer.kind,
			reason: answer.reason,
			seen: seenFor(view.clash, answer.role),
			answeredAt: now
		})
		.where(eq(foundClashSide.id, mine.rowId));
}

/** The clash is over by a person's answer: it stays in the record, with who ended it and why. */
async function close(
	h: Hold,
	status: 'settled' | 'dismissed',
	reason: string | null
): Promise<void> {
	await h.tx
		.update(foundClash)
		.set({ status, closedAt: h.now, closedBy: h.member.label, closeReason: reason })
		.where(and(eq(foundClash.id, h.view.clash.id), eq(foundClash.status, 'open')));
}

/**
 * Opens a draft of the whole document for the actor, with `text`, to bring a line in line or to send as
 * their own change. Not when they may not edit or the document is archived; refused while they have one.
 * Whether one was opened.
 */
async function openDraft(h: Hold, text: string): Promise<boolean> {
	if (!h.permissions.has('doc:edit')) return false;
	const [doc] = await h.tx
		.select({ archivedAt: document.archivedAt })
		.from(document)
		.where(eq(document.id, h.doc.id));
	if (!doc || doc.archivedAt) return false;
	const [mine] = await h.tx
		.select({ accountId: draft.accountId })
		.from(draft)
		.where(and(eq(draft.documentId, h.doc.id), eq(draft.accountId, h.actorId)));
	if (mine) throw new Stop(problem(HAS_DRAFT));
	const checked = checkText(text);
	if ('problem' in checked) throw new Stop(checked);
	await h.tx.insert(draft).values({
		documentId: h.doc.id,
		accountId: h.actorId,
		text: checked.text,
		baseVersion: h.doc.version,
		savedAt: h.now,
		submissionId: null
	});
	return true;
}

const officialText = (h: Hold) => h.sections.map((s) => s.text).join('');

/** The waiting change of this role, and its step of the clash; null for an official line (a draft is the way on). */
const changeOf = (h: Hold, role: Role) =>
	role === 'change'
		? h.view.change
			? { change: h.view.change, sectionId: h.view.clash.sectionId }
			: null
		: h.view.other
			? { change: h.view.other, sectionId: h.view.clash.otherSectionId }
			: null;

/** Keeps their own words. It settles nothing by itself: the other side sees it, and a tie goes on to the tie-breaker. */
export function keepFound(
	db: Db,
	actorId: string,
	documentId: string,
	input: FoundInput,
	now: Date
): Promise<Done> {
	return acting(
		db,
		actorId,
		documentId,
		input,
		{ who: 'side', may: 'read' },
		async (h) => {
			const side = h.side!;
			if (side.answer?.kind === 'kept' && side.answer.seen === seenFor(h.view.clash, side.role))
				throw SAME;
			await keepRows(h, { role: side.role, kind: 'kept', reason: null });
			h.events.push(
				logged(h, 'clash.kept', { after: wordsOfSide(h.view.clash, side.role) }, side.role)
			);
		},
		now
	);
}

/**
 * Takes the other side's words. A waiting change's author gives up that step of their change (ADR-0020 rule
 * 4); an official line's editor settles the clash, lets the change carry on and gets the document as a draft
 * of their own to bring their line in line, which is never changed by itself. Settled either way.
 * `drafted` says a draft was opened: not for someone who may not edit, or on an archived document.
 */
export async function acceptFound(
	db: Db,
	actorId: string,
	documentId: string,
	input: FoundInput,
	now: Date
): Promise<Done<{ drafted?: true }>> {
	let drafted = false;
	const done = await acting(
		db,
		actorId,
		documentId,
		input,
		{ who: 'side', may: 'read' },
		async (h) => {
			drafted = false;
			const side = h.side!;
			const c = h.view.clash;
			const mine = wordsOfSide(c, side.role);
			const theirs = wordsOfSide(c, side.role === 'change' ? 'other' : 'change');
			await keepRows(h, { role: side.role, kind: 'accepted', reason: null });
			const own = changeOf(h, side.role);
			if (own) {
				h.events.push(
					entry(own.change, CLASH_ACCEPTED, h.member.label, h.now, {
						sectionId: own.sectionId,
						before: mine,
						after: theirs
					})
				);
				if (
					await takeStepOut(
						h.tx,
						h.doc,
						h.sections,
						own.change,
						own.sectionId,
						theirs,
						true,
						h.member.label,
						h.now,
						h.events
					)
				)
					h.later.kick = true;
			} else {
				h.events.push(logged(h, CLASH_ACCEPTED, { before: mine, after: theirs }, side.role));
				// The author of a change that is official now gets the other version in that line, when both sides name
				// the same step; otherwise the document as it stands. Never applied by itself (ADR-0032 rule 7).
				const ownChange = side.role === 'change' ? c.submissionId : c.otherSubmissionId;
				const sameLine = c.sectionId === c.otherSectionId;
				drafted = await openDraft(
					h,
					ownChange !== null && sameLine
						? h.sections.map((x) => (x.id === c.sectionId ? theirs : x.text)).join('')
						: officialText(h)
				);
			}
			await close(h, 'settled', null);
		},
		now
	);
	return done.ok && drafted ? { ok: true, drafted: true } : done;
}

/**
 * Writes another version, `words`, without the step's number or bullet. A change's author revises their
 * change with it, which asks again, and the clash is over, as the change is a new one (ADR-0020 rule 6). An
 * official line's editor gets their words in a draft of their own to send as a change. Inside this clash it
 * settles nothing: it is checked as a change of its own.
 */
export async function proposeFound(
	db: Db,
	actorId: string,
	documentId: string,
	input: FoundInput & { words: string },
	now: Date
): Promise<Done> {
	// Looked at before the document is held: its size, and the line breaks a browser sends without scripts.
	const typed = checkText(input?.words ?? '');
	if ('problem' in typed) return typed;
	const words = typed.text;
	return acting(
		db,
		actorId,
		documentId,
		input,
		{ who: 'side', may: 'edit' },
		async (h) => {
			const side = h.side!;
			const c = h.view.clash;
			if (words.trim() === '') throw new Stop(problem('Write the version you suggest.'));
			const own = changeOf(h, side.role);
			if (own) {
				const steps = await stepsKept(h.tx, own.change.id);
				const mine = versionOf(steps, own.sectionId);
				if (
					!steps.some(
						(s) => s.sectionId === own.sectionId && ['edited', 'removed'].includes(s.kind)
					)
				)
					throw new Stop(problem(REVISE_INSTEAD));
				const like = mine ?? h.sections.find((s) => s.id === own.sectionId)?.text;
				const version = like === undefined ? null : reworded(like, words);
				if (version === null) throw new Stop(problem(ONE_STEP));
				if (mine !== null && sameWords(version, mine))
					throw new Stop(problem('That is your version already. Keep it, or write another.'));
				const rest = withVersion(steps, own.sectionId, version).map((s) =>
					s.sectionId === own.sectionId ? { ...s, keptAgainst: null } : s
				);
				const written = writtenWith(h.sections, h.doc.version, rest);
				if (!written) throw new Stop(problem(ONE_STEP));
				const checked = checkText(written.text);
				if ('problem' in checked) throw new Stop(checked);
				await keepRows(h, { role: side.role, kind: 'combined', reason: null });
				h.events.push(
					entry(own.change, 'clash.combined', h.member.label, h.now, {
						sectionId: own.sectionId,
						before: mine,
						after: version
					})
				);
				const reason = 'It proposes something else for a step that clashed with another.';
				await revise(h.tx, own.change, written, { label: h.member.label, reason }, h.now, h.events);
				h.later.kick = true;
				return;
			}
			const lineId = side.role === 'change' ? c.sectionId : c.otherSectionId;
			const line = h.sections.find((s) => s.id === lineId);
			if (!line) throw new Stop(problem(SETTLED));
			const version = reworded(line.text, words);
			if (version === null) throw new Stop(problem(ONE_STEP));
			if (sameWords(version, line.text))
				throw new Stop(problem('That is what the line says now. Keep it, or write another.'));
			const text = h.sections.map((s) => (s.id === line.id ? version : s.text)).join('');
			if (!(await openDraft(h, text)))
				throw new Stop(problem('A draft cannot be opened on this document now.'));
			await keepRows(h, { role: side.role, kind: 'combined', reason: null });
			h.events.push(logged(h, 'clash.combined', { before: line.text, after: version }, side.role));
		},
		now
	);
}

/**
 * Says the two do not clash, with a reason everyone sees (TSK-A7386C): from either side, the team owner, the
 * document's owner or its creator. The finding is dismissed and stays in the record, which shows it with the reason.
 */
export function notAClash(
	db: Db,
	actorId: string,
	documentId: string,
	input: FoundInput & { reason: string },
	now: Date
): Promise<Done> {
	return acting(
		db,
		actorId,
		documentId,
		input,
		{ who: 'anyone', may: 'read' },
		async (h) => {
			const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
			if (reason === '') throw new Stop(problem('Say why this is not a clash: everyone sees it.'));
			if (reason.length > MAX_WHY)
				throw new Stop(problem(`Keep the reason under ${MAX_WHY} characters.`));
			const c = h.view.clash;
			await keepRows(h, h.side ? { role: h.side.role, kind: 'not_a_clash', reason } : null);
			h.events.push(
				// `before` names the checker that found it, so History can say "practice"; the reason is the person's.
				logged(
					h,
					CLASH_NOT_A_CLASH,
					{ before: checkerName(c.practice ? 'practice' : 'claude'), reason },
					h.side?.role ?? 'change'
				)
			);
			await close(h, 'dismissed', reason);
		},
		now
	);
}

/**
 * The tie-break: the team owner chooses a version, at any time, and so does the creator when the team has
 * no owner, who must say why (ADR-0006 rule 9). `take`: the change's words or the other side's. The other
 * is given up: a waiting change loses that step, and one left with nothing goes back to its author. An
 * official line is not changed by it.
 */
export function breakFoundTie(
	db: Db,
	actorId: string,
	documentId: string,
	input: FoundInput & { take: string; reason?: string },
	now: Date
): Promise<Done> {
	return acting(
		db,
		actorId,
		documentId,
		input,
		{ who: 'breaker', may: 'read' },
		async (h) => {
			if (input.take !== 'change' && input.take !== 'other')
				throw new Stop(problem('Pick one of the versions.'));
			const why = typeof input.reason === 'string' ? input.reason.trim() : '';
			if (needsReason(h.breaker) && why === '')
				throw new Stop(problem('Say why you settle it this way: everyone sees it.'));
			if (why.length > MAX_WHY)
				throw new Stop(problem(`Keep the reason under ${MAX_WHY} characters.`));
			const c = h.view.clash;
			const given: Role = input.take === 'change' ? 'other' : 'change';
			const loser = changeOf(h, given);
			await keepRows(h, null);
			h.events.push(
				logged(h, CLASH_SETTLED, {
					before: wordsOfSide(c, given),
					after: wordsOfSide(c, input.take),
					...(why !== '' ? { reason: why } : {})
				})
			);
			if (loser)
				if (
					await takeStepOut(
						h.tx,
						h.doc,
						h.sections,
						loser.change,
						loser.sectionId,
						wordsOfSide(c, input.take),
						false,
						h.member.label,
						h.now,
						h.events
					)
				)
					h.later.kick = true;
			await close(h, 'settled', why !== '' ? why : null);
		},
		now
	);
}

/**
 * Asks for a combined version of a clash's two sides: one `combine` entry in the waiting line, never a
 * second while one waits (TSK-EBF8FD). `clashId` names a clash the checker found; `sectionId`, a same-step
 * clash. Whoever is on a side may ask, and whoever breaks ties: the team owner, or the creator when the team
 * has no owner. The worker writes the suggestion;
 * adopting it is `combineVersions` or revising a change.
 */
export async function askForCombined(
	db: Db,
	actorId: string,
	documentId: string,
	input: { clashId?: string; sectionId?: string },
	now: Date
): Promise<Done> {
	if (input?.clashId !== undefined) {
		const done = await acting(
			db,
			actorId,
			documentId,
			{ clashId: input.clashId, seen: '' },
			{ who: 'asker', may: 'read', seen: false },
			async (h) => {
				const c = h.view.clash;
				await queueCombine(h.tx, h, {
					sectionId: c.sectionId,
					foundClashId: c.id,
					documentId: c.documentId,
					organizationId: c.organizationId,
					submissionId: h.view.change?.id ?? null
				});
			},
			now
		);
		// Asked for already: the same as having asked.
		return !done.ok && done === ASKED.answer ? { ok: true } : done;
	}

	const known = await reader(db, actorId, documentId);
	if (!known || !isId(input?.sectionId)) return problem(NOT_FOUND);
	await advanceDocument(db, documentId, now);
	const events: NewEvent[] = [];
	const done = await stopped(
		record(
			db,
			() => events,
			async (tx) => {
				const [doc] = await lockDocument(tx, documentId);
				const clash = (await clashesOn(tx, documentId, await waitingOn(tx, documentId))).find(
					(x) => x.sectionId === input.sectionId
				);
				if (!doc || !clash) throw new Stop(problem(SETTLED));
				const breaker = breakerOf(await standingOn(tx, documentId, actorId));
				if (!breaker && !clash.sides.some((s) => s.change.accountId === actorId))
					throw new Stop(problem(NOT_FOUND));
				await queueCombine(
					tx,
					{ member: known.member, now, events, later: { kick: false } },
					{
						sectionId: clash.sectionId,
						foundClashId: null,
						documentId,
						organizationId: known.member.organizationId,
						submissionId: clash.sides[0]!.change.id
					}
				);
				return { ok: true as const };
			}
		)
	);
	// Asked for already: the same as having asked.
	if (!done.ok && done !== ASKED.answer) return done;
	if (done.ok) void kick();
	await advanceDocument(db, documentId, now);
	return { ok: true };
}

/**
 * The combined version the checker offers for a clash, if one is still on offer. A found clash has its own;
 * a same-step clash is known by its step, and an offer counts only while the versions are those it was
 * made from (the worker keeps them, as JSON, in `seen`).
 */
export async function offeredCombine(
	db: Db,
	documentId: string,
	sectionId: string,
	foundClashId: string | null
): Promise<{ text: string; practice: boolean } | null> {
	const [row] = await db
		.select({ text: suggestion.text, practice: suggestion.practice, seen: suggestion.seen })
		.from(suggestion)
		.where(
			and(
				eq(suggestion.documentId, documentId),
				eq(suggestion.kind, 'combined'),
				eq(suggestion.state, 'offered'),
				foundClashId === null
					? and(isNull(suggestion.foundClashId), eq(suggestion.sectionId, sectionId))
					: eq(suggestion.foundClashId, foundClashId)
			)
		)
		.orderBy(desc(suggestion.at), desc(suggestion.id));
	if (!row) return null;
	if (
		foundClashId === null &&
		row.seen !== JSON.stringify(await stepVersions(db, documentId, sectionId))
	)
		return null;
	return { text: row.text, practice: row.practice };
}

/** The distinct versions of one step in the waiting changes, in the order the worker reads them. */
async function stepVersions(db: Db, documentId: string, sectionId: string): Promise<string[]> {
	const rows = await db
		.select({ after: submissionStep.after })
		.from(submissionStep)
		.innerJoin(submission, eq(submission.id, submissionStep.submissionId))
		.where(
			and(
				eq(submission.documentId, documentId),
				eq(submission.status, 'waiting'),
				eq(submissionStep.sectionId, sectionId),
				eq(submissionStep.kind, 'edited')
			)
		)
		.orderBy(asc(submission.submittedAt), asc(submission.id));
	return [...new Set(rows.map((r) => r.after ?? ''))].filter((v) => v.trim() !== '');
}

/** Adds the entry unless one waits already, and its line in the record. Throws `ASKED` when one does. */
async function queueCombine(
	tx: Db,
	h: { member: Member; now: Date; events: NewEvent[]; later: { kick: boolean } },
	about: {
		sectionId: string;
		foundClashId: string | null;
		documentId: string;
		organizationId: string;
		submissionId: string | null;
	}
): Promise<void> {
	// An archived document asks the checker for nothing: the call costs money and nobody would see it.
	const [doc] = await tx
		.select({ archivedAt: document.archivedAt })
		.from(document)
		.where(eq(document.id, about.documentId));
	if (!doc || doc.archivedAt) throw new Stop(problem(NOT_FOUND));
	const waiting = await tx.$count(
		checkEntry,
		and(
			eq(checkEntry.kind, 'combine'),
			eq(checkEntry.documentId, about.documentId),
			eq(checkEntry.sectionId, about.sectionId),
			about.foundClashId === null
				? isNull(checkEntry.foundClashId)
				: eq(checkEntry.foundClashId, about.foundClashId),
			inArray(checkEntry.status, ['waiting', 'taken'])
		)
	);
	if (waiting > 0) throw ASKED;
	if (await offeredCombine(tx, about.documentId, about.sectionId, about.foundClashId))
		throw OFFERED;
	await enqueueJob(tx, {
		kind: 'combine',
		documentId: about.documentId,
		organizationId: about.organizationId,
		sectionId: about.sectionId,
		foundClashId: about.foundClashId,
		now: h.now
	});
	h.events.push({
		documentId: about.documentId,
		organizationId: about.organizationId,
		submissionId: about.submissionId,
		sectionId: about.sectionId,
		type: CLASH_COMBINE_ASKED,
		actorLabel: h.member.label,
		viaAgent: false,
		at: h.now
	});
	h.later.kick = true;
}
