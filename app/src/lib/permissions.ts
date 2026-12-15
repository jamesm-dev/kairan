/**
 * The fixed list of permissions, also in the `permission` table. Only a migration adds one
 * (ADR-0013 rule 1). Outside `server/` because the roles editor in the browser shows them too.
 */
export const PERMISSIONS = ['doc:read', 'doc:edit', 'doc:approve', 'doc:delete'] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Plain words for each permission, for the roles editor. */
export const PERMISSION_LABELS: Record<Permission, string> = {
	'doc:read': 'Read documents',
	'doc:edit': 'Edit documents',
	'doc:approve': 'Approve changes',
	'doc:delete': 'Archive documents'
};
