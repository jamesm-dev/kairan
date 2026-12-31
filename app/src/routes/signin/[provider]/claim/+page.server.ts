import { error } from '@sveltejs/kit';
import { isProvider } from '#lib/sign-in.ts';
import { finishClaim, showClaim } from '#lib/server/sign-in/routes.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * Where a sign-in through Google or GitHub lands when its email is held by an account nobody ever showed to own it
 * (ADR-0049 rule 4): the page says what claiming that account would do, and its one form claims it.
 */
export const load: PageServerLoad = (event) => {
	if (!isProvider(event.params.provider)) error(404, 'Not found');
	return showClaim(event, event.params.provider);
};

export const actions: Actions = {
	default: (event) => {
		if (!isProvider(event.params.provider)) error(404, 'Not found');
		return finishClaim(event, event.params.provider);
	}
} satisfies Actions;
