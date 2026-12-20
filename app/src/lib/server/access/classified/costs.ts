import type { Classified } from '#lib/server/actions.fixture.ts';

/**
 * Phase 5, S3: what checks cost and the monthly limits (ADR-0040). Setting the cap is the team owner's action,
 * one record() of `team.cap_set`. Everything else adds up entries or says which limit holds; the pages ask
 * only for the team owner (Costs, Dashboard) or for a reader of the document (the words on a change).
 * `limits-now` only reads the site's settings and the clock.
 */
export const classified: Classified = {
	modules: { 'checks/costs': () => import('#lib/server/checks/costs.ts') },
	ACTIONS: ['checks/costs.setCheckCap'],
	READS: [
		'checks/costs.monthUsage',
		'checks/costs.siteUsage',
		'checks/costs.stoppedBy',
		'checks/costs.capOf',
		'checks/costs.teamSpend',
		'checks/costs.limitState',
		'checks/costs.limitOn',
		'checks/costs.stopFor',
		'checks/costs.teamSpends',
		'checks/costs.heldTeams',
		'checks/costs.ownKeys',
		'checks/costs.dueTeams',
		'checks/costs.anyOf',
		'checks/costs.heldFor',
		'checks/costs.hasDueNotHeld',
		'checks/costs.merge',
		'checks/costs.finite'
	]
};
