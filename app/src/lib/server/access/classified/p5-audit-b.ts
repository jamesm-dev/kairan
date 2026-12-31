import type { Classified } from '#lib/server/actions.fixture.ts';

/**
 * Phase 5, the audit's area B (TSK-78C2C6): the count of heavy downloads. It writes only the attempt counters, as a
 * key's requests are counted; the answer and the module's reads change nothing in the record.
 */
export const classified: Classified = {
	modules: { 'documents/download/limit': () => import('#lib/server/documents/download/limit.ts') },
	READS: ['documents/download/limit.isHeavyFormat', 'documents/download/limit.tooManyDownloads'],
	BOOKKEEPING: {
		'documents/download/limit.claimDownload':
			'counts a person’s heavy downloads in the attempt counters, like a key’s requests (ADR-0034); attempt counters are bookkeeping, ADR-0003 and ADR-0021 rule 1'
	}
};
