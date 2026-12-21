/**
 * How a person's grants on a document add up, and the words saying where each comes from (ADR-0013
 * rule 8). Outside `server/` because the new-document page shows who will see a document before it
 * exists, in the same list the document's own page shows: the server's access check and that preview
 * add grants up here, in ONE place. Deciding who holds which grant stays in `server/access`, the only
 * place that decides access; `previewReach` only foretells what it will decide.
 */
import { PERMISSIONS, type Permission } from '#lib/permissions.ts';

/** 'solo': the owner of a document of no team (ADR-0044 rule 6), who holds every permission on it. */
export type Source = 'team' | 'department' | 'share' | 'owner' | 'solo';

export type Grant = {
	documentId: string;
	accountId: string;
	createdAt: Date;
	source: Source;
	/** The department's name for a department grant. */
	via: string | null;
	roleName: string | null;
	permission: string;
};

export type Combined = {
	documentId: string;
	accountId: string;
	createdAt: Date;
	permissions: Set<Permission>;
	via: string[];
};

/** The ONE place the grants add up (rule 8). Keys are `documentId|accountId`. */
export function combine(rows: Grant[]): Map<string, Combined> {
	const order: Record<Source, number> = { team: 0, department: 1, share: 2, owner: 3, solo: 4 };
	const found = new Map<string, Combined>();
	const wording = new Map<string, { rank: number; text: string }[]>();
	for (const row of rows) {
		const key = `${row.documentId}|${row.accountId}`;
		let one = found.get(key);
		if (!one) {
			one = {
				documentId: row.documentId,
				accountId: row.accountId,
				createdAt: row.createdAt,
				permissions: new Set(),
				via: []
			};
			found.set(key, one);
			wording.set(key, []);
		}
		if ((PERMISSIONS as readonly string[]).includes(row.permission))
			one.permissions.add(row.permission as Permission);
		const text =
			row.source === 'team'
				? `Team role: ${row.roleName}`
				: row.source === 'department'
					? `${row.via}: ${row.roleName}`
					: row.source === 'share'
						? `Shared: ${row.roleName}`
						: row.source === 'solo'
							? 'Your own document'
							: 'Team owner';
		const list = wording.get(key)!;
		if (!list.some((w) => w.text === text)) list.push({ rank: order[row.source], text });
	}
	for (const [key, one] of found)
		one.via = wording
			.get(key)!
			.sort((a, b) => a.rank - b.rank || a.text.localeCompare(b.text))
			.map((w) => w.text);
	return found;
}

export const inOrder = (permissions: Set<Permission>) =>
	PERMISSIONS.filter((p) => permissions.has(p));
export const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

export type ReachPerson = {
	accountId: string;
	/** The member's email when the viewer is the team owner; their label ("Member 3") for everyone else. */
	name: string;
	you: boolean;
	isOwner: boolean;
	/** What they can do here, in PERMISSIONS order. Never empty: only people who can read are listed. */
	permissions: Permission[];
	/** Each source in words: 'Team role: Viewer' | 'HR: Editor' | 'Shared: Viewer' | 'Team owner'. */
	via: string[];
};

/** A role as the preview needs it: its name, and what it allows. */
export type RoleGrant = { name: string; permissions: Permission[] };

export type PreviewInput = {
	/** The departments it will be in; none = open to the whole team. */
	departments: { id: string; name: string; role: RoleGrant }[];
	/** The team's active members, the viewer too, already in the order to list them (by label). */
	members: {
		accountId: string;
		name: string;
		you: boolean;
		isOwner: boolean;
		/** Their team role; null when it is not known, which lists them only through other grants. */
		teamRole: RoleGrant | null;
		/** The departments above they are in (others may be left out). */
		departmentIds: string[];
	}[];
	/** Direct shares, each with the role it gives. */
	shares: { accountId: string; role: RoleGrant }[];
};

/**
 * Who will reach a document placed and shared like this, in the order and words its page's "Who can
 * see this" list will use: the grants server/access gives (team role only when in no department, each
 * department's role to its members, each share's role, read for the team owner), added up by combine().
 * server/editor/create.test.ts holds it to the list the server makes once the document exists.
 */
export function previewReach(input: PreviewInput): ReachPerson[] {
	const rows: Grant[] = [];
	const at = new Date(0);
	const grant = (accountId: string, source: Source, role: RoleGrant | null, via: string | null) => {
		const permissions: string[] = role ? role.permissions : ['doc:read'];
		for (const permission of permissions)
			rows.push({
				documentId: '',
				accountId,
				createdAt: at,
				source,
				via,
				roleName: role?.name ?? null,
				permission
			});
	};
	for (const member of input.members) {
		if (input.departments.length === 0) {
			if (member.teamRole) grant(member.accountId, 'team', member.teamRole, null);
		} else {
			for (const department of input.departments)
				if (member.departmentIds.includes(department.id))
					grant(member.accountId, 'department', department.role, department.name);
		}
		const share = input.shares.find((s) => s.accountId === member.accountId);
		if (share) grant(member.accountId, 'share', share.role, null);
		if (member.isOwner) grant(member.accountId, 'owner', null, null);
	}
	const combined = combine(rows);
	return input.members
		.flatMap((member): ReachPerson[] => {
			const one = combined.get(`|${member.accountId}`);
			if (!one?.permissions.has('doc:read')) return [];
			return [
				{
					accountId: member.accountId,
					name: member.name,
					you: member.you,
					isOwner: member.isOwner,
					permissions: inOrder(one.permissions),
					via: one.via
				}
			];
		})
		.sort((a, b) => Number(b.isOwner) - Number(a.isOwner));
}
