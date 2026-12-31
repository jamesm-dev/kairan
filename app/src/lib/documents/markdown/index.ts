export { splitBlocks, normalizeNewlines } from './blocks.ts';
export type { Block, BlockKind } from './blocks.ts';
export {
	diffBlocks,
	applyChanges,
	closestEach,
	similarity,
	stripMarkers,
	SIMILARITY_THRESHOLD
} from './diff.ts';
export type { Change } from './diff.ts';
export { render, parseMarkdown, isSafeUrl, CALLOUT_TYPES } from './render.ts';
export type { RenderOptions, ResolvedLink, SafeHtml, SelectableLines } from './render.ts';
export { extractLinks, linkFinder, rewriteLinks } from './links.ts';
export type { LinkTarget, WikiLink } from './links.ts';
export { validateTitle } from './titles.ts';
export { fromSections } from './convert.ts';

/** Largest document the server accepts, in UTF-8 bytes. The server enforces it; diffBlocks does not. */
export const MAX_DOCUMENT_BYTES = 200_000;

/** Most blocks a document may have. The server enforces it; diffBlocks does not. */
export const MAX_BLOCKS = 2_000;
