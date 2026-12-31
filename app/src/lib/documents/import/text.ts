import { refuse, SAYS_DIFFERENT } from './problems.ts';

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0];
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d];

export function startsWith(bytes: Uint8Array, signature: number[]): boolean {
	return signature.every((b, i) => bytes[i] === b);
}
export const isZip = (bytes: Uint8Array) => startsWith(bytes, ZIP_SIGNATURE);
export const isOle = (bytes: Uint8Array) => startsWith(bytes, OLE_SIGNATURE);

/**
 * Text must be words: refuses another kind of file and bytes that are not UTF-8. `lenient` reads
 * bytes that are not UTF-8 as Windows-1252, as old web pages are; Markdown and text never are.
 */
export function decodeText(bytes: Uint8Array, lenient: boolean): string {
	if (isZip(bytes) || isOle(bytes) || startsWith(bytes, PDF_SIGNATURE)) refuse(SAYS_DIFFERENT);
	const head = bytes.subarray(0, 8192);
	if (head.includes(0))
		refuse('This file is not text. Save it as plain text (UTF-8) and try again.');
	try {
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })
			.decode(bytes)
			.replace(/^\ufeff/, '');
	} catch {
		if (lenient) return new TextDecoder('windows-1252').decode(bytes);
		return refuse(
			'This file is not saved as UTF-8 text, so some letters would come out wrong. Save it again as "UTF-8" text and try again.'
		);
	}
}
