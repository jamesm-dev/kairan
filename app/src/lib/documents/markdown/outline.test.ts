import { describe, expect, it } from 'vitest';
import { toOutline } from './outline.ts';

const resolveLink = (title: string) =>
	title.toLowerCase() === 'opening the shop'
		? { href: 'https://k.example/documents/1', title: 'Opening the shop' }
		: null;

describe('toOutline (TSK-CE66E5, TSK-CAE17B)', () => {
	it('reads headings, paragraphs and marks', () => {
		expect(toOutline('# T\n\nA **b** *c* `d` ~~e~~ [f](https://x.y)\n')).toEqual([
			{ type: 'heading', level: 1, runs: [{ text: 'T' }] },
			{
				type: 'paragraph',
				runs: [
					{ text: 'A ' },
					{ text: 'b', bold: true },
					{ text: ' ' },
					{ text: 'c', italic: true },
					{ text: ' ' },
					{ text: 'd', code: true },
					{ text: ' ' },
					{ text: 'e', strike: true },
					{ text: ' ' },
					{ text: 'f', href: 'https://x.y' }
				]
			}
		]);
	});

	it('reads nested lists with their start and task boxes', () => {
		const [list, tasks] = toOutline('3. one\n   - in\n4. two\n\n- [ ] a\n- [x] b\n');
		expect(list).toMatchObject({ type: 'list', ordered: true, start: 3 });
		const first = (list as { items: { children: { type: string }[] }[] }).items[0]!;
		expect(first.children.map((c) => c.type)).toEqual(['paragraph', 'list']);
		expect(tasks).toMatchObject({
			type: 'list',
			ordered: false,
			items: [{ checked: false }, { checked: true }]
		});
	});

	it('reads quotes, callouts, code, tables and rules', () => {
		const nodes = toOutline(
			'> q\n\n> [!warning] Careful\n> body\n\n```js\nlet x;\n```\n\n| a | b |\n|:-:|--:|\n| 1 | 2 |\n\n---\n'
		);
		expect(nodes.map((n) => n.type)).toEqual(['quote', 'callout', 'code', 'table', 'rule']);
		expect(nodes[1]).toMatchObject({
			kind: 'warning',
			title: [{ text: 'Careful' }],
			children: [{ type: 'paragraph' }]
		});
		expect(nodes[2]).toMatchObject({ text: 'let x;', language: 'js' });
		expect(nodes[3]).toMatchObject({
			header: [
				{ runs: [{ text: 'a' }], align: 'center' },
				{ runs: [{ text: 'b' }], align: 'right' }
			],
			rows: [[{ runs: [{ text: '1' }] }, { runs: [{ text: '2' }] }]]
		});
	});

	it('links a readable [[title]] and writes any other as its words', () => {
		const [p] = toOutline('[[opening THE shop]] [[Hidden|shown]] [[Gone]]', { resolveLink });
		expect(p).toEqual({
			type: 'paragraph',
			runs: [
				{ text: 'Opening the shop', href: 'https://k.example/documents/1' },
				{ text: ' shown Gone' }
			]
		});
	});

	it('keeps only web, email and absolute internal addresses', () => {
		const [p] = toOutline(
			'[a](/x) [b](javascript:alert(1)) [c](mailto:a@b.c) ![d](https://i/e.png)',
			{
				origin: 'https://k.example/'
			}
		);
		const links = (p as { runs: { href?: string }[] }).runs
			.filter((r) => r.href)
			.map((r) => r.href);
		expect(links).toEqual(['https://k.example/x', 'mailto:a@b.c', 'https://i/e.png']);
		expect(JSON.stringify(p)).not.toContain('"href":"javascript');
	});

	it('shows raw HTML as text and drops characters XML cannot hold', () => {
		const [p] = toOutline('<b>hi</b> a\u0001b');
		expect(p).toEqual({ type: 'paragraph', runs: [{ text: '<b>hi</b> a\ufffdb' }] });
	});
});
