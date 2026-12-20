import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 4, S2 (owner sign-off): who the document's owner is, what waits for them, and their answer. */
export const classified: Classified = {
	modules: {
		'documents/owner': () => import('#lib/server/documents/owner.ts'),
		'rounds/owner': () => import('#lib/server/rounds/owner.ts')
	},
	ACTIONS: [
		// Name the owner or switch sign-off, each one record() with its entry (ADR-0037 rule 13).
		'documents/owner.setOwner',
		'documents/owner.setSignOff',
		// The owner's yes or no to a change that waits for them.
		'rounds/owner.ownerApprove',
		'rounds/owner.ownerReject'
	],
	READS: [
		'documents/owner.ownerStanding',
		'documents/owner.ownerWait',
		'rounds/index.changeOn',
		'rounds/index.orNull'
	],
	BOOKKEEPING: {
		'rounds/owner.sendBack':
			'sends a change back inside the record() of the round closing or of the owner’s answer, whose entry it adds, ADR-0018 and ADR-0037',
		'rounds/owner.makeOfficial':
			'writes an agreed change to the sections inside the record() of the round closing or of the owner’s yes, whose entries it adds, ADR-0018 and ADR-0037',
		'rounds/owner.holdForOwner':
			'marks an agreed change as waiting for the owner inside the record() that settles it, whose quiet entry it adds, ADR-0037',
		'rounds/index.nameAddedSteps':
			'points the checker’s findings at the real ids of steps a change added, inside the record() that made it official, ADR-0020 and ADR-0032'
	}
};
