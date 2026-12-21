import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** Assistant keys are for team members (ADR-0044 rule 5): an account in no team has nothing to learn here. */
export const load: PageServerLoad = ({ locals }) => {
	if (!locals.member) error(404);
};
