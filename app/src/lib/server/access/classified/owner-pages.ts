import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 4, S9 (the owner's page on the web): what the page shows, for the reader asking. */
export const classified: Classified = {
	READS: [
		// Who owns a document, whether sign-off is on, and who may change it, with a bounded list of members.
		'documents/owner.ownerSettings'
	]
};
