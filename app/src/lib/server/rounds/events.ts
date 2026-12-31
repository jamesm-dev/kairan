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
 * What the checker's entries hold (written by checks/write.ts, always under a checker label, never a person):
 * - change.checked: `submissionId` the change (null: a direct change); `after` 'practice' or 'claude'.
 * - clash.found: `submissionId` the change (null: a direct change), `sectionId` its step; `before` its quote,
 *   `after` the other side's quote, `reason` the checker's why.
 * - clash.asked: one per person asked. `submissionId` and `sectionId` name the asked person's own change and
 *   step (null `submissionId`: the last editor of the official line `sectionId`, or a direct change's
 *   editor). Three parts, never joined: `before` the other side's words exactly, `reason` their reason exactly
 *   (null for an official line), `after` the checker's why.
 * - suggestion.offered: `submissionId`/`sectionId` the step; `before` the words it replaces (null for a
 *   combined version), `after` the suggested words.
 *
 * The clash checker (ADR-0008): it only advises. None of these adds or moves a step, so `event.place`
 * stays empty (ADR-0028).
 */
export const CHANGE_CHECKED = 'change.checked';
export const CLASH_FOUND = 'clash.found';
export const CLASH_ASKED = 'clash.asked';
export const CLASH_NOT_A_CLASH = 'clash.not_a_clash';
/** Someone asked the checker for a combined version of a clash: quiet, like asking. */
export const CLASH_COMBINE_ASKED = 'clash.combine_asked';
export const SUGGESTION_OFFERED = 'suggestion.offered';
export const SUGGESTION_TAKEN = 'suggestion.taken';
export const SUGGESTION_IGNORED = 'suggestion.ignored';

/** The labels the record shows for the actor of these entries: the same names the pages use. */
export { CLAUDE_CHECKER_LABEL, PRACTICE_CHECKER_LABEL } from '#lib/clashes.ts';

/**
 * Owners, sign-off, reopening and freshness (ADR-0037, ADR-0038). Each names the change it is about in
 * `submissionId` where it has one. `before`/`after` are labels or words, never ids.
 * - document.owner_set: `before` the old owner's label or '', `after` the new one or ''. A person's entry.
 * - document.sign_off: `before`/`after` 'on' or 'off'.
 * - document.freshness: `before`/`after` the window in words ("90 days").
 * - change.owner_asked (quiet): Kairan's, when an agreed change begins to wait for the owner; `after` the owner's label.
 * - change.owner_approved / change.owner_rejected: the owner's answer; a rejection needs a reason and is
 *   followed by change.back with `after` 'rejected'.
 * - change.overridden: an objection made official anyway, with its required reason.
 * - line.reopened: `sectionId` the line; `after` the id of the entry it questions; `submissionId` the change, or
 *   null when it became official at once.
 * - section.freshness_asked (quiet): Kairan's; `sectionId` the section, `after` the asked person's label.
 * - section.confirmed: someone reviewed the section as it stands; the reason is an optional note.
 */
export const DOCUMENT_OWNER_SET = 'document.owner_set';
export const DOCUMENT_SIGN_OFF = 'document.sign_off';
export const DOCUMENT_FRESHNESS = 'document.freshness';
export const CHANGE_OWNER_ASKED = 'change.owner_asked';
export const CHANGE_OWNER_APPROVED = 'change.owner_approved';
export const CHANGE_OWNER_REJECTED = 'change.owner_rejected';
export const CHANGE_OVERRIDDEN = 'change.overridden';
export const LINE_REOPENED = 'line.reopened';
export const SECTION_FRESHNESS_ASKED = 'section.freshness_asked';
export const SECTION_CONFIRMED = 'section.confirmed';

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
	// Kairan's own notes of a wait: the owner is told, and History shows the answer.
	CHANGE_OWNER_ASKED,
	SECTION_FRESHNESS_ASKED,
	// What each author answered in a clash, and the version each gave up.
	'clash.kept',
	'clash.combined',
	'clash.dropped',
	// The checker's part: checked, found, asked, and what people did with its suggestions. "Not a clash"
	// is not here: like a settled clash, it is how one ended, so History shows it with its reason.
	CHANGE_CHECKED,
	CLASH_FOUND,
	CLASH_ASKED,
	CLASH_COMBINE_ASKED,
	SUGGESTION_OFFERED,
	SUGGESTION_TAKEN,
	SUGGESTION_IGNORED
];
