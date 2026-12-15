/**
 * The design tokens of `src/app.css` with their light-theme values, for files that leave the app: a
 * downloaded page, PDF or Word file has no stylesheet to ask and no dark mode. Read from app.css
 * itself, so a changed colour there changes every download.
 */
import appCss from '../../../../app.css?raw';
import markdownCss from '#lib/ui/markdown.css?raw';

const theme = /@theme\s*\{([\s\S]*?)\n\}/.exec(appCss)?.[1] ?? '';

/** `{ 'color-mint': '#b8f5d0', 'font-sans': "'Inter Variable', system-ui, sans-serif", ... }` */
export const TOKENS: Record<string, string> = {};
for (const m of theme.matchAll(/--((?:color|font)-[a-z0-9-]+):\s*([^;]+);/g)) {
	const value = m[2]!.trim();
	const light = /^light-dark\(\s*([^,]+?)\s*,/.exec(value);
	TOKENS[m[1]!] = light ? light[1]! : value;
}

/** A colour token as `#rrggbb`. */
export function colour(name: string): string {
	const value = TOKENS[`color-${name}`];
	if (!value) throw new Error(`app.css has no colour "${name}".`);
	// #555 is #555555: the libraries want all six digits.
	const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
	return short ? `#${short[1]!.repeat(2)}${short[2]!.repeat(2)}${short[3]!.repeat(2)}` : value;
}

/** `colour` mixed toward white: what `color-mix(in oklab, X n%, paper)` gives, near enough for a tint. */
export function tint(hex: string, share: number): string {
	const n = (i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
	const mix = (c: number) =>
		Math.round(c * share + 255 * (1 - share))
			.toString(16)
			.padStart(2, '0');
	return `#${mix(n(0))}${mix(n(1))}${mix(n(2))}`;
}

/** The stylesheet of the page's two looks, as one file. */
export const MARKDOWN_CSS = markdownCss;

/** `:root { --color-paper: …; }` with a concrete value for every token `markdown.css` names. */
export function rootTokens(): string {
	const wanted = new Set([...MARKDOWN_CSS.matchAll(/var\(--([a-z0-9-]+)\)/g)].map((m) => m[1]!));
	const lines = [...wanted].flatMap((name) => {
		const value = TOKENS[name];
		return value ? [`--${name}: ${value};`] : [];
	});
	return `:root { ${lines.join(' ')} }`;
}
