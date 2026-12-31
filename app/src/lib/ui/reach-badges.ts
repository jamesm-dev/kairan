/** The badges a document's bar shows: ReachBadges.svelte draws them. */
import type { ReachPerson } from '#lib/access/reach.ts';

export type Badge = {
	key: string;
	name: string;
	kind: 'person' | 'department' | 'team';
	lines: string[];
};

/**
 * What a document's bar shows, in order: the whole team, or each of its departments, then each
 * person who can see it, then any `extra` (people invited to it, before it exists).
 */
export function reachBadges(
	departments: 'team' | { id: string; name: string; roleName: string }[],
	people: ReachPerson[],
	extra: Badge[] = []
): Badge[] {
	const groups: Badge[] =
		departments === 'team'
			? [
					{
						key: 'team',
						name: 'Whole team',
						kind: 'team',
						lines: ['Each person by their team role']
					}
				]
			: departments.map((d) => ({
					key: d.id,
					name: d.name,
					kind: 'department',
					lines: [`Department · ${d.roleName}`]
				}));
	return [
		...groups,
		...people.map((p): Badge => ({
			key: p.accountId,
			name: p.you ? `${p.name} (you)` : p.name,
			kind: 'person',
			lines: [p.via.join(', ')]
		})),
		...extra
	];
}
