/**
 * What an import tells the person about what it left out, by code. The browser sends codes, never
 * sentences: the server turns each known code into its sentence and ignores anything else.
 */
export const IMPORT_NOTES = {
	pictures: 'Pictures were left out: Kairan documents hold text.',
	links: 'Some links were kept as plain words because they were not web or email addresses.',
	pdf: 'PDFs keep their words but not always their layout: check headings and lists.'
} as const;

export type ImportNote = keyof typeof IMPORT_NOTES;

/** The kinds of file the browser reads into Markdown before sending (ADR-0017). */
export const READ_IN_BROWSER = ['docx', 'html', 'pdf'] as const;
export type ReadInBrowser = (typeof READ_IN_BROWSER)[number];

/** A file's extension, lower case, without the dot: '' when it has none. */
export function extensionOf(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? '';
	const dot = base.lastIndexOf('.');
	return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** A file's name without its folder or extension. */
export function stemOf(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? '';
	const dot = base.lastIndexOf('.');
	return dot > 0 ? base.slice(0, dot) : base;
}

/** Which reader a file needs in the browser, by its extension: null for text sent as it is. */
export function browserReader(name: string): ReadInBrowser | null {
	switch (extensionOf(name)) {
		case 'docx':
			return 'docx';
		case 'html':
		case 'htm':
			return 'html';
		case 'pdf':
			return 'pdf';
		default:
			return null;
	}
}
