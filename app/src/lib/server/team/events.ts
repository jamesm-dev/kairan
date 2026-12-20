/**
 * The entry types of Phase 5 that are about a whole team, never a document: each is written with
 * `organizationId` set and `documentId` null, so no notice is made for it and no document's History shows it
 * (ADR-0039 rule 6, ADR-0040 rules 4 and 9, ADR-0041 rule 4).
 */
/** The owner downloaded a full copy of the team. */
export const TEAM_BACKUP_MADE = 'team.backup_made';
/** The owner set the most the team's checks may cost in a month. */
export const TEAM_CAP_SET = 'team.cap_set';
/** A reset link was made for a member (by the owner, or by a restore). */
export const ACCESS_RESET_MADE = 'access.reset_made';
/** Someone used a reset link to get back into their account. */
export const ACCESS_RESET_USED = 'access.reset_used';
/** A reset link was withdrawn, or ended with the membership. */
export const ACCESS_RESET_WITHDRAWN = 'access.reset_withdrawn';
/** The team's own key failed: the company refused it, or the credit ran out. */
export const KEY_FAILED = 'key.failed';
/** The team's own key worked again after a failure. */
export const KEY_WORKING = 'key.working';
