import { CHECKS_SITE_CEILING, CHECKS_TEAM_CEILING } from '$app/env/private';
import type { Limits } from './checks/costs.ts';
import { ceilingsOf } from './checks/settings.ts';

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
	// One answer per team for this load, however many places word a waiting change.
	memo: new Map()
});
