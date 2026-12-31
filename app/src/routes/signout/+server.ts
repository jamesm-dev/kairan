import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { SESSION_COOKIE, signOut } from '#lib/server/accounts/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { loggable } from '#lib/server/errors.ts';
import { clearSessionCookie } from '#lib/server/session-cookie.ts';
import type { RequestHandler } from './$types';

/** Signing out changes state, so it is a POST only: a link or an image cannot do it. */
export const POST: RequestHandler = async ({ cookies, locals }) => {
	const token = cookies.get(SESSION_COOKIE);
	if (token) {
		try {
			await signOut(await getDb(), token);
		} catch (error) {
			// The browser still forgets its cookie, whatever the database says.
			console.error(`${locals.requestId} sign-out failed:`, loggable(error));
		}
	}
	clearSessionCookie(cookies);
	redirect(303, resolve('/'));
};

export const GET: RequestHandler = () => redirect(303, resolve('/'));
