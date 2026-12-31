import type { Classified } from '#lib/server/actions.fixture.ts';

/**
 * Phase 5, S1: the price rules. Pure functions, no database. `checks/settings` (ceilingsOf, dollarsOf) is left
 * out like the module it grew from, which also has a function that posts. `team/events` exports only constants
 * and writes nothing, so it needs no entry. The reset links withdrawn in `team/index.endMembership` and deleted
 * in `accounts/delete.deleteAccount` change what those two already classify.
 */
export const classified: Classified = {
	modules: {
		'checks/prices': () => import('#lib/server/checks/prices.ts')
	},
	READS: [
		'checks/prices.priceOf',
		'checks/prices.estimateUsd',
		'checks/prices.practiceTokens',
		'checks/prices.monthStart',
		'checks/prices.nextMonthStart',
		'checks/prices.capReached',
		'checks/prices.formatUsd'
	]
};
