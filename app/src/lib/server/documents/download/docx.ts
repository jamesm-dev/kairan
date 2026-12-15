import {
	AlignmentType,
	BorderStyle,
	Document,
	ExternalHyperlink,
	Footer,
	HeadingLevel,
	LevelFormat,
	Packer,
	Paragraph,
	PageNumber,
	ShadingType,
	Table,
	TableCell,
	TableRow,
	TextRun,
	WidthType,
	type ILevelsOptions,
	type IParagraphOptions,
	type IRunOptions
} from 'docx';
import {
	clean,
	toOutline,
	type Cell,
	type ListItem,
	type Node,
	type Run
} from '#lib/documents/markdown/outline.ts';
import type { ResolvedLink } from '#lib/documents/markdown/index.ts';
import type { Look } from './html.ts';
import { colour, tint } from './theme.ts';

/*
 * The Word file, built with the `docx` library. Lists are real Word lists (one numbering definition for
 * each list, so each starts again at its own number), headings are Word's heading styles, tables are
 * Word tables. The Kairan look names Space Grotesk for headings and Inter for text without embedding
 * them: a computer without them shows Word's own fallback. The plain look is Calibri, black, as a Word
 * document is by default.
 */

const hex = (value: string) => value.replace('#', '').toUpperCase();

type Ctx = {
	look: Look;
	/** Lists around this one, for the indent. */
	depth: number;
	/** Numbered lists around this one, for a, b, c and i, ii, iii. */
	olDepth: number;
	top: boolean;
	/** Extra left indent in twips: a quote or callout. */
	indent: number;
	/** A shaded box the paragraphs sit in (a callout or code), or a quote's bar. */
	box?: { fill?: string; bar?: string; barSize?: number };
};

type Out = Paragraph | Table;

export type DocxInput = {
	title: string;
	markdown: string;
	look: Look;
	origin: string;
	resolveLink: (title: string) => ResolvedLink | null;
};

export async function buildDocx(input: DocxInput): Promise<Uint8Array> {
	const { look } = input;
	const kairan = look === 'kairan';
	const numbering: { reference: string; levels: ILevelsOptions[] }[] = [];
	let lists = 0;

	const font = {
		body: kairan ? 'Inter' : 'Calibri',
		display: kairan ? 'Space Grotesk' : 'Calibri',
		mono: 'Consolas'
	};

	function runs(list: Run[], base: IRunOptions = {}): (TextRun | ExternalHyperlink)[] {
		return list.map((r) => {
			if (r.text === '\n') return new TextRun({ break: 1 });
			const opts: IRunOptions = {
				...base,
				text: r.text,
				...(r.bold ? { bold: true } : {}),
				...(r.italic ? { italics: true } : {}),
				...(r.strike ? { strike: true } : {}),
				...(r.code
					? {
							font: font.mono,
							size: 19,
							shading: { type: ShadingType.CLEAR, fill: hex(colour('soft')), color: 'auto' }
						}
					: {})
			};
			if (!r.href) return new TextRun(opts);
			return new ExternalHyperlink({
				link: r.href,
				children: [
					new TextRun({
						...opts,
						style: 'Hyperlink',
						...(kairan ? { color: hex(colour('blue')) } : {}),
						underline: {}
					})
				]
			});
		});
	}

	const boxOptions = (ctx: Ctx): IParagraphOptions => {
		const { box } = ctx;
		if (!box) return {};
		return {
			...(box.fill ? { shading: { type: ShadingType.CLEAR, fill: box.fill, color: 'auto' } } : {}),
			...(box.bar
				? {
						border: {
							left: {
								style: BorderStyle.SINGLE,
								size: box.barSize ?? 18,
								color: box.bar,
								space: 8
							}
						}
					}
				: {})
		};
	};

	function paragraph(list: Run[], ctx: Ctx, extra: IParagraphOptions = {}, base: IRunOptions = {}) {
		return new Paragraph({
			children: runs(list, base),
			spacing: { after: 120 },
			...(ctx.indent > 0 ? { indent: { left: ctx.indent } } : {}),
			...boxOptions(ctx),
			...extra
		});
	}

	function callout(kind: string): { fill: string; title: string; bar: string } {
		if (!kairan) return { fill: hex(colour('soft')), title: '000000', bar: hex(colour('edge')) };
		if (['warning', 'caution', 'attention'].includes(kind)) {
			return {
				fill: hex(tint(colour('warn'), 0.12)),
				title: hex(colour('warn')),
				bar: hex(colour('warn'))
			};
		}
		if (['danger', 'error', 'failure', 'fail', 'bug'].includes(kind)) {
			return {
				fill: hex(tint(colour('red'), 0.1)),
				title: hex(colour('red')),
				bar: hex(colour('red'))
			};
		}
		if (['success', 'check', 'done', 'tip', 'hint'].includes(kind)) {
			return { fill: hex(colour('hi')), title: hex(colour('ink')), bar: hex(colour('green')) };
		}
		return { fill: hex(colour('soft')), title: hex(colour('ink')), bar: hex(colour('blue')) };
	}

	function cells(row: Cell[], columns: number, head: boolean, widths: number): TableCell[] {
		return Array.from({ length: columns }, (_, i) => {
			const c = row[i];
			const none = { style: BorderStyle.NONE, size: 0, color: 'auto' };
			const line = { style: BorderStyle.SINGLE, size: 4, color: hex(colour('line')) };
			const edge = { style: BorderStyle.SINGLE, size: 4, color: hex(colour('edge')) };
			return new TableCell({
				width: { size: Math.floor(widths / columns), type: WidthType.DXA },
				margins: { top: 60, bottom: 60, left: kairan ? 0 : 100, right: 140 },
				borders: kairan
					? { top: none, left: none, right: none, bottom: head ? edge : line }
					: { top: edge, left: edge, right: edge, bottom: edge },
				...(!kairan && head
					? { shading: { type: ShadingType.CLEAR, fill: hex(colour('soft')), color: 'auto' } }
					: {}),
				children: [
					new Paragraph({
						children: runs(c?.runs ?? [], head ? { bold: true } : {}),
						alignment:
							c?.align === 'center'
								? AlignmentType.CENTER
								: c?.align === 'right'
									? AlignmentType.RIGHT
									: AlignmentType.LEFT
					})
				]
			});
		});
	}

	function list(node: Extract<Node, { type: 'list' }>, ctx: Ctx): Out[] {
		const reference = `list-${++lists}`;
		const olDepth = ctx.olDepth + (node.ordered ? 1 : 0);
		const allTasks = node.items.length > 0 && node.items.every((i) => i.checked !== undefined);
		const step = node.ordered && ctx.top && kairan;
		const left = ctx.indent + 360 * (ctx.depth + 1);
		const format = !node.ordered
			? LevelFormat.BULLET
			: !kairan || olDepth === 1
				? LevelFormat.DECIMAL
				: olDepth === 2
					? LevelFormat.LOWER_LETTER
					: LevelFormat.LOWER_ROMAN;
		numbering.push({
			reference,
			levels: [
				{
					level: 0,
					format,
					text: node.ordered ? '%1.' : '•',
					alignment: AlignmentType.START,
					...(node.ordered ? { start: node.start } : {}),
					style: {
						paragraph: { indent: { left, hanging: 360 } },
						// The mint of a step's number, in a Word list: the number is highlighted, not boxed.
						run: step
							? {
									bold: true,
									font: font.display,
									shading: { type: ShadingType.CLEAR, fill: hex(colour('mint')), color: 'auto' }
								}
							: kairan && node.ordered
								? { color: hex(colour('mute')) }
								: {}
					}
				}
			]
		});
		const inner: Ctx = { ...ctx, depth: ctx.depth + 1, olDepth, top: false };
		const out: Out[] = [];
		for (const item of node.items) out.push(...listItem(item, reference, left, inner, allTasks));
		return out;
	}

	function listItem(
		item: ListItem,
		reference: string,
		left: number,
		ctx: Ctx,
		allTasks: boolean
	): Out[] {
		const out: Out[] = [];
		const prefix = item.checked === undefined ? '' : item.checked ? '☑ ' : '☐ ';
		let first = true;
		for (const child of item.children) {
			if (child.type === 'paragraph') {
				const list = first && prefix ? [{ text: prefix }, ...child.runs] : child.runs;
				out.push(
					paragraph(
						list,
						ctx,
						first
							? allTasks
								? { indent: { left, hanging: 0 }, spacing: { after: 80 } }
								: { numbering: { reference, level: 0 }, spacing: { after: 80 } }
							: { indent: { left }, spacing: { after: 80 } }
					)
				);
			} else if (first) {
				// A list item that starts with something else (a nested list): an empty line carries its marker.
				out.push(
					new Paragraph({
						children: [],
						numbering: { reference, level: 0 },
						spacing: { after: 0 }
					})
				);
				out.push(...block(child, ctx));
			} else out.push(...block(child, ctx));
			first = false;
		}
		if (item.children.length === 0) {
			out.push(
				new Paragraph({ children: [], numbering: { reference, level: 0 }, spacing: { after: 80 } })
			);
		}
		return out;
	}

	function block(node: Node, ctx: Ctx): Out[] {
		switch (node.type) {
			case 'heading': {
				const level = [
					HeadingLevel.HEADING_1,
					HeadingLevel.HEADING_2,
					HeadingLevel.HEADING_3,
					HeadingLevel.HEADING_4,
					HeadingLevel.HEADING_5,
					HeadingLevel.HEADING_6
				][node.level - 1];
				// The document's own title is Word's Title; a `#` heading inside it is Heading 1.
				return [new Paragraph({ children: runs(node.runs), heading: level })];
			}
			case 'paragraph':
				return [paragraph(node.runs, ctx)];
			case 'list':
				return list(node, ctx);
			case 'rule':
				return [
					new Paragraph({
						children: [],
						spacing: { before: 120, after: 160 },
						border: {
							bottom: { style: BorderStyle.SINGLE, size: 6, color: hex(colour('edge')), space: 1 }
						}
					})
				];
			case 'code': {
				const lines = node.text.split('\n');
				return [
					new Paragraph({
						children: lines.map(
							(line, i) =>
								new TextRun({
									text: line,
									font: font.mono,
									size: 19,
									...(i > 0 ? { break: 1 } : {})
								})
						),
						spacing: { after: 160 },
						...(ctx.indent > 0 ? { indent: { left: ctx.indent } } : {}),
						shading: { type: ShadingType.CLEAR, fill: hex(colour('soft')), color: 'auto' }
					})
				];
			}
			case 'table': {
				const columns = Math.max(node.header.length, ...node.rows.map((r) => r.length));
				if (columns === 0) return [];
				const width = 9000 - ctx.indent;
				return [
					new Table({
						width: { size: width, type: WidthType.DXA },
						columnWidths: Array.from({ length: columns }, () => Math.floor(width / columns)),
						rows: [
							new TableRow({
								tableHeader: true,
								children: cells(node.header, columns, true, width)
							}),
							...node.rows.map((r) => new TableRow({ children: cells(r, columns, false, width) }))
						]
					}),
					new Paragraph({ children: [], spacing: { after: 120 } })
				];
			}
			case 'quote': {
				const inner: Ctx = {
					...ctx,
					top: false,
					indent: ctx.indent + 240,
					box: { bar: hex(colour('edge')), barSize: 18 }
				};
				return node.children.flatMap((c) =>
					c.type === 'paragraph'
						? [paragraph(c.runs, inner, {}, kairan ? { color: hex(colour('mute')) } : {})]
						: block(c, inner)
				);
			}
			case 'callout': {
				const look = callout(node.kind);
				const inner: Ctx = {
					...ctx,
					top: false,
					indent: ctx.indent + 120,
					// The tinted house style has no bar; the plain look's bar is grey, as Obsidian draws it.
					box: { fill: look.fill, ...(kairan ? {} : { bar: look.bar, barSize: 24 }) }
				};
				return [
					paragraph(
						node.title,
						inner,
						{ spacing: { after: 60 } },
						{ bold: true, color: look.title }
					),
					...node.children.flatMap((c) => block(c, inner))
				];
			}
		}
	}

	const top: Ctx = { look, depth: 0, olDepth: 0, top: true, indent: 0 };
	const children: Out[] = [
		new Paragraph({ children: [new TextRun({ text: input.title })], heading: HeadingLevel.TITLE }),
		...toOutline(input.markdown, { resolveLink: input.resolveLink, origin: input.origin }).flatMap(
			(node) => block(node, top)
		)
	];

	const heading = (size: number, before: number) => ({
		run: {
			font: font.display,
			bold: true,
			size,
			...(kairan ? { color: hex(colour('ink')) } : { color: '000000' })
		},
		paragraph: { spacing: { before, after: 120 }, keepNext: true }
	});

	const doc = new Document({
		creator: 'Kairan',
		title: clean(input.title),
		numbering: { config: numbering },
		styles: {
			default: {
				document: {
					run: {
						font: font.body,
						size: kairan ? 21 : 22,
						color: kairan ? hex(colour('ink')) : '000000'
					},
					paragraph: { spacing: { line: 300 } }
				},
				title: heading(48, 0),
				heading1: heading(34, 360),
				heading2: heading(28, 320),
				heading3: heading(24, 280),
				heading4: heading(22, 240),
				heading5: heading(21, 240),
				heading6: heading(21, 240),
				hyperlink: { run: { underline: {}, ...(kairan ? { color: hex(colour('blue')) } : {}) } }
			}
		},
		sections: [
			{
				properties: { page: { size: { width: 11906, height: 16838 } } },
				footers: {
					default: new Footer({
						children: [
							new Paragraph({
								alignment: AlignmentType.RIGHT,
								children: [
									new TextRun({
										children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES],
										size: 16,
										color: hex(colour('mute'))
									})
								]
							})
						]
					})
				},
				children
			}
		]
	});
	return Packer.toBuffer(doc);
}
