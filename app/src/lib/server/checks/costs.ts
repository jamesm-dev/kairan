/**
 * What checks cost and the monthly limits (ADR-0040): the month's usage added up from the waiting line's own
 * entries, where a limit has been reached, and the team owner's cap. An estimate from tokens, never the AI
 * company's bill. Every sum here is a finite number: a limit cannot be passed by a sum that is not one.
 */
import { and, eq, gte, isNull, lt, or, sql, type AnyColumn } from 'drizzle-orm';
import { record } from '#lib/server/db/record.ts';
import { checkEntry, organization, teamKey } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { modelFor, offeredModels, type ScoredModel } from '#lib/server/mediator/scores.ts';
import { PRACTICE_MODEL } from '#lib/server/mediator/practice.ts';
import { NOT_OWNER, ownerOf, type Done } from '#lib/server/team/index.ts';
import { TEAM_CAP_SET } from '#lib/server/team/events.ts';
import { capReached, estimateUsd, formatUsd, monthStart, nextMonthStart } from './prices.ts';
import { DEFAULT_SITE_CEILING, DEFAULT_TEAM_CEILING } from './settings.ts';
import { isDue } from './line.ts';

/** Kairan's own ceilings in cents (`ceilingsOf` in settings.ts): only whoever runs Kairan sets them. */
export type Ceilings = { teamCents: number; siteCents: number };

/** The most a team's cap may be: the database's own rule (0 to 10,000,000 cents). */
export const MOST_CAP_CENTS = 10_000_000;

/** Kairan's ceilings when none are given: never no limit (ADR-0040 rule 6). */
export const DEFAULT_CEILINGS: Ceilings = {
	teamCents: DEFAULT_TEAM_CEILING * 100,
	siteCents: DEFAULT_SITE_CEILING * 100
};

export type UsageRow = {
	/** Whose key paid: Kairan's (the practice checker's included) or the team's own. */
	payer: 'kairan' | 'team';
	/** The model the entries reported; the practice checker is marked and costs no money. */
	model: string;
	practice: boolean;
	entries: number;
	tokensIn: number;
	tokensOut: number;
	/** What the tokens would cost at the price list: for the practice checker, what Claude would have cost. */
	usd: number;
};

export type Month = {
	/** The first moment of the month, UTC. */
	start: Date;
	rows: UsageRow[];
	entries: number;
	tokensIn: number;
	tokensOut: number;
	/** Everything the team's entries add up to, whoever paid: what the team's cap counts. */
	usd: number;
	/** Only what Kairan's key paid (the practice checker included): what the ceilings count. */
	kairanUsd: number;
};

/** A sum that is not a number stays one that is not (NaN): it must count as the limit reached, never as nothing spent. */
export const finite = (n: unknown): number => {
	const v = Number(n);
	return Number.isFinite(v) ? Math.max(v, 0) : Number.NaN;
};

/**
 * Whether an entry's spending counts in the month: it finished in it, or it has not finished (a try failed) and
 * its last try began in it. Written as two ranges so `finished_at`'s index serves the first.
 */
const inMonth = (start: Date) =>
	or(
		and(gte(checkEntry.finishedAt, start), lt(checkEntry.finishedAt, nextMonthStart(start))),
		and(
			isNull(checkEntry.finishedAt),
			sql`(${checkEntry.tokensIn} > 0 or ${checkEntry.tokensOut} > 0)`,
			gte(checkEntry.takenUntil, start),
			lt(checkEntry.takenUntil, nextMonthStart(start))
		)
	);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `column` is one of these ids, sent as ONE array parameter, so a long list never reaches the driver's limit of
 * parameters in a query. The ids come from the database and are checked to be uuids all the same.
 */
export const anyOf = (column: AnyColumn, ids: string[]) => {
	if (!ids.every((id) => UUID.test(id))) throw new Error('A team id was not an id.');
	return sql`${column} = any(${`{${ids.join(',')}}`}::uuid[])`;
};

/** How many teams one look at the waiting line weighs at a time (a take, the schedule's question). */
export const TEAM_PAGE = 500;

/**
 * What the entries spent in the month (UTC), by who paid and the model: those that finished in it, and those still
 * waiting that already made a call which failed (counted when their last try began, so a check that fails again and
 * again still reaches the limit). An entry that was only finished without a call (superseded, gone) adds no tokens
 * and is not counted as a check run. int8 sums are cast.
 */
async function rowsFor(
	db: Db,
	start: Date,
	organizationId: string | null,
	kairanOnly: boolean
): Promise<UsageRow[]> {
	const found = await db
		.select({
			paidBy: checkEntry.paidBy,
			model: checkEntry.model,
			checker: checkEntry.checker,
			entries: sql<number>`count(*) filter (where ${checkEntry.checker} is not null)`.mapWith(
				Number
			),
			tokensIn: sql<number>`coalesce(sum(${checkEntry.tokensIn}), 0)::bigint`.mapWith(Number),
			tokensOut: sql<number>`coalesce(sum(${checkEntry.tokensOut}), 0)::bigint`.mapWith(Number)
		})
		.from(checkEntry)
		.where(
			and(
				organizationId === null ? undefined : eq(checkEntry.organizationId, organizationId),
				kairanOnly ? sql`${checkEntry.paidBy} is null` : undefined,
				inMonth(start)
			)
		)
		.groupBy(checkEntry.paidBy, checkEntry.model, checkEntry.checker);
	return merge(found);
}

type Found = {
	paidBy: string | null;
	model: string | null;
	checker: string | null;
	entries: unknown;
	tokensIn: unknown;
	tokensOut: unknown;
};

/** Pure: the sums by payer and model. A sum that is not a number makes the row's amount NaN, which reaches any cap. */
export function merge(found: Found[]): UsageRow[] {
	// Rows are merged by payer and model: the same model on the practice and the Claude checker cannot meet,
	// as the practice checker reports its own model name.
	const merged = new Map<string, UsageRow>();
	for (const r of found) {
		const model = r.model ?? (r.checker === 'practice' ? PRACTICE_MODEL : 'unknown');
		const payer = r.paidBy === null ? 'kairan' : 'team';
		const key = `${payer}\n${model}`;
		const tokensIn = finite(r.tokensIn);
		const tokensOut = finite(r.tokensOut);
		const row = merged.get(key) ?? {
			payer,
			model,
			practice: model === PRACTICE_MODEL,
			entries: 0,
			tokensIn: 0,
			tokensOut: 0,
			usd: 0
		};
		row.entries += finite(r.entries);
		row.tokensIn += tokensIn;
		row.tokensOut += tokensOut;
		row.usd +=
			Number.isFinite(tokensIn) && Number.isFinite(tokensOut)
				? estimateUsd({ model: r.model ?? model, tokensIn, tokensOut })
				: Number.NaN;
		merged.set(key, row);
	}
	return [...merged.values()].sort(
		(a, b) =>
			(a.payer === b.payer ? 0 : a.payer === 'kairan' ? -1 : 1) || a.model.localeCompare(b.model)
	);
}

function monthOf(rows: UsageRow[], start: Date): Month {
	const sum = (pick: (r: UsageRow) => number, only?: (r: UsageRow) => boolean) =>
		rows.filter(only ?? (() => true)).reduce((a, r) => a + pick(r), 0);
	return {
		start,
		rows,
		entries: sum((r) => r.entries),
		tokensIn: sum((r) => r.tokensIn),
		tokensOut: sum((r) => r.tokensOut),
		usd: sum((r) => r.usd),
		kairanUsd: sum(
			(r) => r.usd,
			(r) => r.payer === 'kairan'
		)
	};
}

/** The team's this month and last month, split by payer and model. READ: the caller has checked who asks. */
export async function monthUsage(
	db: Db,
	organizationId: string,
	now: Date
): Promise<{ thisMonth: Month; lastMonth: Month }> {
	const start = monthStart(now);
	const before = monthStart(new Date(start.getTime() - 1));
	return {
		thisMonth: monthOf(await rowsFor(db, start, organizationId, false), start),
		lastMonth: monthOf(await rowsFor(db, before, organizationId, false), before)
	};
}

/** What Kairan's key paid this month across every team (the site ceiling's count), in dollars. */
export async function siteUsage(db: Db, now: Date): Promise<number> {
	return monthOf(await rowsFor(db, monthStart(now), null, true), monthStart(now)).kairanUsd;
}

export type Limit = 'team' | 'site';

/** Where a team stands against its limits this month. */
export type LimitState = {
	/** The team's own cap, in cents. */
	capCents: number;
	/** The team's cap on Kairan's key: the lower of the cap and the team ceiling, in cents. */
	kairanCapCents: number;
	teamUsd: number;
	teamKairanUsd: number;
	siteUsd: number;
	/** What stops an entry Kairan's key would pay: the team's cap or ceiling ("team"), then the site's. */
	onKairan: Limit | null;
	/** What stops an entry the team's own key would pay: only the team's cap. */
	onTeamKey: Limit | null;
};

/** Pure: the limits that apply to one payer, from the numbers. A number that is not finite counts as reached. */
export function stoppedBy(
	a: {
		capCents: number;
		teamUsd: number;
		teamKairanUsd: number;
		siteUsd: number;
	},
	ceilings: Ceilings,
	payer: 'kairan' | 'team'
): Limit | null {
	if (capReached(a.teamUsd, a.capCents)) return 'team';
	if (payer === 'team') return null;
	if (capReached(a.teamKairanUsd, ceilings.teamCents)) return 'team';
	if (capReached(a.siteUsd, ceilings.siteCents)) return 'site';
	return null;
}

export async function capOf(db: Db, organizationId: string): Promise<number> {
	const [row] = await db
		.select({ cap: organization.checkCapCents })
		.from(organization)
		.where(eq(organization.id, organizationId));
	// A team that cannot be read has no room to spend.
	return row ? row.cap : 0;
}

/** What a team has spent this month and its cap: the numbers `stoppedBy` needs, apart from the site's. */
export async function teamSpend(
	db: Db,
	organizationId: string,
	now: Date
): Promise<{ capCents: number; teamUsd: number; teamKairanUsd: number }> {
	const start = monthStart(now);
	const [cap, team] = await Promise.all([
		capOf(db, organizationId),
		rowsFor(db, start, organizationId, false).then((r) => monthOf(r, start))
	]);
	return { capCents: cap, teamUsd: team.usd, teamKairanUsd: team.kairanUsd };
}

/**
 * What many teams have spent this month and their caps, in two queries however many teams there are: the
 * numbers `stoppedBy` needs, apart from the site's. A team whose cap cannot be read has none to spend.
 */
export async function teamSpends(
	db: Db,
	organizationIds: string[],
	now: Date
): Promise<Map<string, { capCents: number; teamUsd: number; teamKairanUsd: number }>> {
	const out = new Map<string, { capCents: number; teamUsd: number; teamKairanUsd: number }>();
	if (organizationIds.length === 0) return out;
	const start = monthStart(now);
	const [caps, found] = await Promise.all([
		db
			.select({ id: organization.id, cap: organization.checkCapCents })
			.from(organization)
			.where(anyOf(organization.id, organizationIds)),
		db
			.select({
				organizationId: checkEntry.organizationId,
				paidBy: checkEntry.paidBy,
				model: checkEntry.model,
				checker: checkEntry.checker,
				entries: sql<number>`count(*) filter (where ${checkEntry.checker} is not null)`.mapWith(
					Number
				),
				tokensIn: sql<number>`coalesce(sum(${checkEntry.tokensIn}), 0)::bigint`.mapWith(Number),
				tokensOut: sql<number>`coalesce(sum(${checkEntry.tokensOut}), 0)::bigint`.mapWith(Number)
			})
			.from(checkEntry)
			.where(and(anyOf(checkEntry.organizationId, organizationIds), inMonth(start)))
			.groupBy(checkEntry.organizationId, checkEntry.paidBy, checkEntry.model, checkEntry.checker)
	]);
	const capOfTeam = new Map(caps.map((c) => [c.id, c.cap]));
	const byTeam = new Map<string, Found[]>();
	for (const r of found) byTeam.set(r.organizationId, [...(byTeam.get(r.organizationId) ?? []), r]);
	for (const id of organizationIds) {
		const month = monthOf(merge(byTeam.get(id) ?? []), start);
		out.set(id, {
			capCents: capOfTeam.get(id) ?? 0,
			teamUsd: month.usd,
			teamKairanUsd: month.kairanUsd
		});
	}
	return out;
}

/**
 * Which of these teams a limit holds, for entries paid as `payerOf` says: one grouped read of the teams' months,
 * and the site's month once, and only if some team's own numbers have not decided. A take and the schedule both
 * ask this, so a crowd of held teams costs the same few queries as one.
 */
export async function heldTeams(
	db: Db,
	organizationIds: string[],
	now: Date,
	ceilings: Ceilings,
	payerOf: (organizationId: string) => 'kairan' | 'team'
): Promise<Map<string, Limit | null>> {
	const spends = await teamSpends(db, organizationIds, now);
	let site: Promise<number> | undefined;
	const out = new Map<string, Limit | null>();
	for (const id of organizationIds) {
		const mine = spends.get(id) ?? { capCents: 0, teamUsd: 0, teamKairanUsd: 0 };
		out.set(id, await stopFor(mine, ceilings, payerOf(id), () => (site ??= siteUsage(db, now))));
	}
	return out;
}

/**
 * The limit that stops an entry, reading the site's spending only when the team's own numbers have not decided
 * already: the site read scans every team's month, so a load or a take that is held by the team's limit skips it.
 */
export async function stopFor(
	mine: { capCents: number; teamUsd: number; teamKairanUsd: number },
	ceilings: Ceilings,
	payer: 'kairan' | 'team',
	readSite: () => Promise<number>
): Promise<Limit | null> {
	// The site's amount is left out (0) first: the team's own cap and ceiling come before the site's in `stoppedBy`.
	const own = stoppedBy({ ...mine, siteUsd: 0 }, ceilings, payer);
	if (own === 'team' || payer === 'team') return own;
	return stoppedBy({ ...mine, siteUsd: await readSite() }, ceilings, payer);
}

/** Where the team stands this month. The numbers are read in the transaction the caller is in, if any. */
export async function limitState(
	db: Db,
	organizationId: string,
	now: Date,
	ceilings: Ceilings
): Promise<LimitState> {
	const [mine, siteUsd] = await Promise.all([
		teamSpend(db, organizationId, now),
		siteUsage(db, now)
	]);
	const n = { ...mine, siteUsd };
	return {
		...n,
		kairanCapCents: Math.min(mine.capCents, ceilings.teamCents),
		onKairan: stoppedBy(n, ceilings, 'kairan'),
		onTeamKey: stoppedBy(n, ceilings, 'team')
	};
}

/**
 * What a document's changes wait on, for the words on its pages: the limit that holds the team's entries, as
 * they would be paid for (by the team's own key when a model is offered for it, ADR-0040 rule 9, else Kairan's).
 * Null when nothing holds them.
 */
export async function limitOn(
	db: Db,
	organizationId: string,
	now: Date,
	ceilings: Ceilings,
	/** Whether the settings let a team's own key run (`usesTeamKey`): false, and no key is looked for. */
	teamKeys = true
): Promise<Limit | null> {
	const own = teamKeys ? await ownKeys(db, [organizationId]) : new Map();
	const payer = own.has(organizationId) ? 'team' : 'kairan';
	return stopFor(await teamSpend(db, organizationId, now), ceilings, payer, () =>
		siteUsage(db, now)
	);
}

/**
 * The limits for one page load: Kairan's ceilings, the time, and the answer for each team worked out once, so a
 * page that words a waiting change in two places asks the database once. Without `memo` nothing is kept.
 */
export type Limits = {
	ceilings: Ceilings;
	now: Date;
	/** Whether the site's settings let a team's own key run its checks (`usesTeamKey`). */
	teamKeys?: boolean;
	memo?: Map<string, Promise<Limit | null>>;
};

/** `limitOn`, once per team for these limits. */
export function heldFor(db: Db, organizationId: string, limits: Limits): Promise<Limit | null> {
	const kept = limits.memo?.get(organizationId);
	if (kept) return kept;
	const asked = limitOn(db, organizationId, limits.now, limits.ceilings, limits.teamKeys ?? true);
	limits.memo?.set(organizationId, asked);
	return asked;
}

/**
 * Whether the schedule should start the worker: something is due that no limit holds. Entries a limit holds
 * stay due until the month turns, and asking for them every minute would start the worker every minute.
 */
export async function hasDueNotHeld(
	db: Db,
	now: Date,
	ceilings: Ceilings,
	pageSize = TEAM_PAGE,
	/** Whether the settings let a team's own key run (`usesTeamKey`): false, and no key is looked for. */
	teamKeys = true
): Promise<boolean> {
	// A page of teams at a time, the ones waiting longest first; the first page with a free team answers.
	for (let page = 0; ; page++) {
		const teams = await dueTeams(db, now, page, pageSize);
		// A team whose key is used (a model is offered for its company) pays for its own entries, which only the
		// team's own cap stops; a keyless team is held by Kairan's ceilings, and must not wake the worker.
		const own = teamKeys ? await ownKeys(db, teams) : new Map();
		const held = await heldTeams(db, teams, now, ceilings, (id) =>
			own.has(id) ? 'team' : 'kairan'
		);
		if ([...held.values()].some((limit) => limit === null)) return true;
		if (teams.length < pageSize) return false;
	}
}

/**
 * The teams among these whose own key would be used (ADR-0040 rule 9): a saved key from a company with an offered
 * model, in ONE grouped read, and the model it runs. A key that is failing is still here: its checks wait for it
 * and never fall to Kairan's key. Keys are not opened here.
 */
export async function ownKeys(
	db: Db,
	organizationIds: string[],
	offered: ScoredModel[] = offeredModels()
): Promise<Map<string, { provider: string; model: string; failing: boolean }>> {
	const out = new Map<string, { provider: string; model: string; failing: boolean }>();
	if (organizationIds.length === 0 || offered.length === 0) return out;
	const rows = await db
		.select({
			organizationId: teamKey.organizationId,
			provider: teamKey.provider,
			failing: sql<boolean>`${teamKey.failedAt} is not null`
		})
		.from(teamKey)
		.where(anyOf(teamKey.organizationId, organizationIds));
	for (const r of rows) {
		const model = modelFor(r.provider, offered);
		if (model)
			out.set(r.organizationId, { provider: r.provider, model, failing: r.failing === true });
	}
	return out;
}

/** One page of the teams that have something due, the ones whose oldest due entry is oldest first. */
export async function dueTeams(
	db: Db,
	now: Date,
	page: number,
	pageSize: number
): Promise<string[]> {
	const found = await db
		.select({ organizationId: checkEntry.organizationId })
		.from(checkEntry)
		.where(isDue(now))
		.groupBy(checkEntry.organizationId)
		.orderBy(sql`min(${checkEntry.enqueuedAt})`, checkEntry.organizationId)
		.limit(pageSize)
		.offset(page * pageSize);
	return found.map((t) => t.organizationId);
}

const MONEY = (cents: number) => formatUsd(cents / 100);

/** Sets the team's cap, in whole cents. Team owner only; never past Kairan's ceiling while Kairan's key pays. */
export async function setCheckCap(
	db: Db,
	actorId: string,
	cents: number,
	now: Date,
	ceilings: Ceilings,
	/** Whether the settings let a team's own key run its checks (`usesTeamKey`). */
	teamKeys = true
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return { ok: false, problem: NOT_OWNER };
	if (!Number.isSafeInteger(cents) || cents < 0 || cents > MOST_CAP_CENTS)
		return {
			ok: false,
			problem: `Give a limit from $0 to ${formatUsd(MOST_CAP_CENTS / 100)} a month, such as 20 or 7.50.`
		};
	// A team's own key is the team's money whenever it is the one that runs (a model is offered for its company):
	// a failing key too, as its checks wait for it and never move to Kairan's key. Otherwise Kairan's key pays and
	// its ceiling holds (rule 9). Kairan's ceilings count only what Kairan's key paid, so this opens no door.
	const own = teamKeys
		? (await ownKeys(db, [owner.organizationId])).get(owner.organizationId)
		: undefined;
	const onOwnKey = own !== undefined;
	if (!onOwnKey && cents > ceilings.teamCents)
		return {
			ok: false,
			problem: `Kairan's key pays for this team's checks until your team's own key runs them, so the limit cannot go past ${MONEY(ceilings.teamCents)} a month. That ceiling is set by whoever runs Kairan.`
		};
	let was = 0;
	await record(
		db,
		() => [
			{
				type: TEAM_CAP_SET,
				actorLabel: owner.label,
				viaAgent: false,
				at: now,
				before: String(was),
				after: String(cents),
				reason: null,
				organizationId: owner.organizationId
			}
		],
		async (tx) => {
			const [row] = await tx
				.select({ cap: organization.checkCapCents })
				.from(organization)
				.where(eq(organization.id, owner.organizationId))
				.for('update');
			was = row?.cap ?? 0;
			await tx
				.update(organization)
				.set({ checkCapCents: cents })
				.where(eq(organization.id, owner.organizationId));
		}
	);
	return { ok: true };
}
