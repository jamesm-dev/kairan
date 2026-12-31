/**
 * The clash checker's worker (ADR-0008, ADR-0023, ADR-0031): it drains the waiting line. It takes the
 * entries that are due, a few at a time and oldest first, so two workers never take one; asks the checker
 * the line's setting picks; and writes what comes back, all or nothing, under the checker's own label. A
 * failed check is tried again later and finally left as it is; it never leaves half of a result.
 *
 * It runs inside the Netlify function `check-background` and, on a computer, inside the dev server, so
 * nothing here may import `$app/*` or the in-process database.
 */
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { and, asc, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { splitBlocks } from '#lib/documents/markdown/index.ts';
import { nextTryAt, type Checker } from '#lib/clashes.ts';
import {
	checkEntry,
	document,
	foundClash,
	teamKey,
	submissionStep,
	submission
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { lockDocument, sectionsOf } from '#lib/server/editor/rewrite.ts';
import { clashesOn } from '#lib/server/rounds/clash.ts';
import { keyFailed, keyWorked, type KeyFailure } from '#lib/server/team/key-health.ts';
import { teamKeyFor } from '#lib/server/team/key.ts';
import {
	CALL_TIMEOUT_MS,
	tooLargeForPass,
	tooLargeForStep,
	tooManyChanges,
	Unusable
} from '../mediator/answer.ts';
import { claudeMediator } from '../mediator/claude.ts';
import { claudeSuggester } from '../mediator/claude-suggest.ts';
import { openaiMediator } from '../mediator/openai.ts';
import { openaiSuggester } from '../mediator/openai-suggest.ts';
import {
	chooseMediator,
	usesTeamKey,
	type Chosen,
	type MediatorSetting
} from '../mediator/choose.ts';
import { offeredModels, type ScoredModel } from '../mediator/scores.ts';
import { verify, type CheckResult, type Mediator } from '../mediator/mediator.ts';
import { practiceMediator } from '../mediator/practice.ts';
import { practiceSuggester, type Suggester } from '../mediator/suggest.ts';
import { changeId } from './changes.ts';
import {
	anyOf,
	DEFAULT_CEILINGS,
	dueTeams,
	heldTeams,
	ownKeys,
	TEAM_PAGE,
	type Ceilings
} from './costs.ts';
import { lastEditorOf, pairsOf, prepareCheck, type OtherRef } from './input.ts';
import { enqueueCheck, enqueueJob, isDue, type Change } from './line.ts';
import type { CheckEntry } from './line.ts';
import {
	addedTokens,
	addTokens,
	finishQuietly,
	Gone,
	Lost,
	renewLease,
	Requeue,
	whoIsAsked,
	writeCheck,
	writeSuggestions,
	type ClashToWrite,
	type Ctx,
	type Lease,
	type Outcome,
	type SuggestionToWrite
} from './write.ts';

export type Used = Exclude<Chosen, { kind: 'off' }>;

export type Deps = {
	/** `MEDIATOR`. */
	setting?: MediatorSetting | undefined;
	/** The published site: no key and no setting means the checker is off, not the practice one. */
	hosted: boolean;
	/** `ANTHROPIC_API_KEY`: Kairan's own key. */
	ownerKey?: string | undefined;
	/** What opens a team's saved key (`lockFrom(TEAM_KEY_SECRET)`), or null. */
	lock: Buffer | null;
	/** How a key becomes a client: replaced in tests, which never reach the network. */
	client?: (key: string) => Anthropic;
	/** The same for a team's OpenAI key (ADR-0043): replaced in tests, which never reach the network. */
	openaiClient?: (key: string) => OpenAI;
	/** Replaces the checker itself: tests only. */
	mediator?: (used: Used) => Mediator;
	/** Replaces the suggester: tests only. */
	suggester?: (used: Used) => Suggester;
	/** How many entries one drain takes. */
	batch?: number;
	/** How many Claude checks one payer may start in a minute. */
	perMinute?: number;
	/** How long a worker may hold an entry before another may take it over. */
	leaseMs?: number;
	/** Kairan's own ceilings (`ceilingsOf`), in cents. Left out: the defaults, never no limit (ADR-0040 rule 6). */
	ceilings?: Ceilings;
	/** How many teams one take weighs at a time: tests only. */
	teamPage?: number;
	/** The models a team's key may run (`offeredModels()`, from scores.json): tests only. */
	offered?: ScoredModel[];
};

export const BATCH = 3;
/** A conservative pace under an API account's request limit (ADR-0023 rule 4). */
export const PER_MINUTE = 20;
export const LEASE_MS = 5 * 60 * 1000;
export { CALL_TIMEOUT_MS };
/**
 * The client of one Claude call: it gives up after `CALL_TIMEOUT_MS` and the SDK never tries again by itself. As
 * for OpenAI below, everything the SDK would read from the environment is written here instead (ADR-0049 rule 8):
 * Anthropic's own address (not `ANTHROPIC_BASE_URL`), the team's key alone (not `ANTHROPIC_AUTH_TOKEN`), logging
 * of warnings only (not `ANTHROPIC_LOG`, whose debug level prints requests, documents included), and no
 * OpenTelemetry spans (whose content mode would copy documents to wherever traces go).
 */
export const claudeClient = (apiKey: string) =>
	new Anthropic({
		apiKey,
		authToken: null,
		baseURL: 'https://api.anthropic.com',
		logLevel: 'warn',
		openTelemetry: false,
		timeout: CALL_TIMEOUT_MS,
		maxRetries: 0
	});
/**
 * The client of one OpenAI call (TSK-BEE698): the key and nothing else. The address is OpenAI's own, written here, so
 * neither the environment (`OPENAI_BASE_URL`) nor a team can send a key or a document anywhere else (ADR-0022);
 * the organisation and project the SDK would read from the environment are left out too.
 */
export const openaiClient = (apiKey: string) =>
	new OpenAI({
		apiKey,
		baseURL: 'https://api.openai.com/v1',
		organization: null,
		project: null,
		// Not `OPENAI_LOG`, whose debug level prints requests, documents included (ADR-0049 rule 8).
		logLevel: 'warn',
		timeout: CALL_TIMEOUT_MS,
		maxRetries: 0
	});
/** After a key or credit error the entry waits this long, and it uses no try. */
export const KEY_WAIT_MS = 30 * 60 * 1000;
const MINUTE = 60 * 1000;
/** A check keeps waiting on a key or credit error this long, and then stays as it is. */
const KEY_GIVE_UP_MS = 7 * 24 * 60 * MINUTE;
/** The wording calls one check may make, and so the most it may spend on them. */
export const MOST_WORDING = 10;
/** The most a suggested step may grow to, against the step it replaces. */
const GROWTH = 3;
const MOST_GROWTH_BASE = 2_000;
/** The clashes one check may open: a checker run wild must not fill a document with them. */
const MOST_CLASHES = 20;
/** Held while entries are taken, so two workers never count the pace on the same numbers. */
const TAKE_LOCK = 7_461_023;

/** What is written in `error`: a fixed code, never a message, which could carry document text or a key. */
export const CODES = {
	failed: 'checker_failed',
	key: 'key_or_credit',
	input: 'no_input',
	/** The input cannot come back whole in one answer, in the time a call has: no call is made. */
	tooLarge: 'too_large',
	gaveUp: 'gave_up',
	/** The answer stopped before it was whole (cut off, or refused): the same input would stop it again. */
	unusable: 'answer_unusable',
	/** The entry carries what a call cost for one payer, and another payer would now pay: it ends, and a new one waits. */
	payer: 'payer_changed'
} as const;

export type DrainResult = {
	taken: number;
	done: number;
	failed: number;
	retried: number;
	paced: number;
	/** Entries ended and queued again for another payer (more is waiting). */
	requeued: number;
};

const none = (): DrainResult => ({
	taken: 0,
	done: 0,
	failed: 0,
	retried: 0,
	paced: 0,
	requeued: 0
});

type Taken = {
	entry: CheckEntry;
	used: Used;
	lease: Date;
	/** For a team's own key: when the key this entry's call used was saved (a key saved since is not blamed for it). */
	keySetAt?: Date;
	/** What the calls made for this entry have cost so far, failed ones too: set once the entry is read. */
	spent?: () => { tokensIn: number; tokensOut: number };
};

/** A key that does not work, or an account with no credit left: waiting longer may mend it, trying does not. */
function keyOrCredit(error: unknown): boolean {
	const e = error as { status?: unknown; message?: unknown } | null;
	const status = typeof e?.status === 'number' ? e.status : 0;
	if (status === 401 || status === 402 || status === 403) return true;
	return status === 400 && typeof e?.message === 'string' && /credit balance/i.test(e.message);
}

/**
 * What a failed call on a team's own key says about the key, from the SDK's status alone (never its message, which
 * may repeat part of the key; the one text test only asks whether it names the credit balance): refused (401), out of
 * credit (402, a 400 naming the credit balance, or an OpenAI 429 whose code or type says the balance is spent) or gone
 * (403, 404). Anything else (a 400 or 413 the document caused, any other 429, a 5xx, a dropped connection, our own
 * error) says nothing about the key and is an ordinary failure.
 */
export function keyFailureOf(error: unknown): KeyFailure | null {
	const e = error as { status?: unknown; message?: unknown } | null;
	const status = typeof e?.status === 'number' ? e.status : null;
	if (status === 401) return 'refused';
	if (status === 402) return 'no_credit';
	if (error instanceof OpenAI.APIError) {
		// OpenAI says a spent balance in the error's code or type on a 429, never in its words (ADR-0043 rule 9); any
		// other 429 is a rate limit and is tried again.
		const spent = (v: unknown) => v === 'credit_balance_exhausted' || v === 'insufficient_quota';
		if (status === 429 && (spent(error.code) || spent(error.type))) return 'no_credit';
	} else if (
		status === 400 &&
		typeof e?.message === 'string' &&
		/credit balance/i.test(e.message)
	) {
		return 'no_credit';
	}
	if (status === 403 || status === 404) return 'gone';
	return null;
}

/**
 * Takes the entries that are due. Nothing is taken when the checker is off for it: not by the setting, and
 * not for a published site that has no key. Claude checks are paced per payer, counted from the database.
 */
async function take(
	db: Db,
	now: Date,
	deps: Deps
): Promise<{
	taken: Taken[];
	paced: number;
	/** Entries ended and queued again for another payer: more work waits, so a drain goes on. */
	requeued: number;
	unopened: { organizationId: string; setAt: Date | undefined }[];
}> {
	const batch = deps.batch ?? BATCH;
	const perMinute = deps.perMinute ?? PER_MINUTE;
	const leaseMs = deps.leaseMs ?? LEASE_MS;
	const page = deps.teamPage ?? TEAM_PAGE;
	const offered = deps.offered ?? offeredModels();
	const lease = new Date(now.getTime() + leaseMs);
	return db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(${TAKE_LOCK})`);
		const recent = new Map<string | null, number>();
		const started = new Map<string | null, number>();
		const out: Taken[] = [];
		let paced = 0;
		let requeued = 0;
		// What the claude checks a payer started in the last minute, counted once per take.
		const recentOf = async (payer: string | null) => {
			if (!recent.has(payer)) {
				// When an entry was taken is its lease, less the lease's length.
				const since = new Date(now.getTime() - MINUTE + leaseMs);
				recent.set(
					payer,
					await tx.$count(
						checkEntry,
						and(
							eq(checkEntry.checker, 'claude'),
							payer === null ? isNull(checkEntry.paidBy) : eq(checkEntry.paidBy, payer),
							gt(checkEntry.takenUntil, since)
						)
					)
				);
			}
			return recent.get(payer) ?? 0;
		};
		// What Kairan's own key (or the practice checker) would do for a team that has no key of its own in use.
		const plain = chooseMediator({
			setting: deps.setting,
			hosted: deps.hosted,
			ownerKey: deps.ownerKey,
			offered
		});
		const looksAtTeamKeys = usesTeamKey(deps.setting, deps.hosted);
		// A team's own key is opened only for an entry of that team that is due and in the window, once per take, and
		// stays in this worker. The entry can still be left for its payer's pace after the key opens. Null: it does not
		// open (no secret, another secret, a changed value), and the team's entries wait, never on Kairan's key.
		const opened = new Map<string, Used | null>();
		const savedAt = new Map<string, Date>();
		const openKey = async (organizationId: string): Promise<Used | null> => {
			if (opened.has(organizationId)) return opened.get(organizationId) ?? null;
			const key = await teamKeyFor(tx, deps.lock, organizationId);
			const chosen = key
				? chooseMediator({
						setting: deps.setting,
						hosted: deps.hosted,
						teamKey: key,
						ownerKey: deps.ownerKey,
						offered
					})
				: null;
			const used = chosen?.kind === 'claude' && chosen.paidBy === 'team' ? chosen : null;
			opened.set(organizationId, used);
			if (key) savedAt.set(organizationId, key.setAt);
			return used;
		};
		const unopened = new Map<string, Date | undefined>();
		// The teams with something due, a page at a time, the ones waiting longest first. A page whose teams a limit
		// (or the setting) holds all is passed over for the next, so held teams never keep others from being taken, and
		// no take weighs more than a page of teams however many wait.
		let due: CheckEntry[];
		// `chosen` null: the team's own key pays, and is opened later.
		const picked = new Map<string, { chosen: Used | null; payer: string | null }>();
		for (let n = 0; ; n++) {
			const teams = await dueTeams(tx, now, n, page);
			// Which teams pay with their own key is read for the page in one grouped select, and no key is opened.
			const own = looksAtTeamKeys ? await ownKeys(tx, teams, offered) : new Map();
			for (const organizationId of teams) {
				if (own.has(organizationId)) {
					picked.set(organizationId, { chosen: null, payer: organizationId });
					continue;
				}
				if (plain.kind === 'off') continue;
				picked.set(organizationId, { chosen: plain, payer: null });
			}
			// The limits are read here, in the transaction that takes entries, under the take lock, for the page at
			// once in a few queries: a month's spending is what the entries cost, so no more than the entries in
			// flight can pass a limit.
			const limits = await heldTeams(
				tx,
				[...picked.keys()],
				now,
				deps.ceilings ?? DEFAULT_CEILINGS,
				(id) => (picked.get(id)?.payer ? 'team' : 'kairan')
			);
			let open = [...picked.keys()].filter((id) => limits.get(id) === null);
			// A payer already at its pace is left out of the window the way a held team is: a team whose own key is
			// past its pace cannot fill the window and stall the others. Its entries count as paced, for the wait.
			const over = new Set<string | null>();
			for (const payer of new Set(open.map((id) => picked.get(id)!.payer))) {
				const claude = payer !== null || plain.kind === 'claude';
				if (claude && (await recentOf(payer)) >= perMinute) over.add(payer);
			}
			if (over.size > 0) {
				const slowed = open.filter((id) => over.has(picked.get(id)!.payer));
				paced += await tx.$count(
					checkEntry,
					and(isDue(now), anyOf(checkEntry.organizationId, slowed))
				);
				open = open.filter((id) => !over.has(picked.get(id)!.payer));
			}
			if (open.length > 0) {
				due = await tx
					.select()
					.from(checkEntry)
					.where(and(isDue(now), anyOf(checkEntry.organizationId, open)))
					.orderBy(asc(checkEntry.enqueuedAt), asc(checkEntry.id))
					.limit(batch * 4)
					.for('update', { skipLocked: true });
				break;
			}
			if (teams.length < page) return { taken: out, paced, requeued, unopened: [] };
			picked.clear();
		}
		for (const entry of due) {
			if (out.length >= batch) break;
			const { chosen: first, payer } = picked.get(entry.organizationId)!;
			// A change has one check that counts: the newest. An older one that waits is out of date (its
			// steps were revised, or taken out), and is finished without a call.
			if (entry.kind === 'check' && entry.submissionId) {
				const newer = await tx.$count(
					checkEntry,
					and(
						eq(checkEntry.submissionId, entry.submissionId),
						eq(checkEntry.kind, 'check'),
						inArray(checkEntry.status, ['waiting', 'taken']),
						ne(checkEntry.id, entry.id),
						or(
							gt(checkEntry.enqueuedAt, entry.enqueuedAt),
							and(eq(checkEntry.enqueuedAt, entry.enqueuedAt), gt(checkEntry.id, entry.id))
						)
					)
				);
				if (newer > 0) {
					await tx
						.update(checkEntry)
						.set({
							status: 'done',
							changes: null,
							error: null,
							checker: null,
							// The team's own payer stays, so its entries sit in its own column; what a call cost stays where it was paid.
							paidBy: carriesTokens(entry) ? entry.paidBy : payer,
							finishedAt: now
						})
						.where(eq(checkEntry.id, entry.id));
					continue;
				}
			}
			// What a call cost is never moved to another payer: an entry that carries tokens ends where it is, and the
			// same work waits as a new entry for the payer it has now (it keeps the tries used so far, one more for a worker that died).
			if (carriesTokens(entry) && entry.paidBy !== payer) {
				await tx
					.update(checkEntry)
					.set({ status: 'failed', changes: null, error: CODES.payer, finishedAt: now })
					.where(eq(checkEntry.id, entry.id));
				const again = {
					documentId: entry.documentId,
					organizationId: entry.organizationId,
					now,
					paidBy: payer
				};
				const id =
					entry.kind === 'check'
						? await enqueueCheck(tx, {
								...again,
								submissionId: entry.submissionId,
								revision: entry.revision ?? 0,
								changes: (entry.changes ?? []) as Change[]
							})
						: await enqueueJob(tx, {
								...again,
								kind: entry.kind,
								sectionId: entry.sectionId,
								foundClashId: entry.foundClashId,
								submissionId: entry.submissionId,
								revision: entry.revision,
								changes: entry.changes as Change[] | null
							});
				await tx
					.update(checkEntry)
					.set({ tries: entry.tries + (entry.status === 'taken' ? 1 : 0) })
					.where(eq(checkEntry.id, id));
				requeued += 1;
				continue;
			}
			let chosen = first;
			if (!chosen) {
				chosen = await openKey(entry.organizationId);
				if (!chosen) {
					// The key will not open: the entry waits like any key trouble, never on Kairan's key.
					if (!unopened.has(entry.organizationId)) {
						// Which key it was, so a key saved by the time this is said is not blamed for it.
						const [saved] = await tx
							.select({ setAt: teamKey.setAt })
							.from(teamKey)
							.where(eq(teamKey.organizationId, entry.organizationId));
						unopened.set(entry.organizationId, saved?.setAt);
					}
					// A key that stays shut for a week is left as it is, like any other key trouble.
					const gaveUp = now.getTime() - entry.enqueuedAt.getTime() >= KEY_GIVE_UP_MS;
					await tx
						.update(checkEntry)
						.set(
							gaveUp
								? { status: 'failed', changes: null, error: CODES.key, finishedAt: now }
								: {
										status: 'waiting',
										notBefore: new Date(now.getTime() + KEY_WAIT_MS),
										error: CODES.key
									}
						)
						.where(eq(checkEntry.id, entry.id));
					continue;
				}
			}
			if (chosen.kind === 'claude') {
				if ((await recentOf(payer)) + (started.get(payer) ?? 0) >= perMinute) {
					paced += 1;
					continue;
				}
				started.set(payer, (started.get(payer) ?? 0) + 1);
			}
			// An entry whose worker died counts as a try, or one that kills its worker would be taken forever.
			const retaken = entry.status === 'taken';
			const tries = entry.tries + (retaken ? 1 : 0);
			if (retaken && nextTryAt(tries, now) === null) {
				await tx
					.update(checkEntry)
					.set({ status: 'failed', tries, changes: null, error: CODES.gaveUp, finishedAt: now })
					.where(eq(checkEntry.id, entry.id));
				continue;
			}
			await tx
				.update(checkEntry)
				.set({
					status: 'taken',
					takenUntil: lease,
					tries,
					checker: chosen.kind,
					paidBy: payer
				})
				.where(eq(checkEntry.id, entry.id));
			out.push({
				entry: { ...entry, tries, status: 'taken', takenUntil: lease },
				used: chosen,
				lease,
				...(savedAt.has(entry.organizationId)
					? { keySetAt: savedAt.get(entry.organizationId)! }
					: {})
			});
		}
		return {
			taken: out,
			paced,
			requeued,
			unopened: [...unopened].map(([organizationId, setAt]) => ({ organizationId, setAt }))
		};
	});
}

/** The entry did not work out: another try later, or, after the last, left as it is. */
async function fail(db: Db, t: Taken, error: unknown, now: Date): Promise<'failed' | 'retried'> {
	// What the failed call cost stays on the entry, whatever happens to it next: a check that fails again and
	// again still counts toward the monthly limits (ADR-0040). It is added to what the entry carries, and if the
	// entry is no longer this worker's it is added all the same.
	const paid = spentOn(t);
	const mine = and(
		eq(checkEntry.id, t.entry.id),
		eq(checkEntry.status, 'taken'),
		eq(checkEntry.takenUntil, t.lease)
	);
	const write = async (set: Partial<typeof checkEntry.$inferInsert>) => {
		const rows = await db
			.update(checkEntry)
			.set({ ...set, ...paid })
			.where(mine)
			.returning({ id: checkEntry.id });
		if (rows.length === 0) await addSpent(db, t);
	};
	// A failure of a team's own key is written on the key, once for each failure (not for each retry), and the check
	// waits for the key, never for Kairan's (ADR-0040 rule 10). The company's own message is never kept.
	const ownKey = t.used.kind === 'claude' && t.used.paidBy === 'team';
	const keyFailure = ownKey ? keyFailureOf(error) : null;
	if (keyFailure) {
		try {
			await keyFailed(db, t.entry.organizationId, keyFailure, now, t.keySetAt);
		} catch {
			// The database is away: the entry below cannot be written either, and is tried again once its lease is up.
		}
	}
	const keyWaits = ownKey ? keyFailure !== null : keyOrCredit(error);
	if (keyWaits) {
		// A key that stays bad for a week is left as it is, like any other check that cannot be done.
		if (now.getTime() - t.entry.enqueuedAt.getTime() >= KEY_GIVE_UP_MS) {
			await write({ status: 'failed', changes: null, error: CODES.key, finishedAt: now });
			return 'failed';
		}
		// Not the document's fault and no try used: it waits for a mended key or a topped-up account.
		await write({
			status: 'waiting',
			notBefore: new Date(now.getTime() + KEY_WAIT_MS),
			error: CODES.key
		});
		return 'retried';
	}
	const code =
		error instanceof TooLarge
			? CODES.tooLarge
			: error instanceof BadInput
				? CODES.input
				: error instanceof Unusable
					? CODES.unusable
					: CODES.failed;
	const tries = t.entry.tries + 1;
	const next = code === CODES.failed ? nextTryAt(tries, now) : null;
	if (next === null) {
		await write({ status: 'failed', tries, changes: null, error: code, finishedAt: now });
		return 'failed';
	}
	await write({ status: 'waiting', tries, notBefore: next, error: code });
	return 'retried';
}

const carriesTokens = (e: CheckEntry) => e.tokensIn + e.tokensOut > 0;

class BadInput extends Error {}
/** An input that cannot come back whole in one answer: ended at once, and said so. */
class TooLarge extends BadInput {}

/** The most characters of a finding's "why" that are kept. */
export const MOST_WHY = 1_000;
function capWhy(why: string): string {
	return [...why.slice(0, MOST_WHY * 2)].slice(0, MOST_WHY).join('');
}

/**
 * The columns that add what this worker's calls cost to what the entry already carries (the model, when the call was
 * Claude's and the entry has none yet). Nothing when no call was made.
 */
function spentOn(t: Taken) {
	const used = t.spent?.();
	const tokensIn = clampInt(used?.tokensIn);
	const tokensOut = clampInt(used?.tokensOut);
	if (tokensIn + tokensOut === 0) return {};
	return {
		...addedTokens(tokensIn, tokensOut),
		...(t.used.kind === 'claude' && !t.entry.model ? { model: t.used.model } : {})
	};
}

/**
 * This worker lost the entry to another while its call ran: nothing of the answer is written, but the call was paid
 * for. Its tokens are added to the entry, whoever has it now, so the limits count them.
 */
async function addSpent(db: Db, t: Taken): Promise<void> {
	const used = t.spent?.();
	const tokensIn = clampInt(used?.tokensIn);
	const tokensOut = clampInt(used?.tokensOut);
	if (tokensIn + tokensOut === 0) return;
	await addTokens(db, t.entry.id, tokensIn, tokensOut);
}

/** The change went official while it was read: back in the line at once, no try used. */
async function putBack(db: Db, t: Taken, now: Date, paid: Outcome | null = null): Promise<void> {
	// A call already made keeps what it cost on the waiting entry (the columns are counts, so it does not look
	// done), and the next call adds to it.
	const rows = await db
		.update(checkEntry)
		.set({
			status: 'waiting',
			notBefore: now,
			error: null,
			...(paid
				? { model: paid.model, ...addedTokens(paid.tokensIn, paid.tokensOut), ms: paid.ms }
				: {})
		})
		.where(
			and(
				eq(checkEntry.id, t.entry.id),
				eq(checkEntry.status, 'taken'),
				eq(checkEntry.takenUntil, t.lease)
			)
		)
		.returning({ id: checkEntry.id });
	// The entry is another worker's now: the call was paid for all the same.
	if (rows.length === 0 && paid) await addTokens(db, t.entry.id, paid.tokensIn, paid.tokensOut);
}

const fitsLength = (step: string, suggested: string) =>
	suggested.length <= Math.max(MOST_GROWTH_BASE, step.length * GROWTH);

/** Whether a suggestion can stand in for the step: one block of the step's own kind, of a sane length. */
function fitsStep(step: string, suggested: string): boolean {
	return sameKind(step, suggested) && fitsLength(step, suggested);
}

const clampInt = (n: unknown) => {
	const v = Math.trunc(Number(n));
	return Number.isFinite(v) && v > 0 ? Math.min(v, 2_000_000_000) : 0;
};

type Done = 'done' | 'skipped';
type Finish = () => Promise<Done>;

const settle = <T>(run: () => Promise<T>) =>
	(async () => run())().then(
		(v) => ({ ok: true as const, v }),
		(e: unknown) => ({ ok: false as const, e })
	);

function mediatorFor(deps: Deps, used: Used): Mediator {
	if (deps.mediator) return deps.mediator(used);
	if (used.kind === 'practice') return practiceMediator();
	if (used.company === 'openai') {
		const client = deps.openaiClient ? deps.openaiClient(used.key) : openaiClient(used.key);
		return openaiMediator(client, { model: used.model, effort: used.effort });
	}
	const client = deps.client ? deps.client(used.key) : claudeClient(used.key);
	return claudeMediator(client, { model: used.model, effort: used.effort });
}

function suggesterFor(deps: Deps, used: Used): Suggester {
	if (deps.suggester) return deps.suggester(used);
	if (used.kind === 'practice') return practiceSuggester();
	if (used.company === 'openai') {
		const client = deps.openaiClient ? deps.openaiClient(used.key) : openaiClient(used.key);
		return openaiSuggester(client, { model: used.model, effort: used.effort });
	}
	const client = deps.client ? deps.client(used.key) : claudeClient(used.key);
	return claudeSuggester(client, { model: used.model, effort: used.effort });
}

/** A wording suggestion replaces one step: it must be exactly one block, of the kind the step is. */
function sameKind(step: string, suggested: string): boolean {
	const was = splitBlocks(step);
	const now = splitBlocks(suggested);
	return was.length === 1 && now.length === 1 && was[0]!.kind === now[0]!.kind;
}

const LABELS = ['contradiction', 'wording', 'addition'] as const;

/** Reads what the entry needs and starts the call; the returned function writes what comes back. */
async function start(db: Db, t: Taken, deps: Deps, now: Date): Promise<Finish> {
	const { entry, used } = t;
	const checker: Checker = used.kind;
	const quiet: Finish = async () => {
		await finishQuietly(db, t, now);
		return 'skipped';
	};
	// A slow phase asks for more time first, while the entry is still this worker's. The time is the
	// drain's own `now` and what has passed since, never the clock.
	const leaseMs = deps.leaseMs ?? LEASE_MS;
	const startedAt = performance.now();
	const renew = () =>
		renewLease(db, t, new Date(now.getTime() + Math.ceil(performance.now() - startedAt) + leaseMs));
	if (entry.kind === 'check') {
		const p = await prepareCheck(db, entry);
		if ('skipped' in p) {
			if (p.skipped === 'bad') throw new BadInput();
			return quiet;
		}
		// More changes than an answer can label: no call is made, and the check is not made (too large).
		if (used.kind === 'claude' && tooManyChanges(p.input.changes.length)) throw new TooLarge();
		await renew();
		const mediator = mediatorFor(deps, used);
		// The wording suggester is made later, once the check has answered: its calls count as well.
		let wording: Suggester | null = null;
		t.spent = () => {
			const a = mediator.usage();
			const b = wording?.usage() ?? { tokensIn: 0, tokensOut: 0 };
			return { tokensIn: a.tokensIn + b.tokensIn, tokensOut: a.tokensOut + b.tokensOut };
		};
		const began = performance.now();
		const called = settle(() => mediator.check(p.input));
		return async () => {
			const answered = await called;
			if (!answered.ok) throw answered.e;
			const res: CheckResult = answered.v;
			// Whatever the checker says is checked again here: it may only quote what is really there.
			const checked = verify(p.input, {
				contradictions: res.contradictions,
				labels: Object.entries(res.labels).map(([change, label]) => ({ change, label }))
			});
			const clashes =
				checked.contradictions.length > 0 && !p.official
					? await clashesOn(db, entry.documentId, p.waiting)
					: [];
			const covered = (sectionId: string, ref: OtherRef) =>
				(ref.replaces ?? ref.sectionId) === sectionId &&
				clashes.some(
					(c) =>
						c.sectionId === sectionId &&
						p.submission !== null &&
						c.sides.some((s) => s.change.id === p.submission?.id) &&
						c.sides.some((s) => s.change.id === ref.submissionId)
				);
			const { pairs, covered: held } = pairsOf(p, checked.contradictions, covered);
			const editors = new Map<string, string | null>();
			const toWrite: ClashToWrite[] = [];
			const editorOf = async (line: string) => {
				if (!editors.has(line))
					editors.set(line, await lastEditorOf(db, entry.documentId, entry.organizationId, line));
				return editors.get(line) ?? null;
			};
			for (const pair of pairs.slice(0, MOST_CLASHES)) {
				// A direct change is an official line already: its person is that line's last editor.
				const changeSide = p.submission ? p.submission.accountId : p.author;
				let otherSide = pair.other.line
					? await editorOf(pair.other.sectionId)
					: pair.other.ref.accountId;
				// One person cannot be both sides: nobody is left to ask about their own words.
				if (otherSide === changeSide) otherSide = null;
				toWrite.push({
					sectionId: pair.ownSectionId,
					text: pair.ownText,
					quote: pair.changeQuote,
					otherSubmissionId: pair.other.line ? null : pair.other.ref.submissionId,
					otherSectionId: pair.other.line ? pair.other.sectionId : pair.other.ref.sectionId,
					otherText: pair.other.line ? pair.other.text : pair.other.ref.text,
					otherQuote: pair.otherQuote,
					// The model's words are shown as text: a bounded length, cut at a whole character.
					why: capWhy(pair.why),
					changeSide,
					otherSide,
					otherReason: pair.other.line ? null : pair.other.ref.reason,
					reason: p.reason
				});
			}
			const clashing = new Set(pairs.slice(0, MOST_CLASHES).map((x) => x.ownIndex));
			const labels: { sectionId: string; label: (typeof LABELS)[number] }[] = [];
			const suggestions: SuggestionToWrite[] = [];
			const suggester = suggesterFor(deps, used);
			wording = suggester;
			const around = p.input.document.sections;
			const asking: { sectionId: string; words: string }[] = [];
			for (const [i, step] of p.own.entries()) {
				const sectionId = p.ownSections[i];
				const label = checked.labels[changeId(i)];
				if (!sectionId || !LABELS.some((l) => l === label)) continue;
				// "Contradiction" only where a clash is shown for the step, or a same-step clash covers it.
				if (label === 'contradiction' && !clashing.has(i) && !held.has(i)) continue;
				labels.push({ sectionId, label: label as (typeof LABELS)[number] });
				const words = step.after;
				if (
					label === 'wording' &&
					words &&
					(step.type === 'edit' || step.type === 'add') &&
					asking.length < MOST_WORDING &&
					// A step too large to come back whole in time is not asked about: the check stands without it.
					!(used.kind === 'claude' && tooLargeForStep(words))
				)
					asking.push({ sectionId, words });
			}
			// The wording calls cost money and time: a few at most, all at once, with more time asked for first.
			if (asking.length > 0) await renew();
			const better = await Promise.all(
				asking.map(async ({ words }) => {
					try {
						return await suggester.wording(words, { title: p.title, steps: around });
					} catch {
						// Wording is advice, and the check still stands without it.
						return null;
					}
				})
			);
			asking.forEach(({ sectionId, words }, k) => {
				const text = better[k];
				if (
					typeof text === 'string' &&
					text.trim() !== '' &&
					text !== words &&
					fitsStep(words, text)
				)
					suggestions.push({
						kind: 'wording',
						submissionId: p.submission?.id ?? null,
						sectionId,
						seen: words,
						baseVersion: p.version,
						was: words,
						text
					});
			});
			const spent = suggester.usage();
			const ctx: Ctx = {
				documentId: entry.documentId,
				organizationId: entry.organizationId,
				now,
				checker,
				practice: used.kind === 'practice'
			};
			const outcome: Outcome = {
				checker,
				model: String(res.model ?? used.kind).slice(0, 200),
				tokensIn: clampInt(clampInt(res.tokensIn) + clampInt(spent.tokensIn)),
				tokensOut: clampInt(clampInt(res.tokensOut) + clampInt(spent.tokensOut)),
				ms: clampInt(entry.ms + Math.max(res.ms, performance.now() - began)),
				misquoted: clampInt(res.misquoted) + checked.misquoted,
				now
			};
			try {
				await renew();
				await writeCheck(db, t, {
					submission: p.submission,
					own: p.own,
					ctx,
					outcome,
					labels,
					clashes: toWrite,
					suggestions,
					asked: (c) => whoIsAsked(c, p.submission?.id ?? null)
				});
			} catch (error) {
				if (error instanceof Gone) {
					await finishQuietly(db, t, now, outcome);
					return 'skipped';
				}
				if (error instanceof Lost) {
					await addSpent(db, t);
					return 'skipped';
				}
				if (error instanceof Requeue) {
					await putBack(db, t, now, outcome);
					return 'skipped';
				}
				throw error;
			}
			return 'done';
		};
	}

	// The version and the steps are read together: a pass is made of one version and nothing else.
	const read = await db.transaction(async (tx) => {
		// Under the document's lock, so the version and the steps are of one commit.
		await lockDocument(tx, entry.documentId);
		const [found] = await tx
			.select({ title: document.title, version: document.version })
			.from(document)
			.where(eq(document.id, entry.documentId));
		const steps = (await sectionsOf(tx, entry.documentId)).map(({ id, text }) => ({ id, text }));
		return { doc: found, sections: steps };
	});
	const { doc, sections } = read;
	if (!doc) return quiet;
	// A pass was queued for one version of the document: made on another, it would be advice on words that
	// are no longer there.
	if (entry.kind === 'pass' && entry.revision !== null && doc.version !== entry.revision)
		return quiet;
	await renew();
	const suggester = suggesterFor(deps, used);
	t.spent = () => suggester.usage();
	const ctx: Ctx = {
		documentId: entry.documentId,
		organizationId: entry.organizationId,
		now,
		checker,
		practice: used.kind === 'practice'
	};
	const began = performance.now();
	const outcomeOf = (): Outcome => {
		const spent = suggester.usage();
		return {
			checker,
			model: used.kind === 'claude' ? used.model : suggester.name,
			// What earlier tries of this entry already cost stays in the total.
			tokensIn: clampInt(spent.tokensIn),
			tokensOut: clampInt(spent.tokensOut),
			ms: clampInt(performance.now() - began),
			misquoted: null,
			now
		};
	};
	if (entry.kind === 'pass') {
		if (sections.length === 0) return quiet;
		// A whole document that cannot be returned in one answer: no call is made.
		if (used.kind === 'claude' && tooLargeForPass(sections)) throw new TooLarge();
		const called = settle(() => suggester.pass(sections, { title: doc.title, steps: sections }));
		return async () => {
			const answered = await called;
			if (!answered.ok) throw answered.e;
			await renew();
			const was = new Map(sections.map((s) => [s.id, s.text]));
			const seen = new Set<string>();
			const rows: SuggestionToWrite[] = [];
			for (const s of answered.v) {
				const before = was.get(s.id);
				if (before === undefined || seen.has(s.id) || typeof s.text !== 'string') continue;
				seen.add(s.id);
				if (s.text === before || s.text.trim() === '' || !fitsStep(before, s.text)) continue;
				rows.push({
					kind: 'pass',
					submissionId: null,
					sectionId: s.id,
					seen: before,
					baseVersion: doc.version,
					was: before,
					text: s.text
				});
			}
			return finishJob(db, t, ctx, outcomeOf(), rows);
		};
	}

	// A combine is for one step: the versions of it that clash.
	if (!entry.sectionId) throw new BadInput();
	const versions = await versionsFor(db, entry);
	if (versions.length < 2) return quiet;
	if (used.kind === 'claude' && tooLargeForStep(...versions)) throw new TooLarge();
	const called = settle(() => suggester.combine(versions, { title: doc.title, steps: sections }));
	return async () => {
		const answered = await called;
		if (!answered.ok) throw answered.e;
		await renew();
		const text = answered.v;
		if (typeof text !== 'string' || text.trim() === '') throw new Error('empty');
		return finishJob(db, t, ctx, outcomeOf(), [
			{
				kind: 'combined',
				submissionId: entry.submissionId,
				sectionId: entry.sectionId,
				foundClashId: entry.foundClashId,
				// The versions as they stood, so taking it later can tell whether they still do.
				seen: JSON.stringify(versions),
				baseVersion: doc.version,
				was: null,
				text
			}
		]);
	};
}

/** The words of each version of the step a combine is for. */
async function versionsFor(db: Db, entry: CheckEntry): Promise<string[]> {
	if (entry.foundClashId) {
		const [clash] = await db
			.select({
				text: foundClash.text,
				otherText: foundClash.otherText,
				documentId: foundClash.documentId
			})
			.from(foundClash)
			.where(eq(foundClash.id, entry.foundClashId));
		if (!clash || clash.documentId !== entry.documentId) return [];
		return [...new Set([clash.text, clash.otherText])].filter((v) => v.trim() !== '');
	}
	if (!entry.sectionId) return [];
	const rows = await db
		.select({ after: submissionStep.after })
		.from(submissionStep)
		.innerJoin(submission, eq(submission.id, submissionStep.submissionId))
		.where(
			and(
				eq(submission.documentId, entry.documentId),
				eq(submission.status, 'waiting'),
				eq(submissionStep.sectionId, entry.sectionId),
				eq(submissionStep.kind, 'edited')
			)
		)
		.orderBy(asc(submission.submittedAt), asc(submission.id));
	return [...new Set(rows.map((r) => r.after ?? ''))].filter((v) => v.trim() !== '');
}

async function finishJob(
	db: Db,
	l: Lease,
	ctx: Ctx,
	outcome: Outcome,
	suggestions: SuggestionToWrite[]
): Promise<Done> {
	try {
		await writeSuggestions(db, l, { ctx, outcome, suggestions });
	} catch (error) {
		if (error instanceof Lost) {
			await addSpent(db, l as Taken);
			return 'skipped';
		}
		if (error instanceof Gone) {
			// Nothing is written, but the call was made: it keeps what it cost.
			await finishQuietly(db, l, ctx.now, outcome);
			return 'skipped';
		}
		throw error;
	}
	return 'done';
}

/**
 * One turn of the worker: takes what is due and does it. With the checker off, nothing is taken at all.
 * Never throws for one entry's failure: each is dealt with on its own.
 */
export async function drain(db: Db, now: Date, deps: Deps): Promise<DrainResult> {
	if (deps.setting === 'off') return none();
	const { taken, paced, requeued, unopened } = await take(db, now, deps);
	const result = { ...none(), taken: taken.length, paced, requeued };
	// A team's key that would not open is a key that is gone: said to its owner, once, and the entries waited above.
	for (const { organizationId, setAt } of unopened) {
		try {
			await keyFailed(db, organizationId, 'gone', now, setAt);
		} catch {
			// The database is away: the next take finds the same key and says it again.
		}
	}
	const jobs: { t: Taken; finish: Finish }[] = [];
	// Reading goes one entry after another; the calls to the checker, once started, overlap.
	for (const t of taken) {
		try {
			jobs.push({ t, finish: await start(db, t, deps, now) });
		} catch (error) {
			jobs.push({
				t,
				finish: () => {
					throw error;
				}
			});
		}
	}
	for (const { t, finish } of jobs) {
		try {
			if ((await finish()) === 'done') {
				result.done += 1;
				// The key answered: a failure it had is over.
				if (t.used.kind === 'claude' && t.used.paidBy === 'team') {
					try {
						await keyWorked(db, t.entry.organizationId, now, t.keySetAt);
					} catch {
						// The database is away: the next success says it.
					}
				}
			}
		} catch (error) {
			// Another worker has the entry now: it is theirs, and nothing of ours is written.
			if (error instanceof Lost) {
				try {
					await addSpent(db, t);
				} catch {
					// The database is away: the count is short by this call, and nothing else is lost.
				}
				continue;
			}
			try {
				result[await fail(db, t, error, now)] += 1;
			} catch {
				// The database is away: the entry stays taken, and is tried again once its time is up.
			}
		}
	}
	return result;
}

export type DrainOptions = {
	/** The longest to keep going; a Netlify background function has 15 minutes. */
	budgetMs?: number;
	sleep?: (ms: number) => Promise<void>;
};

/** Drains until nothing is due, waiting out the pace while there is time. */
export async function drainAll(
	db: Db,
	deps: Deps,
	clock: () => Date,
	{
		budgetMs = 10 * MINUTE,
		sleep = (ms) => new Promise((r) => setTimeout(r, ms))
	}: DrainOptions = {}
): Promise<DrainResult> {
	const began = clock().getTime();
	const total = none();
	for (;;) {
		const r = await drain(db, clock(), deps);
		for (const k of Object.keys(total) as (keyof DrainResult)[]) total[k] += r[k];
		// Less than one call's time left: a take now could end after the function does.
		if (budgetMs - (clock().getTime() - began) < CALL_TIMEOUT_MS) break;
		if (r.taken > 0 || r.requeued > 0) continue;
		if (r.paced === 0) break;
		await sleep(5_000);
	}
	return total;
}
