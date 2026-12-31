import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 4, S7: drafts that know the ground moved. */
export const classified: Classified = {
	modules: { 'editor/since': () => import('#lib/server/editor/since.ts') },
	READS: [
		// Asked by the draft's own author: what became official since their draft started, and what needs a choice.
		'editor/index.draftSince',
		// What the page of a draft reads: pure helpers, and one read of the entries about named steps.
		'editor/since.baseSteps',
		'editor/since.touchedSteps',
		'editor/since.changedSteps',
		'editor/since.lastOfficial',
		'editor/since.removalsOf',
		'editor/since.removedSectionsOf',
		'editor/since.changedSince',
		'editor/since.together'
	],
	BOOKKEEPING: {
		'rounds/owner.officialEdit':
			'works out what a change makes of the text now and the write for it, and writes nothing itself: makeOfficial and the override run it inside their record(), ADR-0018 and ADR-0037',
		'editor/index.rebaseDraft':
			'a draft is its author’s own workspace: what is typed is kept and the draft is put on the newer text in one step, no entry is written, ADR-0038 rule 13',
		'editor/index.useDraftOnNew':
			'a draft is its author’s own workspace: the draft is made again on the newer text and no entry is written, ADR-0038 rule 13'
	}
};
