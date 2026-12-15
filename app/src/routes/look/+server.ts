import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { samePath } from '#lib/server/same-path.ts';
import { LOOK_COOKIE, lookOf } from '#lib/look.ts';
import { ONE_YEAR } from '#lib/sidebar.ts';
import type { RequestHandler } from './$types';

/** Without script, the "Kairan style" switch is this form: it keeps the chosen look and goes back. */
export const POST: RequestHandler = async ({ request, cookies, url }) => {
	const data = await request.formData();
	cookies.set(LOOK_COOKIE, lookOf(data.get('look')), {
		path: '/',
		httpOnly: false,
		sameSite: 'lax',
		maxAge: ONE_YEAR
	});
	redirect(303, samePath(data.get('back'), url.origin) ?? resolve('/(app)/documents'));
};
