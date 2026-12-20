import type { Classified } from '#lib/server/actions.fixture.ts';

/**
 * Phase 5, S6: a team's own key in use (ADR-0040 rules 9 and 10). `mediator/scores` only reads the checked-in
 * scores file and decides which models are offered, so it has no entry to classify beyond its reads. `team/key-health`
 * is written by the clash worker, never called by a person, but it changes the team and writes its entries
 * (key.failed, key.working) through record(): both are actions.
 */
export const classified: Classified = {
	modules: {
		'mediator/scores': () => import('#lib/server/mediator/scores.ts'),
		'team/key-health': () => import('#lib/server/team/key-health.ts'),
		'team/key-view': () => import('#lib/server/team/key-view.ts'),
		'checks/in-use': () => import('#lib/server/checks/in-use.ts'),
		'checks/costs-page': () => import('#lib/server/checks/costs-page.ts')
	},
	READS: [
		'mediator/scores.parseEntry',
		'mediator/scores.parseScores',
		'mediator/scores.meetsOffer',
		'mediator/scores.offeredFrom',
		'mediator/scores.offeredModels',
		'mediator/scores.modelFor',
		'mediator/scores.currentPrompt',
		'team/key-view.keyView',
		'checks/in-use.checkerFor',
		'checks/costs-page.costsPage'
	],
	ACTIONS: ['team/key-health.keyFailed', 'team/key-health.keyWorked']
};
