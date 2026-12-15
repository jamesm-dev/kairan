/**
 * A path on this site, or null: never another address, and nothing a browser could read as one.
 * For anything that sends a person back to where they came from (the sidebar's toggle, sign-in's
 * return path), since a redirect to a value from the request is an open redirect otherwise.
 */
export function samePath(back: unknown, origin: string): string | null {
	if (typeof back !== 'string' || !back.startsWith('/')) return null;
	if (back.startsWith('//') || back.startsWith('/\\')) return null;
	// Tabs, line breaks and backslashes are ignored or rewritten by URL parsers.
	if ([...back].some((c) => c.charCodeAt(0) < 0x20 || c === '\\')) return null;
	const url = new URL(back, origin);
	if (url.origin !== origin) return null;
	// The parsed form, percent-encoded: a Location header takes ASCII only, and a raw "中" would end in
	// an error page after signing in, with the person signed in behind it.
	const path = url.pathname + url.search + url.hash;
	// Parsing removes dot segments, so "/.//evil.example" becomes "//evil.example", which a browser reads
	// as another site. What is returned is checked again, not only what came in.
	if (path.startsWith('//') || path.startsWith('/\\')) return null;
	if (new URL(path, origin).origin !== origin) return null;
	return path;
}
