import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 5: Google and GitHub sign-in (ADR-0045). A provider link belongs to an account, not to a team, so none of it writes an entry: it is bookkeeping like a session or a recovery code. */
export const classified: Classified = {
	modules: { 'sign-in/links': () => import('#lib/server/sign-in/links.ts') },
	READS: ['sign-in/links.methodsOf'],
	NOT_ACTION_MODULES: {
		'sign-in/routes':
			'leaves for and comes back from a provider: a cookie is set or deleted, and the changes are links.ts’s, ADR-0045',
		'sign-in/state': 'seals and opens the flow’s cookie; writes nothing, ADR-0045 rule 1',
		'sign-in/stand-in':
			'the local stand-in’s codes and answers, never in the published build; writes nothing, ADR-0045 rule 8'
	},
	BOOKKEEPING: {
		'sign-in/links.signInThroughLink':
			'starts a session for the account a provider account is linked to, if it is not deleted, ADR-0045 rule 10',
		'sign-in/links.createThroughProvider':
			'an account in no team has no record to write in; its recovery codes, link and session are bookkeeping like a sign-up, ADR-0045 rule 4 and ADR-0003',
		'sign-in/links.connectProvider':
			'links a provider account to the signed-in person’s own account, which belongs to no team, ADR-0045 rule 6',
		'sign-in/links.disconnectProvider':
			'takes a provider off the person’s own account unless it leaves no way in, ADR-0045 rule 6',
		'sign-in/links.setFirstPassword':
			'a password for an account that has none, hashed as at sign-up; an account has no record of its own, ADR-0045 rule 6 and ADR-0003',
		'sign-in/links.removeProviderLinks':
			'removes an account’s provider links inside its deletion, which is recorded, ADR-0045 rule 10 and ADR-0021',
		'accounts/index.startSession':
			'a session starts for a sign-in that is not by password, as signIn starts one, ADR-0045 and ADR-0003'
	}
};
