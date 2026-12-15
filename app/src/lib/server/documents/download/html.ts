import { render, type ResolvedLink } from '#lib/documents/markdown/index.ts';
import { FONT_FILES } from './fonts.ts';
import { MARKDOWN_CSS, rootTokens } from './theme.ts';

export type Look = 'kairan' | 'plain';

const ESCAPES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;'
};
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

/**
 * Nothing but the page's own style and its own fonts. No script, no image, no frame, no request out:
 * the file opens the same on a laptop with no network, and a hole in the Markdown renderer would
 * still have nothing to run.
 */
export const FILE_POLICY =
	"default-src 'none'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";

const FONT_FACES = FONT_FILES.map(
	(f) =>
		`@font-face { font-family: '${f.family}'; font-style: ${f.style}; font-weight: ${f.weight}; font-display: swap; src: url(${f.uri}) format('woff2'); }`
).join('\n');

const PAGE_CSS = `
html { background: var(--color-paper); }
body { color: var(--color-ink); font-family: var(--font-sans); margin: 0; }
main { margin: 0 auto; max-width: 46rem; padding: 2.5rem 1.25rem 4rem; }
@media print { main { max-width: none; padding: 0; } }
`;

/**
 * One self-contained HTML page: the Markdown as render() draws it (raw HTML shown as text), in the
 * stylesheet of the look the person chose, with the tokens it uses and the fonts inlined.
 */
export function buildHtml(input: {
	title: string;
	markdown: string;
	look: Look;
	origin: string;
	resolveLink: (title: string) => ResolvedLink | null;
}): string {
	const origin = input.origin.replace(/\/+$/, '');
	// Every `href="/…"` render() writes is an attribute it escaped itself, so it is a real address;
	// made absolute, the file's links still work from a laptop.
	const body = render(input.markdown, { resolveLink: input.resolveLink }).replaceAll(
		'href="/',
		`href="${escapeHtml(origin)}/`
	);
	const title = escapeHtml(input.title);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${FILE_POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<style>
${rootTokens()}
${FONT_FACES}
${PAGE_CSS}
${MARKDOWN_CSS}
</style>
</head>
<body>
<main>
<div class="md-body md-${input.look}">
<h1>${title}</h1>
${body}</div>
</main>
</body>
</html>
`;
}
