/** The entries about a waiting change (ADR-0018), each naming it in `submissionId`. */

/** It was agreed to: the steps it changed are entries of the same moment, author and reason. */
export const CHANGE_AGREED = 'change.agreed';
/** It went back to its author; `after` says why: 'objected', 'changed' or 'long'. */
export const CHANGE_BACK = 'change.back';

/**
 * A clash over one step (ADR-0020), in the entry of the change whose version was taken: by the author of
 * another version, or by the team owner for everyone. `before`: the step as it is; `after`: that version.
 */
export const CLASH_ACCEPTED = 'clash.accepted';
export const CLASH_SETTLED = 'clash.settled';

/**
 * In the record, but neither in a document's History nor a change to the document: what waits is in
 * Pending, and the outcome says the rest.
 */
export const QUIET_EVENTS = [
	'change.submitted',
	'change.revised',
	'change.out',
	'change.answered',
	'change.silent',
	'change.left_out',
	'change.taken_back',
	'change.held',
	// What each author answered in a clash, and the version each gave up.
	'clash.kept',
	'clash.combined',
	'clash.dropped'
];
