import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 4, S8 (assistant tools): what waits for a person as the owner, for get_pending and the evidence check. */
export const classified: Classified = {
	modules: { 'rounds/owner-decisions': () => import('#lib/server/rounds/owner-decisions.ts') },
	READS: ['rounds/owner-decisions.ownerDecisions']
};
