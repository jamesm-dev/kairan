import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 4's freshness (S3): the scheduled asks, confirming a section and setting the window. */
export const classified: Classified = {
	modules: { 'freshness/index': () => import('#lib/server/freshness/index.ts') },
	ACTIONS: [
		// Kairan's own: asks one person per lapsed section, one record() per document (ADR-0038 rule 7).
		'freshness/index.askDue',
		'freshness/index.confirmSections',
		'freshness/index.setFreshness'
	],
	READS: ['freshness/index.asksFor']
};
