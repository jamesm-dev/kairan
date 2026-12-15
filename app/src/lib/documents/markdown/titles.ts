import {
	MAX_NAME_BYTES,
	UNSAFE_CHARACTERS,
	hasHiddenCharacters,
	isReservedName
} from '../files/names.ts';

const UNSAFE = /[\\/:*?"<>|#^[\]]/;
const encoder = new TextEncoder();

/**
 * Checks a document title a person typed. A title is also a file name and a `[[link]]`, so it must
 * be one every operating system and Obsidian accept. Whitespace runs become one space, spaces around it are trimmed, and it is NFC-normalised; a dot at either
 * end is refused. Returns the trimmed title, or every reason in plain words.
 */
export function validateTitle(
	title: string
): { ok: true; title: string } | { ok: false; reasons: string[] } {
	const nfc = title.normalize('NFC').trim();
	const trimmed = nfc.replace(/\s+/g, ' ');
	const reasons: string[] = [];
	if (trimmed === '') reasons.push('Give the document a title.');
	if (encoder.encode(trimmed).length > MAX_NAME_BYTES) {
		reasons.push('Use a shorter title (about 60 letters at most).');
	}
	if (UNSAFE.test(trimmed)) {
		reasons.push(
			`Leave out these characters, which file names and links cannot hold: ${UNSAFE_CHARACTERS}`
		);
	}
	if (hasHiddenCharacters(nfc)) reasons.push('Leave out line breaks and other hidden characters.');
	if (/\.md$/i.test(trimmed)) {
		reasons.push('A title cannot end in ".md", which would look like a document file.');
	}
	if (/^\.|\.$/.test(trimmed)) reasons.push('A title cannot start or end with a dot.');
	if (trimmed !== '' && isReservedName(trimmed)) {
		reasons.push(
			'That title is reserved by Windows (such as CON, NUL, COM1 or LPT1). Pick another.'
		);
	}
	return reasons.length === 0 ? { ok: true, title: trimmed } : { ok: false, reasons };
}
