import { error } from '@sveltejs/kit';
import { limitState, monthUsage, setCheckCap, type Month } from '#lib/server/checks/costs.ts';
import { limitsNow } from '#lib/server/limits-now.ts';
import { capReached, formatUsd, nextMonthStart } from '#lib/server/checks/prices.ts';
import { getDb } from '#lib/server/db/index.ts';
import { ownerOf } from '#lib/server/team/index.ts';
import { actorOf, answer, refused, text } from '../form.ts';
import type { Actions, PageServerLoad } from './$types';

/** Checks, tokens and the estimate for this month and last, and the team's cap (ADR-0040). Owner only. */
export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) error(404);
	const db = await getDb();
	const owner = await ownerOf(db, locals.account.id);
	if (!owner) error(404);
	const { ceilings, now } = limitsNow();
	const usage = await monthUsage(db, owner.organizationId, now);
	const state = await limitState(db, owner.organizationId, now, ceilings);
	return {
		months: [shown('This month', usage.thisMonth), shown('Last month', usage.lastMonth)],
		capCents: state.capCents,
		kairanCapCents: state.kairanCapCents,
		teamCeilingCents: ceilings.teamCents,
		// Which limit holds new checks on Kairan's key right now, if any.
		limit: state.onKairan,
		// The team's own limit is reached, or only Kairan's limit for a team: the owner can raise the first, not the second.
		ceilingHolds:
			state.onKairan === 'team' &&
			ceilings.teamCents <= state.capCents &&
			capReached(state.teamKairanUsd, ceilings.teamCents),
		resumes: nextMonthStart(now)
	};
};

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

/** Whole dollars and cents, as typed ("20", "7.5", "7.50"): a number of cents, or null. */
function centsOf(raw: string): number | null {
	const m = /^\$?(\d{1,7})(?:\.(\d{1,2}))?$/.exec(raw.trim());
	if (!m) return null;
	return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

export const actions = {
	cap: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const cents = centsOf(text(data, 'cap'));
		if (cents === null) return refused('cap', 'Give the limit in dollars, such as 20 or 7.50.');
		const { ceilings, now } = limitsNow();
		return answer('cap', await setCheckCap(await getDb(), actor, cents, now, ceilings));
	}
} satisfies Actions;
