import {
	MAX_BLOCKS,
	MAX_DOCUMENT_BYTES,
	normalizeNewlines,
	splitBlocks
} from '#lib/documents/markdown/index.ts';
import { problem, type Problem } from '#lib/server/team/index.ts';

const TOO_BIG = `This document is too long. Keep it under ${MAX_DOCUMENT_BYTES / 1000} kilobytes.`;
const TOO_MANY = `This document has too many parts. Keep it under ${MAX_BLOCKS} blocks.`;
const encoder = new TextEncoder();

/** Text a person typed, normalised, or the words that refuse it (too big, too many blocks). */
export function checkText(raw: unknown): { text: string } | Problem {
	if (typeof raw !== 'string') return problem('There is no text to save.');
	const text = normalizeNewlines(raw);
	if (encoder.encode(text).length > MAX_DOCUMENT_BYTES) return problem(TOO_BIG);
	if (splitBlocks(text).length > MAX_BLOCKS) return problem(TOO_MANY);
	return { text };
}
