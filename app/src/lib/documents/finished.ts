/**
 * When a draft "looks finished" (TSK-CF5A83): it holds a real change against the version it started
 * from, and shows no sign of being half written. Then the editor asks once whether to submit it. Pure:
 * the page and the tests use the same rule, and a tiny edit never qualifies.
 */

/**
 * A change smaller than this many words (words added plus words taken away) is a tiny edit. One word
 * swapped counts as two, so a typo fix or a renamed term never prompts; a new sentence does.
 */
export const MIN_CHANGED_WORDS = 8;

/** A list marker at the start of a line: "1.", "2)", "-", "*", "+". Renumbering must not count as a change. */
const MARKER = /^\s*(?:\d+[.)]|[-*+])(?=\s|$)/;

const lines = (text: string) => text.replace(/\r\n?/g, '\n').split('\n');

/** The words of a text, lower-cased, with list markers and spacing taken out. */
function wordsOf(text: string): string[] {
	return lines(text)
		.map((line) => line.replace(MARKER, ' '))
		.join(' ')
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word !== '');
}

/** How many words were added plus how many were taken away, ignoring order and spacing. */
export function changedWords(base: string, draft: string): number {
	const counts = new Map<string, number>();
	for (const word of wordsOf(base)) counts.set(word, (counts.get(word) ?? 0) + 1);
	let added = 0;
	for (const word of wordsOf(draft)) {
		const left = counts.get(word) ?? 0;
		if (left > 0) counts.set(word, left - 1);
		else added++;
	}
	let removed = 0;
	for (const left of counts.values()) removed += left;
	return added + removed;
}

/**
 * Signs that the writer is not done, in the lines this draft added or changed: an empty step, "TODO",
 * or a line trailing off into "…" or "...". Lines already in `base` are not the writer's doing, so a
 * document that says "File > Save As..." can still be offered.
 */
export function unfinishedSigns(base: string, draft: string): boolean {
	const had = new Map<string, number>();
	for (const line of lines(base)) had.set(line.trim(), (had.get(line.trim()) ?? 0) + 1);
	return lines(draft).some((line) => {
		const key = line.trim();
		const left = had.get(key) ?? 0;
		if (left > 0) {
			had.set(key, left - 1);
			return false;
		}
		return (
			/\btodo\b/i.test(line) ||
			/^\s*(?:\d+[.)]|[-*+])\s*$/.test(line) ||
			/(?:…|\.\.\.)\s*$/.test(line)
		);
	});
}

/** True when `draft` is a real change against `base` and looks done. */
export function looksFinished(base: string, draft: string): boolean {
	if (draft.trim() === '') return false;
	if (unfinishedSigns(base, draft)) return false;
	return changedWords(base, draft) >= MIN_CHANGED_WORDS;
}

// ---- Asking once per draft ----

/** One draft: the document and the version it started from. */
export const draftKey = (documentId: string, baseVersion: number) => `${documentId}.${baseVersion}`;

/** The cookie that remembers which drafts were asked about. No database: it is the browser's own note. */
export const OFFERED_COOKIE = 'kairan-offered';
const KEEP = 30;

export const wasOffered = (cookie: string | undefined, key: string) =>
	(cookie ?? '').split(',').includes(key);

/** What a key looks like; anything else in the cookie is dropped rather than written back. */
const KEY = /^[\w-]{1,64}\.\d{1,9}$/;

/** The cookie's new value with `key` added, keeping the newest few. */
export function withOffered(cookie: string | undefined, key: string): string {
	const keys = (cookie ?? '').split(',').filter((k) => KEY.test(k) && k !== key);
	return [...keys, key].slice(-KEEP).join(',');
}
