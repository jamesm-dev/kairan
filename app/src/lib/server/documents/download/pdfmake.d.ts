// pdfmake 0.3 ships no types, and the app needs a small part of it.
declare module 'pdfmake' {
	type Content = unknown;
	export type PdfDocument = {
		getBuffer(): Promise<Uint8Array>;
	};
	const pdfmake: {
		addFonts(fonts: Record<string, Record<string, unknown>>): void;
		setUrlAccessPolicy(callback: (url: string) => boolean): void;
		setLocalAccessPolicy(callback: (path: string) => boolean): void;
		createPdf(definition: Record<string, Content>): PdfDocument;
	};
	export default pdfmake;
}

declare module 'pdfmake/js/PDFDocument' {
	/** The document pdfmake draws on; only what the app reads from it. */
	export default class PDFDocument {
		constructor(fonts: Record<string, Record<string, unknown>>);
		/** The embedded font: `.font` is the font file as fontkit read it. */
		provideFont(
			family: string,
			bold: boolean,
			italics: boolean
		): {
			font: { getVariation(axes: Record<string, number>): unknown };
		};
	}
}
