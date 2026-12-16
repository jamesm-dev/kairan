import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { ACTIVITY_COOKIE, activityState } from '#lib/activity.ts';
import { samePath } from '#lib/server/same-path.ts';
import { ONE_YEAR } from '#lib/sidebar.ts';
import type { RequestHandler } from './$types';

/** Without script, the activity panel's fold button is this form: it flips the preference and goes back. */
export const POST: RequestHandler = async ({ request, cookies, url }) => {
	const data = await request.formData();
	const was = activityState(cookies.get(ACTIVITY_COOKIE));
	const asked = data.get('to');
	const now = asked === 'open' || asked === 'folded' ? asked : was === 'open' ? 'folded' : 'open';
	cookies.set(ACTIVITY_COOKIE, now, {
		path: '/',
		httpOnly: false,
		sameSite: 'lax',
		maxAge: ONE_YEAR
	});
	redirect(303, samePath(data.get('back'), url.origin) ?? resolve('/(app)/documents'));
};
