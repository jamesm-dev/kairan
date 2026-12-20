import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 4's shared base (S1): what the first slice adds to the action modules. */
export const classified: Classified = {
	ACTIONS: [
		// The part of submitDraft that is the same whoever supplies the text: one record() with the change's entries and any extras.
		'editor/index.submitText'
	]
};
