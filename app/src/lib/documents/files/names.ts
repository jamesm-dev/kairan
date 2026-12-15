/**
 * Safe names for files and folders, and the download header that carries them. Pure functions: the
 * same input always gives the same output, and nothing here reads the clock or a database.
 *
 * A name is safe when Windows, macOS, Linux and Obsidian all accept it as one path part.
 */

/** Longest a file or folder name may be, in UTF-8 bytes (leaves room for a suffix and `.md`). */
export const MAX_NAME_BYTES = 100;

/** The extension every document file has. */
export const FILE_EXTENSION = '.md';

/** Characters no name may hold: separators, Windows-forbidden ones and the ones Obsidian refuses. */
export const UNSAFE_CHARACTERS = '\\ / : * ? " < > | # ^ [ ]';

const UNSAFE = /[\\/:*?"<>|#^[\]]/g;
// Control, zero-width and other format characters (including bidirectional overrides), and line separators.
const INVISIBLE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const HIDDEN = /^[\p{Cc}\p{Cf}\u2028\u2029]$/u;
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;
const EMOJI_PART = /^[\p{Emoji_Modifier}\ufe0f]$/u;
const TAG = /^[\u{e0020}-\u{e007f}]$/u;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|(com|lpt)[0-9\u00b9\u00b2\u00b3])$/i;

const encoder = new TextEncoder();

/** An emoji just before position i, looking past skin tones, variation selectors and (if asked) tags. */
function pictographBefore(chars: string[], i: number, throughTags: boolean): boolean {
	let j = i - 1;
	while (j >= 0 && (EMOJI_PART.test(chars[j]!) || (throughTags && TAG.test(chars[j]!)))) j--;
	return j >= 0 && PICTOGRAPH.test(chars[j]!);
}

/**
 * Hidden characters replaced, except those that are part of what a person sees: the non-joiner that
 * Persian, Hindi and other scripts spell with, a joiner between two emoji (🧑‍🍳), and the tags that
 * spell a flag.
 */
function replaceHidden(text: string, by: string): string {
	const chars = Array.from(text);
	return chars
		.map((c, i) => {
			if (!HIDDEN.test(c) || c === '\u200c') return c;
			if (c === '\u200d') {
				const joins = pictographBefore(chars, i, false) && PICTOGRAPH.test(chars[i + 1] ?? '');
				return joins ? c : by;
			}
			if (TAG.test(c)) return pictographBefore(chars, i, true) ? c : by;
			return by;
		})
		.join('');
}

/** True when the text holds a hidden character that is not part of what a person sees (see replaceHidden). */
export function hasHiddenCharacters(text: string): boolean {
	return replaceHidden(text, '') !== text;
}

/** True when Windows would treat this name (ignoring any extension) as a device. */
export function isReservedName(name: string): boolean {
	const firstPart = name.split('.')[0] ?? '';
	return WINDOWS_RESERVED.test(firstPart.trimEnd());
}

function capBytes(text: string, max: number): string {
	let out = '';
	let bytes = 0;
	for (const char of text) {
		bytes += encoder.encode(char).length;
		if (bytes > max) break;
		out += char;
	}
	return out;
}

function clean(raw: string, fallback: string): string {
	let name = replaceHidden(raw.replace(LONE_SURROGATE, '\ufffd').normalize('NFC'), ' ')
		.replace(UNSAFE, ' ')
		.replace(/\s+/g, ' ');
	// No leading or trailing dots or spaces: ".." and hidden files are gone, and Windows drops a
	// trailing dot or space silently.
	name = name.replace(/^[. ]+|[. ]+$/g, '');
	name = capBytes(name, MAX_NAME_BYTES).replace(/^[. ]+|[. ]+$/g, '');
	if (name === '') return fallback;
	if (isReservedName(name)) {
		const dot = name.indexOf('.');
		name = dot === -1 ? `${name}_` : `${name.slice(0, dot).trimEnd()}_${name.slice(dot)}`;
	}
	return name;
}

/** A document title as a file name without its extension. Obsidian links to documents by this. */
export function fileStem(title: string): string {
	return clean(title, 'Untitled');
}

/** A document title as a file name, such as `Opening the shop.md`. */
export function fileName(title: string): string {
	return fileStem(title) + FILE_EXTENSION;
}

/** A department (or other) name as a folder name. */
export function folderName(name: string): string {
	return clean(name, 'Untitled folder');
}

/**
 * Checks a department name a person typed. Returns the trimmed name, or every reason in plain words.
 * "Shared" is reserved because the downloads use that folder for documents in several departments,
 * and for documents someone reaches only because they were shared with them directly.
 */
export function validateDepartmentName(
	name: string
): { ok: true; name: string } | { ok: false; reasons: string[] } {
	const trimmed = name.trim();
	const reasons: string[] = [];
	if (trimmed === '') reasons.push('Give the department a name.');
	if (encoder.encode(trimmed).length > MAX_NAME_BYTES) {
		reasons.push('Use a shorter name (about 60 letters at most).');
	}
	if (trimmed.replace(INVISIBLE, '').toLowerCase() === 'shared') {
		reasons.push(
			'"Shared" is kept for documents in several departments, or shared with someone directly. Pick another name.'
		);
	}
	if (/[\\/:*?"<>|#^[\]]/.test(trimmed)) {
		reasons.push(`Leave out these characters, which files cannot hold: ${UNSAFE_CHARACTERS}`);
	}
	if (replaceHidden(trimmed, '') !== trimmed) {
		reasons.push('Leave out line breaks and other hidden characters.');
	}
	if (/\.md$/i.test(trimmed)) {
		reasons.push('A name cannot end in ".md", which would look like a document file.');
	}
	if (/^\.|\.$/.test(trimmed)) {
		reasons.push('A name cannot start or end with a dot.');
	}
	if (trimmed !== '' && isReservedName(trimmed)) {
		reasons.push(
			'That name is reserved by Windows (such as CON, NUL, COM1 or LPT1). Pick another.'
		);
	}
	return reasons.length === 0 ? { ok: true, name: trimmed } : { ok: false, reasons };
}

/**
 * A `Content-Disposition: attachment` value: an ASCII `filename="…"` for old clients and the exact
 * UTF-8 name in `filename*` (RFC 5987/6266). Quotes, backslashes, CR and LF never get through.
 */
export function contentDisposition(name: string): string {
	const safe = replaceHidden(name.replace(LONE_SURROGATE, '\ufffd'), ' ').trim() || 'download';
	const ascii = safe.replace(/[^\x20-\x7e]|["\\%;]/g, '_');
	const encoded = encodeURIComponent(safe).replace(
		/['()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
