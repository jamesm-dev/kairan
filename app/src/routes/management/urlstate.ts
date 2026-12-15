import { goto } from '$app/navigation';
import { page } from '$app/state';

/**
 * The URL the person is looking at. A shallow navigation (the open task, a filter) leaves
 * `page.url` alone and records its target in `page.shallow`, so read this, never `page.url`.
 */
export const here = () => new URL((page.shallow?.url ?? page.url).href);

/**
 * A shallow navigation: the URL and `page.state` change, no `load` runs, and nothing leaves the page.
 * The address is always this same route with a query or fragment, so there is nothing to resolve.
 */
export function shallow(url: URL, options: { replace?: boolean; state?: App.PageState }) {
	// eslint-disable-next-line svelte/no-navigation-without-resolve
	void goto(url.pathname + url.search + url.hash, { shallow: true, ...options });
}

/** Filters and searches live in the query string. A filter is not a navigation: replace, never push. */
export function setParams(updates: Record<string, string>) {
	const url = here();
	for (const [key, value] of Object.entries(updates)) {
		if (value) url.searchParams.set(key, value);
		else url.searchParams.delete(key);
	}
	shallow(url, { replace: true, state: page.state });
}
