import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 5, S3: requests for access and site admins (ADR-0044). A request belongs to no team until its link starts one, so only `useLink` writes an entry (the team's start, through createTeam). */
export const classified: Classified = {
	modules: {
		'access-requests/index': () => import('#lib/server/access-requests/index.ts'),
		'access-requests/admin': () => import('#lib/server/access-requests/admin.ts'),
		'access-requests/retention': () => import('#lib/server/access-requests/retention.ts')
	},
	ACTIONS: ['access-requests/index.useLink'],
	READS: [
		'access-requests/index.listRequests',
		'access-requests/index.approvalMail',
		'access-requests/admin.isSiteAdmin'
	],
	BOOKKEEPING: {
		'access-requests/index.askForAccess':
			'a request belongs to no team and has no entry in the record; it is counted per client, ADR-0044 rule 2',
		'access-requests/index.approveRequest':
			'changes a request, which belongs to no team until its link is used: who and when stay on the request, ADR-0044 rule 4',
		'access-requests/index.makeNewLink':
			'replaces an approved request’s link hash; the request belongs to no team yet, ADR-0044 rule 4',
		'access-requests/index.declineRequest':
			'changes a request, which belongs to no team: who and when stay on the request, ADR-0044 rule 2',
		'access-requests/index.previewLink':
			'counts one lookup for the client (an attempt counter) and changes nothing else, ADR-0044 and ADR-0041',
		'access-requests/admin.setSiteAdmin':
			'marks an account, which belongs to no team; only the command calls it, ADR-0044 rule 3',
		'access-requests/admin.siteAdminCommand':
			'the command’s words around setSiteAdmin; no page calls it, ADR-0044 rule 3',
		'access-requests/retention.removeOldRequests':
			'removes requests 180 days after they ended, from the scheduled run, ADR-0044 rule 2'
	}
};
