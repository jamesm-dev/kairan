import { ONE_YEAR } from '#lib/sidebar.ts';

/** Keeps a preference of how the app looks in a cookie the server reads too. Browser only. */
export function keepPreference(name: string, value: string) {
	const secure = location.protocol === 'https:' ? '; Secure' : '';
	document.cookie = `${name}=${value}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax${secure}`;
}
