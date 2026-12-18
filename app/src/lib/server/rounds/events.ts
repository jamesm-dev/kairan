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
 * The clash checker (ADR-0008): it only advises. None of these adds or moves a step, so `event.place`
 * stays empty (ADR-0028).
 */
export const CHANGE_CHECKED = 'change.checked';
export const CLASH_FOUND = 'clash.found';
export const CLASH_ASKED = 'clash.asked';
export const CLASH_NOT_A_CLASH = 'clash.not_a_clash';
export const SUGGESTION_OFFERED = 'suggestion.offered';
export const SUGGESTION_TAKEN = 'suggestion.taken';
export const SUGGESTION_IGNORED = 'suggestion.ignored';

/** The labels the record shows for the actor of these entries: the same names the pages use. */
export { CLAUDE_CHECKER_LABEL, PRACTICE_CHECKER_LABEL } from '#lib/clashes.ts';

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
	'clash.dropped',
	// The checker's part: checked, found, asked, and what people did with its suggestions. "Not a clash"
	// is not here: like a settled clash, it is how one ended, so History shows it with its reason.
	CHANGE_CHECKED,
	CLASH_FOUND,
	CLASH_ASKED,
	SUGGESTION_OFFERED,
	SUGGESTION_TAKEN,
	SUGGESTION_IGNORED
];
