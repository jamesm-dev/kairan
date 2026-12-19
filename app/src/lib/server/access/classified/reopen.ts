import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 4, S5: reopening a line. */
export const classified: Classified = {
	modules: { 'rounds/reopen': () => import('#lib/server/rounds/reopen.ts') },
	ACTIONS: ['rounds/reopen.requestReopen'],
	READS: ['rounds/reopen.reopenView']
};
