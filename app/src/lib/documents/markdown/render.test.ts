import { describe, expect, it } from 'vitest';
import { render } from './render.ts';

const resolveLink = (title: string) =>
	title.toLowerCase() === 'opening the shop'
		? { href: '/documents/123', title: 'Opening the shop' }
		: null;

describe('render', () => {
	it('renders ordinary Markdown', () => {
		const html = render('# T\n\n1. a\n2. **b**\n\n`code`\n\n```js\nlet x = 1 < 2;\n```\n\n> q\n');
		expect(html).toContain('<h1>T</h1>');
		expect(html).toContain('<strong>b</strong>');
		expect(html).toContain('<code>code</code>');
		expect(html).toContain('let x = 1 &lt; 2;');
		expect(html).toContain('<blockquote>');
	});

	it('does not turn bare addresses into links', () => {
		expect(render('see https://example.com now')).not.toContain('<a ');
	});

	it('allows web, email and internal links', () => {
		expect(render('[a](https://example.com/x)')).toContain('href="https://example.com/x"');
		expect(render('[a](HTTP://example.com)')).toContain('<a href=');
		expect(render('[a](mailto:me@example.com)')).toContain('href="mailto:me@example.com"');
		expect(render('[a](/documents/1)')).toContain('href="/documents/1"');
		expect(render('<https://example.com>')).toContain('href="https://example.com"');
		expect(render('[a](https://example.com)')).toContain('rel="nofollow noopener noreferrer"');
	});

	it('refuses protocol-relative and scheme-less addresses', () => {
		for (const md of ['[a](//evil.com)', '[a](foo.md)', '[a](#x)', '[a](ftp://x.y)']) {
			expect(render(md)).not.toContain('<a ');
		}
	});

	it('turns images into links', () => {
		const html = render('![a cat](https://example.com/cat.png)');
		expect(html).not.toContain('<img');
		expect(html).toContain('<a class="image-link" href="https://example.com/cat.png"');
		expect(html).toContain('>a cat</a>');
	});

	it('renders callouts as asides with a fixed class list', () => {
		const html = render('> [!warning] Hot oven\n> Wear gloves.\n>\n> Really.\n');
		expect(html).toContain('<aside class="callout callout-warning">');
		expect(html).toContain('<p class="callout-title">Hot oven</p>');
		expect(html).toContain('<p>Wear gloves.');
		expect(html).toContain('</aside>');
		expect(html).not.toContain('blockquote');
		expect(render('> [!tip]\n')).toContain('<p class="callout-title">Tip</p>');
		const odd = render('> [!x"onclick=alert(1)] Hi\n');
		expect(odd).not.toContain('<aside');
		expect(odd).not.toMatch(/<[^>]*onclick/);
		expect(render('> [!wat] Hi\n')).toContain('callout-note');
		expect(render('> plain quote\n')).toContain('<blockquote>');
	});

	it('renders task items as disabled checkboxes', () => {
		const html = render('- [ ] todo\n- [x] done\n- [X] also\n- [ ]no space\n');
		expect(html.match(/<input class="task-checkbox" type="checkbox" disabled>/g)).toHaveLength(1);
		expect(html.match(/disabled checked>/g)).toHaveLength(2);
		expect(html).toContain('<li class="task-item">');
		expect(html).toContain('[ ]no space');
	});

	it('numbers each item of a numbered list, as a reader counts them', () => {
		const values = (html: string) => [...html.matchAll(/<li value="(\d+)">/g)].map((m) => m[1]);
		expect(values(render('1. a\n1. b\n1. c\n'))).toEqual(['1', '2', '3']);
		expect(values(render('4. a\n5. b\n'))).toEqual(['4', '5']);
		// A bulleted list inside a step is not numbered; the steps go on after it.
		const nested = render('1. a\n   - x\n   - y\n2. b\n');
		expect(values(nested)).toEqual(['1', '2']);
		expect(nested.match(/<li>/g)).toHaveLength(2);
		expect(render('- a\n- b\n')).not.toContain('value=');
	});

	it('uses a class, never a style, for table alignment', () => {
		const html = render('| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n');
		expect(html).not.toContain('style');
		expect(html).toContain('class="align-left"');
		expect(html).toContain('class="align-center"');
		expect(html).toContain('class="align-right"');
	});

	describe('[[links]]', () => {
		it('links when resolved, plain text otherwise', () => {
			expect(render('[[Opening the shop]]', { resolveLink })).toContain(
				'<a class="wikilink" href="/documents/123">Opening the shop</a>'
			);
			expect(render('[[opening the shop|start here]]', { resolveLink })).toContain(
				'>start here</a>'
			);
			expect(render('[[opening the shop]]', { resolveLink })).toContain('>Opening the shop</a>');
			expect(render('[[Secret]]', { resolveLink })).toBe('<p>Secret</p>\n');
			expect(render('[[Secret|shown]]', { resolveLink })).toBe('<p>shown</p>\n');
			expect(render('[[Secret]]')).toBe('<p>Secret</p>\n');
		});

		it('leaves code alone and refuses an unsafe resolved address', () => {
			expect(render('`[[Opening the shop]]`', { resolveLink })).toContain('[[Opening the shop]]');
			const bad = () => ({ href: 'javascript:alert(1)', title: 'x' });
			expect(render('[[x]]', { resolveLink: bad })).toBe('<p>x</p>\n');
		});

		it('escapes titles', () => {
			const html = render('[[<b>x</b>]]', { resolveLink: (t) => ({ href: '/d', title: t }) });
			expect(html).not.toContain('<b>');
		});
	});
});

// tsk-ec0c00: nothing in the source can become script, style, a dangerous address or raw HTML.
describe('render is safe (tsk-ec0c00)', () => {
	const cases: Record<string, string> = {
		'script tag': '<script>alert(1)</script>',
		'script tag inline': 'a <script>alert(1)</script> b',
		'img onerror': '<img src=x onerror=alert(1)>',
		'svg onload': '<svg onload=alert(1)>',
		'on* attribute on a div': '<div onclick="alert(1)">x</div>',
		'html block comment trick': '<!-- --><script>alert(1)</script>',
		iframe: '<iframe src="javascript:alert(1)"></iframe>',
		'style tag': '<style>*{display:none}</style>',
		'inline style attribute': '<p style="color:red">x</p>',
		'javascript link': '[x](javascript:alert(1))',
		'javascript link upper': '[x](JaVaScRiPt:alert(1))',
		'javascript link tab': '[x](java\tscript:alert(1))',
		'javascript link newline entity': '[x](java&#10;script:alert(1))',
		'javascript link entity colon': '[x](javascript&colon;alert(1))',
		'javascript link numeric entity': '[x](&#106;avascript:alert(1))',
		'javascript link hex entity': '[x](&#x6A;avascript:alert(1))',
		'javascript link leading space': '[x](<  javascript:alert(1)>)',
		'javascript link percent': '[x](%6Aavascript:alert(1))',
		'javascript link control char': '[x](\u0001javascript:alert(1))',
		'data link': '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
		'data link upper': '[x](DATA:text/html,<script>alert(1)</script>)',
		'vbscript link': '[x](vbscript:msgbox(1))',
		'file link': '[x](file:///etc/passwd)',
		'javascript autolink': '<javascript:alert(1)>',
		'data autolink': '<data:text/html,x>',
		'reference link': '[x][r]\n\n[r]: javascript:alert(1)',
		'reference link data': '[x][r]\n\n[r]: data:text/html,hi',
		'collapsed reference': '[r][]\n\n[r]: vbscript:x',
		'image javascript': '![x](javascript:alert(1))',
		'image data': '![x](data:image/svg+xml;base64,AAAA)',
		'image onerror via title': '![x](https://a.b/c.png "\\" onerror=alert(1)")',
		'image reference': '![x][r]\n\n[r]: data:image/png;base64,AAAA',
		'link title attribute break': '[x](https://a.b "\\" onmouseover=\\"alert(1)")',
		'link text html': '[<img src=x onerror=alert(1)>](https://a.b)',
		'callout type break': '> [!x" onclick="alert(1)] T',
		'callout title html': '> [!note] <script>alert(1)</script>',
		'table with html': '| <script>alert(1)</script> |\n|:--|\n| <b onclick=x>y</b> |',
		'wiki link html': '[[<script>alert(1)</script>]]',
		'wiki alias html': '[[a|<img src=x onerror=alert(1)>]]',
		'code fence info': '```"><script>alert(1)</script>\nx\n```',
		'task item html': '- [ ] <script>alert(1)</script>',
		'empty link': '[x]()',
		'html entity script': '&lt;script&gt;alert(1)&lt;/script&gt;'
	};

	const resolve = (title: string) => ({ href: '/documents/1', title });

	for (const [name, md] of Object.entries(cases)) {
		it(name, () => {
			const html = render(md, { resolveLink: resolve });
			// Escaped text may spell anything; only real tags (and their attributes) can act.
			const tags = (html.match(/<[^>]*>/g) ?? []).join('\n');
			expect(tags).not.toMatch(/<\/?(script|img|svg|iframe|style|object|embed|link|meta|form)\b/i);
			const bare = tags.replace(/"[^"]*"/g, '""'); // attribute values are quoted and escaped
			expect(bare).not.toMatch(/\sstyle\s*=/i);
			expect(bare).not.toMatch(/\son[a-z]+\s*=/i);
			expect(tags).not.toMatch(/(href|src)\s*=\s*"\s*(javascript|data|vbscript|file):/i);
			expect(tags).not.toMatch(/href="(?!https?:|mailto:|\/(?![/\\]))/i);
			expect(html).not.toMatch(/<script/i);
			// Every tag in the output is one the renderer itself writes.
			for (const [, tag] of html.matchAll(/<\/?([a-z0-9]+)/gi)) {
				expect([
					'p',
					'h1',
					'h2',
					'h3',
					'h4',
					'h5',
					'h6',
					'ul',
					'ol',
					'li',
					'a',
					'em',
					'strong',
					'code',
					'pre',
					'blockquote',
					'aside',
					'table',
					'thead',
					'tbody',
					'tr',
					'th',
					'td',
					'hr',
					'br',
					's',
					'input',
					'div'
				]).toContain(tag!.toLowerCase());
			}
		});
	}

	it('shows raw HTML as text', () => {
		expect(render('<b>hi</b>')).toBe('<p>&lt;b&gt;hi&lt;/b&gt;</p>\n');
	});

	it('keeps the text of a link with no usable address', () => {
		expect(render('[x]()')).toBe('<p>x</p>\n');
		expect(render('[**x** y]()')).toBe('<p><strong>x</strong> y</p>\n');
	});

	it('wraps tables so they scroll on their own', () => {
		expect(render('| a |\n|---|\n| 1 |\n')).toMatch(
			/^<div class="table-wrap">\n<table>[\s\S]*<\/table>\n<\/div>\n$/
		);
	});
});

describe('render with selectable lines (TSK-B808FA)', () => {
	const sections = [
		{ id: 'h', text: '## First day\n\n' },
		{ id: 'a', text: '1. Meet at reception\n' },
		{ id: 'b', text: '2. Give a tour\n   - the lift\n' },
		{ id: 'p', text: '\nSome words.\n\n' },
		{ id: 't', text: '| a |\n|---|\n| 1 |\n' }
	];
	const source = sections.map((s) => s.text).join('');
	const lines = { sections, href: (id: string) => `?line=${id}#line-record`, selected: 'b' };

	it('is off unless asked for: nothing changes for the preview, the example or a download', () => {
		expect(render(source)).not.toContain('line-why');
		expect(render(source)).not.toContain('data-line');
	});

	it('gives each block and each step one link to its own record', () => {
		const html = render(source, { lines });
		for (const id of ['h', 'a', 'b', 'p', 't'])
			expect(html.split(`href="?line=${id}#line-record"`).length - 1).toBe(1);
		expect(html).toContain(
			'<li value="1" data-line="a" id="line-a"><span class="line-words">Meet at reception'
		);
		// A step's words keep an element of their own, apart from its link.
		expect(html).toMatch(/<\/span><a class="line-why" data-line="a"/);
		expect(html).toContain('aria-label="Why it says this: Meet at reception"');
		// Only the selected one is marked, and the nested item is part of its step.
		expect(html.split('aria-current="true"').length - 1).toBe(1);
		expect(html).toMatch(/data-line="b" href="\?line=b#line-record" aria-current="true"/);
		expect(html).not.toContain('style=');
		// The look is in markdown.css, not in the markup sent with every block.
		expect(html).not.toMatch(/class="line-why [^"]/);
	});

	it("keeps a heading's own name, putting the link after it, and puts the link after a table", () => {
		const html = render(source, { lines });
		expect(html).toContain('<h2 data-line="h" id="line-h">First day</h2>');
		expect(html.indexOf('</h2>')).toBeLessThan(html.indexOf('href="?line=h#line-record"'));
		expect(html.indexOf('</table>')).toBeLessThan(html.indexOf('href="?line=t#line-record"'));
	});

	it('names a block by its words, not its Markdown, cut by whole characters', () => {
		const one = (text: string, id = 'x') =>
			render(text, { lines: { sections: [{ id, text }], href: (i) => `?line=${i}` } });
		expect(one('Head [[Other|o]] **bold**\n')).toContain('Why it says this: Head o bold"');
		expect(one('> [!note] Careful\n> body\n')).toContain('Why it says this: Careful"');
		expect(one('```js\nlet x\n```\n')).toContain('Why it says this: the code"');
		expect(one('---\n')).toContain('Why it says this: the line"');
		const emoji = one(`${'a'.repeat(39)}😀 and more\n`);
		expect(emoji).toContain(`${'a'.repeat(39)}😀...`);
		expect(emoji).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
	});

	it('links a step that starts with a code block', () => {
		const text = '1. ```\n   code\n   ```\n';
		const html = render(text, {
			lines: { sections: [{ id: 'c', text }], href: (i) => `?line=${i}` }
		});
		expect(html.split('href="?line=c"').length - 1).toBe(1);
		expect(html.indexOf('</pre>')).toBeLessThan(html.indexOf('href="?line=c"'));
	});

	it('escapes hostile words and a hostile id, in every attribute', () => {
		const text = '1. "><img onerror=x> & <b>\n';
		const id = '"><script>x</script>';
		const html = render(text, {
			lines: { sections: [{ id, text }], href: (i) => `?line=${i}#line-record`, selected: id }
		});
		expect(html).not.toContain('<img');
		expect(html).not.toContain('<script');
		expect(html).toContain('&quot;&gt;&lt;img onerror=x&gt; &amp; &lt;b&gt;');
		expect(html).toContain('data-line="&quot;&gt;&lt;script&gt;x&lt;/script&gt;"');
	});

	it("does not let one render's reference definitions into the next through reused options", () => {
		const options = { lines };
		render('[x]: https://example.com\n\n[x]\n', options);
		expect(render('[x]\n', options)).not.toContain('<a href="https://example.com"');
	});
});
