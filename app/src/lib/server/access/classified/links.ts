import type { Classified } from '#lib/server/actions.fixture.ts';

/**
 * Phase 5: public links for solo documents (ADR-0044 rule 8, TSK-692F6B). Turning a link on or off, and stopping
 * every link of a deleted account, change a document and write their entries through record(); looking at a link
 * and finding a document by its token only read.
 */
export const classified: Classified = {
	modules: {
		'links/index': () => import('#lib/server/links/index.ts')
	},
	ACTIONS: ['links/index.turnOn', 'links/index.turnOff', 'links/index.stopLinksOf'],
	READS: ['links/index.liveLinkOf', 'links/index.findByToken', 'links/index.linkClientKey'],
	BOOKKEEPING: {
		'links/index.slowLinkLook':
			'counts a client’s looks at shared links in the attempt counters, under a hash of its network: bookkeeping, ADR-0044 rule 8'
	}
};
