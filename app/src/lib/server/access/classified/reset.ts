import type { Classified } from '#lib/server/actions.fixture.ts';

/** Phase 5, S4: access reset links (ADR-0041). */
export const classified: Classified = {
	modules: { 'accounts/reset': () => import('#lib/server/accounts/reset.ts') },
	ACTIONS: [
		'accounts/reset.makeResetLink',
		'accounts/reset.makeRestoreLink',
		'accounts/reset.withdrawResetLink',
		'accounts/reset.useResetLink'
	],
	READS: [
		'accounts/reset.resetLinkFor',
		'accounts/reset.lastReset',
		'accounts/index.checkNewPassword',
		'accounts/index.newRecoveryCodes'
	],
	BOOKKEEPING: {
		'accounts/reset.previewReset':
			'counts one lookup for the client (an attempt counter) and changes nothing else, ADR-0041 and ADR-0003'
	}
};
