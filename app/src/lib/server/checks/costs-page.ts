/**
 * What the team owner's Costs page shows (ADR-0040): the months, the team's limit, and which limit holds checks now.
 * Its own function so a test can try it with a team on its own key. READ: the caller has checked the owner.
 */
import { limitState, monthUsage, ownKeys, type Ceilings, type Month } from './costs.ts';
import { capReached, formatUsd, nextMonthStart } from './prices.ts';
import type { Db } from '#lib/server/db/types.ts';

/** A month as the page shows it: the estimates already worded, so the browser loads no price list. */
const shown = (name: string, m: Month) => ({
	name,
	start: m.start,
	entries: m.entries,
	tokensIn: m.tokensIn,
	tokensOut: m.tokensOut,
	estimate: formatUsd(m.usd),
	rows: m.rows.map((r) => ({
		payer: r.payer,
		model: r.model,
		practice: r.practice,
		entries: r.entries,
		tokensIn: r.tokensIn,
		tokensOut: r.tokensOut,
		estimate: formatUsd(r.usd)
	}))
});

export async function costsPage(
	db: Db,
	organizationId: string,
	limits: { ceilings: Ceilings; now: Date; teamKeys?: boolean }
) {
	const { ceilings, now } = limits;
	const usage = await monthUsage(db, organizationId, now);
	const state = await limitState(db, organizationId, now, ceilings);
	// A team whose own key runs its checks is held only by its own cap, not by Kairan's ceilings.
	const ownKey =
		(limits.teamKeys ?? true) && (await ownKeys(db, [organizationId])).has(organizationId);
	return {
		months: [shown('This month', usage.thisMonth), shown('Last month', usage.lastMonth)],
		capCents: state.capCents,
		kairanCapCents: state.kairanCapCents,
		teamCeilingCents: ceilings.teamCents,
		/** The team's own key runs its checks: Kairan's ceilings do not apply, only the team's own limit. */
		ownKey,
		// Which limit holds new checks right now, if any: on Kairan's key, or on the team's own key when that runs them.
		limit: ownKey ? state.onTeamKey : state.onKairan,
		// The team's own limit is reached, or only Kairan's limit for a team: the owner can raise the first, not the second.
		ceilingHolds:
			!ownKey &&
			state.onKairan === 'team' &&
			ceilings.teamCents <= state.capCents &&
			capReached(state.teamKairanUsd, ceilings.teamCents),
		resumes: nextMonthStart(now)
	};
}
