import { error } from '@sveltejs/kit';
import { isProvider } from '#lib/sign-in.ts';
import { finishCallback } from '#lib/server/sign-in/routes.ts';
import type { PageServerLoad } from './$types';

/**
 * Where Google or GitHub sends the person back, at /signin/google/callback or /signin/github/callback (ADR-0045,
 * TSK-35B451): finishing the flow is this load. Any other name is a page that does not exist. One page for both
 * keeps the list of pages every visitor's browser is sent one entry shorter.
 */
export const load: PageServerLoad = (event) => {
	if (!isProvider(event.params.provider)) error(404, 'Not found');
	return finishCallback(event, event.params.provider);
};
