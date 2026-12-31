/**
 * The app's two fonts (Inter and Space Grotesk, latin subset, variable weight) as the files the
 * `@fontsource-variable` packages ship. `?inline` puts each in the server bundle as a `data:` address,
 * because the Netlify function has no `node_modules` to read from. The HTML file embeds them as they
 * are; the PDF decodes them.
 */
import interNormal from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline';
import interItalic from '@fontsource-variable/inter/files/inter-latin-wght-italic.woff2?inline';
import grotesk from '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2?inline';

export type FontFile = { family: string; weight: string; style: 'normal' | 'italic'; uri: string };

/** Names as `src/app.css` gives them, so the stylesheet's `--font-*` tokens find them. */
export const FONT_FILES: FontFile[] = [
	{ family: 'Inter Variable', weight: '100 900', style: 'normal', uri: interNormal },
	{ family: 'Inter Variable', weight: '100 900', style: 'italic', uri: interItalic },
	{ family: 'Space Grotesk Variable', weight: '300 700', style: 'normal', uri: grotesk }
];

const PREFIX = 'data:font/woff2;base64,';

/** The raw woff2 bytes behind a `data:` address from this file. */
export function fontBytes(uri: string): Uint8Array {
	if (!uri.startsWith(PREFIX)) throw new Error('The font was not inlined by the build.');
	return new Uint8Array(Buffer.from(uri.slice(PREFIX.length), 'base64'));
}

export const INTER_NORMAL = interNormal;
export const INTER_ITALIC = interItalic;
export const SPACE_GROTESK = grotesk;
