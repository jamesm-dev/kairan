import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { samePath } from '#lib/server/same-path.ts';
import { ONE_YEAR, SIDEBAR_COOKIE, sidebarState } from '#lib/sidebar.ts';
import type { RequestHandler } from './$types';

/** Without script, the sidebar's toggle is this form: it flips the preference and goes back. */
export const POST: RequestHandler = async ({ request, cookies, url }) => {
	const data = await request.formData();
	const was = sidebarState(cookies.get(SIDEBAR_COOKIE));
	const asked = data.get('to');
	const now =
		asked === 'collapsed' || asked === 'expanded'
			? asked
			: was === 'collapsed'
				? 'expanded'
				: 'collapsed';
	cookies.set(SIDEBAR_COOKIE, now, {
		path: '/',
		httpOnly: false,
		sameSite: 'lax',
		maxAge: ONE_YEAR
	});
	redirect(303, samePath(data.get('back'), url.origin) ?? resolve('/(app)/dashboard'));
};
