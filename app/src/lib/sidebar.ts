/** The sidebar's width is a preference, kept in a cookie the server also reads: no flash at first paint. */
export const SIDEBAR_COOKIE = 'kairan_sidebar';
export type SidebarState = 'collapsed' | 'expanded';
export const ONE_YEAR = 60 * 60 * 24 * 365;

export const sidebarState = (value: string | undefined | null): SidebarState =>
	value === 'collapsed' ? 'collapsed' : 'expanded';
