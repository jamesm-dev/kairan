import { SIDEBAR_COOKIE, sidebarState } from '#lib/sidebar.ts';
import type { LayoutServerLoad } from './$types';

/** The saved width goes out with the page, so its first paint is already the right one. */
export const load: LayoutServerLoad = ({ cookies }) => ({
	sidebar: sidebarState(cookies.get(SIDEBAR_COOKIE))
});
