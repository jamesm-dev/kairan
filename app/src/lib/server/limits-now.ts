import { CHECKS_SITE_CEILING, CHECKS_TEAM_CEILING, MEDIATOR } from '$app/env/private';
import type { Limits } from './checks/costs.ts';
import { ceilingsOf, settingOf } from './checks/settings.ts';
import { usesTeamKey } from './mediator/choose.ts';

/**
 * Kairan's ceilings from the site's settings, and now: what a page needs to say that a monthly limit holds a
 * check, or to show the Costs page (ADR-0040). Unset means the default, never no limit.
 */
export const limitsNow = (): Limits => ({
	ceilings: ceilingsOf({
		CHECKS_TEAM_CEILING: CHECKS_TEAM_CEILING?.toString(),
		CHECKS_SITE_CEILING: CHECKS_SITE_CEILING?.toString()
	}),
	now: new Date(),
	// Whether a team's own key can run its checks here: the same settings the worker reads.
	teamKeys: usesTeamKey(settingOf(MEDIATOR), __KAIRAN_HOSTED__),
	// One answer per team for this load, however many places word a waiting change.
	memo: new Map()
});
