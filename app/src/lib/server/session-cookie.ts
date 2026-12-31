import type { Cookies } from '@sveltejs/kit';
import { SESSION_COOKIE, readSession, type Account } from '#lib/server/accounts/index.ts';
import type { Db } from '#lib/server/db/types.ts';

/** The cookie holds only the session's token: script cannot read it, and other sites cannot send it. */
export function setSessionCookie(cookies: Cookies, token: string, expiresAt: Date): void {
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		expires: expiresAt
	});
}

export function clearSessionCookie(cookies: Cookies): void {
	cookies.delete(SESSION_COOKIE, { path: '/' });
}

/**
 * Who the cookie belongs to, keeping the cookie in step with its session: renewed when the session
 * was (or an active person would be signed out at day 30 while the database still knows them), and
 * deleted when it matches none. No cookie, no database. A database error is thrown for the caller to
 * decide on.
 */
export async function sessionFromCookie(
	cookies: Cookies,
	now: Date,
	open: () => Promise<Db>
): Promise<Account | null> {
	const token = cookies.get(SESSION_COOKIE);
	if (!token) return null;
	const found = await readSession(await open(), token, now);
	if (!found) {
		clearSessionCookie(cookies);
		return null;
	}
	if (found.renewed) setSessionCookie(cookies, token, found.expiresAt);
	return found.account;
}
