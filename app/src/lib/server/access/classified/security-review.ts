import type { Classified } from '#lib/server/actions.fixture.ts';

/** The pre-release security review (ADR-0049): a way into an account is added only by its person, and taken back whole. */
export const classified: Classified = {
	ACTIONS: [
		// Withdraws the account's open access reset links through record(), with an access.reset_withdrawn entry
		// that says why, as recoverWithCode does (ADR-0041 rule 2, ADR-0005).
		'accounts/index.takeOverUnverified',
		// The takeover above, then the account's public links stopped, one document.link_off entry each.
		'sign-in/links.claimUnverified'
	],
	READS: ['accounts/index.signedInRecently'],
	BOOKKEEPING: {
		'accounts/index.confirmItIsYou':
			'checks the person’s password before a way in is added, counted in the attempt counters as a sign-in is, ADR-0049 rule 1 and ADR-0021'
	}
};
