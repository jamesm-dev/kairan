/** A file Kairan will not import, with the reason in plain words for the person who chose it. */
export class ReadProblem extends Error {}

export const refuse = (problem: string): never => {
	throw new ReadProblem(problem);
};

export const UNSUPPORTED =
	'Kairan can import Word (.docx), PDF, Markdown, text and web pages (.html). Save it as one of those and try again.';
export const BROKEN =
	'Kairan could not read this file. It may be damaged. Open it, save it again (or save it as another type) and try again.';
export const TOO_LONG =
	'This file is too long for one document. Split it into smaller parts, save each, and import them one at a time.';
export const TOO_COMPLEX =
	'This file is built in too many layers for Kairan to read. Save a simpler copy (or save it as another type) and try again.';
export const NO_TEXT = 'This file has no text to import.';
export const SAYS_DIFFERENT =
	'This file is not what its name says it is. Open it, save it again as the right type, and try again.';
export const OLD_WORD =
	'Old Word files (.doc) cannot be read. Save it as .docx in Word first, then try again.';
export const LOCKED_WORD =
	'This Word file is password-protected, or an old format Kairan cannot read. Remove the password (or save it as .docx in Word) and try again.';
export const NOT_WORD =
	'This does not look like a Word document. Open it, save it as .docx and try again.';
export const LOCKED_PDF = 'This PDF is password-protected. Remove the password and try again.';
export const SCANNED_PDF = 'This PDF has no text Kairan can read: it may be a scan.';
/** Word, PDF and web pages are read in the person's browser (ADR-0017): without script they cannot be. */
export const NEEDS_SCRIPT =
	'Kairan reads Word files, PDFs and web pages in your browser, and JavaScript is off. Turn it on and try again, or import Markdown or text.';
