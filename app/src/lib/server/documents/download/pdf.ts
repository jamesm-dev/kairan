import pdfmake from 'pdfmake';
import * as pdfDocumentModule from 'pdfmake/js/PDFDocument';
import {
	clean,
	toOutline,
	type Cell,
	type ListItem,
	type Node,
	type Run
} from '#lib/documents/markdown/outline.ts';
import type { ResolvedLink } from '#lib/documents/markdown/index.ts';
import { fontBytes, INTER_ITALIC, INTER_NORMAL, SPACE_GROTESK } from './fonts.ts';
import type { Look } from './html.ts';
import { colour, tint } from './theme.ts';

/*
 * The PDF is drawn by pdfmake (pdfkit underneath) in the server function: no browser, no files read.
 * Inter and Space Grotesk are the app's own variable woff2 files; the weights come from fontkit's
 * variation of the same file. Code is Courier, a PDF standard font, which needs no file. Text outside
 * the latin alphabets has no glyph in these fonts and draws as an empty box: a known limit.
 */

type Spec = Record<string, unknown>;
type Fonts = Record<string, Record<string, unknown>>;

const MONO = ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'];

type FontFile = { getVariation(axes: Record<string, number>): object };
type Probe = {
	provideFont(family: string, bold: boolean, italics: boolean): { font: FontFile };
};

/** The class, whether the bundler gave the module or its `default` (a CommonJS file with a default). */
function probeClass(): new (fonts: Fonts) => Probe {
	const ns = pdfDocumentModule as unknown as { default: unknown };
	const inner = (ns.default as { default?: unknown } | undefined)?.default;
	return (inner ?? ns.default) as new (fonts: Fonts) => Probe;
}

let ready = false;
function setUp(): void {
	if (ready) return;
	const Probe = probeClass();
	const probe = new Probe({
		inter: { normal: fontBytes(INTER_NORMAL) },
		italic: { normal: fontBytes(INTER_ITALIC) },
		display: { normal: fontBytes(SPACE_GROTESK) }
	});
	const file = (name: string) => probe.provideFont(name, false, false).font;
	const [inter, italic, display] = [file('inter'), file('italic'), file('display')];
	// Each weight gets a name of its own. pdfkit treats two fonts with the same name and tables as one,
	// and every weight of a variable font shares both: the first weight used then drew all the others,
	// so bold words came out regular, or every word bold.
	const at = (font: FontFile, wght: number, name: string) =>
		Object.defineProperty(font.getVariation({ wght }), 'postscriptName', { value: name });
	pdfmake.addFonts({
		// Every style is a variation, even the regular one: pdfkit cannot cut a woff2 file's own glyphs
		// into a subset (it fails on most text), and can cut a variation's.
		Inter: {
			normal: at(inter, 400, 'Inter-Regular'),
			bold: at(inter, 650, 'Inter-SemiBold'),
			italics: at(italic, 400, 'Inter-Italic'),
			bolditalics: at(italic, 650, 'Inter-SemiBoldItalic')
		},
		Display: {
			normal: at(display, 500, 'SpaceGrotesk-Medium'),
			bold: at(display, 700, 'SpaceGrotesk-Bold'),
			italics: at(display, 500, 'SpaceGrotesk-Medium'),
			bolditalics: at(display, 700, 'SpaceGrotesk-Bold')
		},
		Mono: { normal: MONO[0], bold: MONO[1], italics: MONO[2], bolditalics: MONO[3] }
	});
	// Nothing in a document may make the server read a file or fetch an address.
	pdfmake.setLocalAccessPolicy((path) => MONO.includes(path));
	pdfmake.setUrlAccessPolicy(() => false);
	ready = true;
}

const PAGE_WIDTH = 595.28;
const MARGIN_X = 56;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN_X;
const BODY = 10.5;
const CODE = 9;
const STEP_INDENT = 32;
const LIST_INDENT = 16;

type Ctx = {
	look: Look;
	/** How many numbered lists enclose this one. */
	olDepth: number;
	/** Directly in the document, not in a list, quote or callout: where numbered steps are drawn. */
	top: boolean;
	width: number;
};

const FILL = { warning: 'warn', caution: 'warn', attention: 'warn' } as const;
const DANGER = new Set(['danger', 'error', 'failure', 'fail', 'bug']);
const GOOD = new Set(['success', 'check', 'done', 'tip', 'hint']);

function calloutLook(kind: string, look: Look): { fill: string; title: string; bar: string } {
	if (look === 'plain') {
		return { fill: colour('soft'), title: colour('ink'), bar: colour('edge') };
	}
	if (kind in FILL) {
		return { fill: tint(colour('warn'), 0.12), title: colour('warn'), bar: colour('warn') };
	}
	if (DANGER.has(kind)) {
		return { fill: tint(colour('red'), 0.1), title: colour('red'), bar: colour('red') };
	}
	if (GOOD.has(kind)) {
		return { fill: colour('hi'), title: colour('ink'), bar: colour('green') };
	}
	return { fill: colour('soft'), title: colour('ink'), bar: colour('blue') };
}

const hairline = (width: number, color: string, margin: number[] = [0, 0, 0, 0]): Spec => ({
	canvas: [{ type: 'line', x1: 0, y1: 0, x2: width, y2: 0, lineWidth: 0.6, lineColor: color }],
	margin
});

function inlines(runs: Run[], look: Look, base: Spec = {}): Spec[] {
	if (runs.length === 0) return [{ text: ' ', ...base }];
	return runs.map((r) => {
		const spec: Spec = { text: r.text, ...base };
		if (r.bold) spec.bold = true;
		if (r.italic) spec.italics = true;
		const decoration = [r.href ? 'underline' : '', r.strike ? 'lineThrough' : ''].filter(Boolean);
		if (decoration.length > 0) spec.decoration = decoration;
		if (r.code)
			Object.assign(spec, { font: 'Mono', fontSize: CODE + 0.5, background: colour('soft') });
		if (r.href) {
			spec.link = r.href;
			if (look === 'kairan') spec.color = colour('blue');
		}
		return spec;
	});
}

const HEADING_SIZE = [0, 17, 14.5, 12.5, 11.5, 10.5, 10.5];

function heading(level: number, runs: Run[], ctx: Ctx): Spec {
	const size = HEADING_SIZE[level] ?? BODY;
	const kairan = ctx.look === 'kairan';
	const text: Spec = {
		text: inlines(runs, ctx.look, {
			bold: true,
			fontSize: size,
			...(kairan ? { font: 'Display' } : {})
		}),
		margin: [0, level <= 2 ? 16 : 12, 0, level <= 2 && !kairan ? 3 : 6],
		headlineLevel: 1
	};
	if (kairan || level > 2) return text;
	// The plain look rules h1 and h2, as most Markdown viewers do.
	return { stack: [text, hairline(ctx.width, colour('edge'), [0, 0, 0, 8])], headlineLevel: 1 };
}

function paragraph(runs: Run[], ctx: Ctx, bottom = 8): Spec {
	return { text: inlines(runs, ctx.look), margin: [0, 0, 0, bottom] };
}

function boxed(
	content: Spec[],
	opts: { fill?: string; bar?: { color: string; width: number }; color?: string; padding: number }
): Spec {
	const bar = opts.bar;
	return {
		table: {
			widths: ['*'],
			body: [[{ stack: content, ...(opts.color ? { color: opts.color } : {}) }]]
		},
		layout: {
			hLineWidth: () => 0,
			vLineWidth: (i: number) => (i === 0 && bar ? bar.width : 0),
			vLineColor: () => bar?.color ?? '#000000',
			fillColor: () => opts.fill ?? null,
			paddingLeft: () => opts.padding + (bar ? 2 : 0),
			paddingRight: () => opts.padding,
			paddingTop: () => (opts.fill ? opts.padding : 2),
			paddingBottom: () => (opts.fill ? opts.padding : 2)
		},
		margin: [0, 0, 0, 10]
	};
}

function table(header: Cell[], rows: Cell[][], look: Look): Spec | null {
	const columns = Math.max(header.length, ...rows.map((r) => r.length));
	if (columns === 0) return null;
	const plain = look === 'plain';
	const cell = (c: Cell | undefined, head: boolean): Spec => ({
		text: inlines(c?.runs ?? [], look, head ? { bold: true } : {}),
		alignment: c?.align ?? 'left',
		...(plain && head ? { fillColor: colour('soft') } : {})
	});
	const body = [
		Array.from({ length: columns }, (_, i) => cell(header[i], true)),
		...rows.map((r) => Array.from({ length: columns }, (_, i) => cell(r[i], false)))
	];
	return {
		table: {
			headerRows: 1,
			dontBreakRows: true,
			widths: Array.from({ length: columns }, () => '*'),
			body
		},
		layout: plain
			? {
					hLineWidth: () => 0.6,
					vLineWidth: () => 0.6,
					hLineColor: () => colour('edge'),
					vLineColor: () => colour('edge'),
					paddingLeft: () => 6,
					paddingRight: () => 6,
					paddingTop: () => 4,
					paddingBottom: () => 4
				}
			: {
					hLineWidth: (i: number, node: { table: { body: unknown[] } }) =>
						i === 0 || i === node.table.body.length ? 0 : 0.6,
					vLineWidth: () => 0,
					hLineColor: (i: number) => (i === 1 ? colour('edge') : colour('line')),
					paddingLeft: () => 0,
					paddingRight: () => 12,
					paddingTop: () => 4,
					paddingBottom: () => 4
				},
		margin: [0, 0, 0, 10]
	};
}

function listType(ctx: Ctx, ordered: boolean): string | undefined {
	if (!ordered || ctx.look === 'plain') return undefined;
	// Kairan counts sub-steps a, b, c and under them i, ii, iii.
	const depth = ctx.olDepth + 1;
	return depth === 1 ? undefined : depth === 2 ? 'lower-alpha' : 'lower-roman';
}

function itemContent(item: ListItem, ctx: Ctx, inner: Ctx): Spec {
	const prefix = item.checked === undefined ? '' : item.checked ? '[x] ' : '[ ] ';
	const parts: Spec[] = [];
	item.children.forEach((child, i) => {
		if (child.type === 'paragraph') {
			const runs = i === 0 && prefix ? [{ text: prefix }, ...child.runs] : child.runs;
			parts.push({ text: inlines(runs, ctx.look), margin: [0, 0, 0, 3] });
		} else parts.push(...block(child, inner, 3));
	});
	if (parts.length === 0) return { text: prefix || ' ' };
	return parts.length === 1 ? parts[0]! : { stack: parts };
}

function list(node: Extract<Node, { type: 'list' }>, ctx: Ctx): Spec[] {
	const allTasks = node.items.length > 0 && node.items.every((i) => i.checked !== undefined);
	const inner: Ctx = {
		look: ctx.look,
		olDepth: ctx.olDepth + (node.ordered ? 1 : 0),
		top: false,
		width: ctx.width - LIST_INDENT
	};

	// A numbered list in the document itself is its steps: the number on a mint square, a hairline between.
	if (node.ordered && ctx.top && ctx.look === 'kairan' && !allTasks) {
		const stepCtx: Ctx = { ...inner, width: ctx.width - STEP_INDENT };
		const out: Spec[] = [hairline(ctx.width, colour('line'))];
		node.items.forEach((item, i) => {
			out.push({
				columns: [
					{
						width: 22,
						stack: [
							{
								canvas: [{ type: 'rect', x: 0, y: 0, w: 22, h: 22, r: 5, color: colour('mint') }]
							},
							{
								text: String(node.start + i),
								font: 'Display',
								bold: true,
								fontSize: BODY,
								alignment: 'center',
								color: colour('black'),
								margin: [0, -18, 0, 0]
							}
						]
					},
					{ width: '*', stack: [itemContent(item, ctx, stepCtx)], margin: [0, 4, 0, 0] }
				],
				columnGap: 10,
				margin: [0, 8, 0, 8]
			});
			out.push(hairline(ctx.width, colour('line')));
		});
		out.push({ text: '', margin: [0, 0, 0, 6] });
		return out;
	}

	const type = allTasks ? 'none' : listType(ctx, node.ordered);
	const items = node.items.map((item) => itemContent(item, ctx, inner));
	const spec: Spec = {
		[node.ordered ? 'ol' : 'ul']: items,
		...(node.ordered ? { start: node.start } : {}),
		...(type ? { type } : {}),
		...(ctx.look === 'kairan' ? { markerColor: colour('mute') } : {}),
		margin: ctx.top ? [0, 0, 0, 8] : [0, 2, 0, 3]
	};
	return [spec];
}

function block(node: Node, ctx: Ctx, bottom = 8): Spec[] {
	switch (node.type) {
		case 'heading':
			return [heading(node.level, node.runs, ctx)];
		case 'paragraph':
			return [paragraph(node.runs, ctx, bottom)];
		case 'list':
			return list(node, ctx);
		case 'rule':
			return [hairline(ctx.width, colour('edge'), [0, 10, 0, 12])];
		case 'code':
			return [
				boxed(
					[
						{
							text: node.text === '' ? ' ' : node.text,
							font: 'Mono',
							fontSize: CODE,
							preserveLeadingSpaces: true
						}
					],
					{
						fill: colour('soft'),
						padding: 8
					}
				)
			];
		case 'table': {
			const t = table(node.header, node.rows, ctx.look);
			return t ? [t] : [];
		}
		case 'quote': {
			const inner: Ctx = { ...ctx, top: false, width: ctx.width - 14 };
			const content = node.children.flatMap((c) => block(c, inner));
			return [
				boxed(content.length > 0 ? content : [{ text: ' ' }], {
					bar: { color: colour('edge'), width: 2.5 },
					color: colour('mute'),
					padding: 8
				})
			];
		}
		case 'callout': {
			const look = calloutLook(node.kind, ctx.look);
			const inner: Ctx = { ...ctx, top: false, width: ctx.width - 24 };
			const title: Spec = {
				text: inlines(node.title, ctx.look, {
					bold: true,
					color: look.title,
					...(ctx.look === 'kairan' ? { font: 'Display' } : {})
				}),
				margin: [0, 0, 0, node.children.length > 0 ? 4 : 0]
			};
			return [
				boxed([title, ...node.children.flatMap((c) => block(c, inner, 4))], {
					fill: look.fill,
					padding: 10,
					...(ctx.look === 'plain' ? { bar: { color: look.bar, width: 3 } } : {})
				})
			];
		}
	}
}

export type PdfInput = {
	title: string;
	markdown: string;
	look: Look;
	origin: string;
	resolveLink: (title: string) => ResolvedLink | null;
};

/** The document as pdfmake draws it. Exposed so a test can read what will be on the page. */
export function buildPdfDefinition(input: PdfInput): Spec {
	const { look } = input;
	const kairan = look === 'kairan';
	const ctx: Ctx = { look, olDepth: 0, top: true, width: CONTENT_WIDTH };
	const title: Spec = {
		text: input.title,
		font: kairan ? 'Display' : 'Inter',
		bold: true,
		fontSize: 22,
		lineHeight: 1.15,
		margin: [0, 0, 0, kairan ? 12 : 6],
		headlineLevel: 1
	};
	const content: Spec[] = [
		kairan ? title : { stack: [title, hairline(CONTENT_WIDTH, colour('edge'), [0, 0, 0, 10])] },
		...toOutline(input.markdown, { resolveLink: input.resolveLink, origin: input.origin }).flatMap(
			(node) => block(node, ctx)
		)
	];
	return {
		pageSize: 'A4',
		pageMargins: [MARGIN_X, 64, MARGIN_X, 64],
		info: {
			title: clean(input.title),
			creator: 'Kairan',
			producer: 'Kairan'
		},
		defaultStyle: {
			font: 'Inter',
			fontSize: BODY,
			lineHeight: 1.35,
			color: kairan ? colour('ink') : '#000000'
		},
		footer: (page: number, pages: number): Spec => ({
			text: `Page ${page} of ${pages}`,
			alignment: 'right',
			fontSize: 8,
			color: colour('mute'),
			margin: [MARGIN_X, 22, MARGIN_X, 0]
		}),
		pageBreakBefore: (node: { headlineLevel?: number }, following: unknown[]) =>
			node.headlineLevel === 1 && following.length === 0,
		content
	};
}

/** The PDF file's bytes. */
export async function buildPdf(input: PdfInput): Promise<Uint8Array> {
	setUp();
	return pdfmake.createPdf(buildPdfDefinition(input)).getBuffer();
}
