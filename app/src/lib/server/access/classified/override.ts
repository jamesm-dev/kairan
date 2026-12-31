import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 4, S6 (overrides, and the document owner settling clashes): who may override. */
export const classified: Classified = {
	modules: {
		'rounds/override': () => import('#lib/server/rounds/override.ts')
	},
	ACTIONS: [
		// An objection made official anyway, with its reason: one record() (ADR-0037 rules 8, 9 and 13).
		'rounds/override.overrideChange'
	],
	READS: [
		// The changes the reader may override, for Pending: checks permission and fit, writes nothing.
		'rounds/override.overridableOn',
		// Groups log rows into entries: plain, nothing read or written (exported for its test).
		'documents/history.groups'
	],
	BOOKKEEPING: {}
};
