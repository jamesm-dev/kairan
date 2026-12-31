import { describe, expect, it } from 'vitest';
import { fromSections, joinLines } from './convert.ts';
import { render } from './render.ts';

// The sections of the example document in app/src/lib/server/documents/demo.ts.
const EXAMPLE = [
	['heading', 'Before the first day'],
	['step', 'Send the welcome email with the start time, the address and who to ask for'],
	['step', 'Set up email, chat and calendar accounts'],
	['heading', 'First day'],
	['step', 'Laptop on day 1'],
	['step', 'Go through the HR paperwork together, about 30 minutes'],
	['step', 'Introduce the team at the morning meeting'],
	['heading', 'First month'],
	['step', 'Check in after 30 days and write down what was confusing']
] as const;

describe('fromSections (C2)', () => {
	const md = fromSections(EXAMPLE.map(([kind, text]) => ({ kind, text })));

	it('writes the example document', () => {
		expect(md).toBe(
			[
				'## Before the first day',
				'',
				'1. Send the welcome email with the start time, the address and who to ask for',
				'2. Set up email, chat and calendar accounts',
				'',
				'## First day',
				'',
				'3. Laptop on day 1',
				'4. Go through the HR paperwork together, about 30 minutes',
				'5. Introduce the team at the morning meeting',
				'',
				'## First month',
				'',
				'6. Check in after 30 days and write down what was confusing',
				''
			].join('\n')
		);
	});

	it('keeps numbering through the document when rendered', () => {
		expect(render(md)).toContain('<ol start="3">');
	});

	it('is empty for no sections and keeps text on one line', () => {
		expect(fromSections([])).toBe('');
		expect(fromSections([{ kind: 'step', text: 'a\nb' }])).toBe('1. a b\n');
	});

	it('writes text that reads back unchanged', () => {
		const texts = [
			'# Safety',
			'- bring laptop',
			'Rule #',
			'1. Do it',
			'> quote',
			'---',
			'[ ] box',
			'+ plus'
		];
		const unescape = (h: string) =>
			h
				.replace(/<[^>]+>/g, '')
				.replace(/&quot;/g, '"')
				.replace(/&gt;/g, '>')
				.replace(/&lt;/g, '<')
				.replace(/&amp;/g, '&')
				.trim();
		for (const text of texts) {
			const step = render(fromSections([{ kind: 'step', text }]));
			expect(step).toMatch(/^<ol>\n<li value="1">/);
			expect(step.match(/<li[ >]/g)).toHaveLength(1);
			expect(unescape(step)).toBe(text);
			const heading = render(fromSections([{ kind: 'heading', text }]));
			expect(heading).toMatch(/^<h2>/);
			expect(unescape(heading)).toBe(text);
		}
		expect(render(fromSections([{ kind: 'heading', text: 'Rule ##' }]))).toContain('Rule ##');
	});
});

describe('joinLines', () => {
	const old = (t: string) => t.replace(/\s*[\r\n]+\s*/g, ' ');
	const mixed = [
		'',
		'one line',
		'a\nb',
		'a \n b',
		'a\r\nb',
		'a \n \n b',
		' \n ',
		'\n\n\nstart',
		'end\n\n',
		'a\u2028\nb \u00a0\r\n c',
		'a \u2028 b',
		'tabs\t\n\t and   spaces \n x',
		'  lead\nmid  \n  tail  ',
		'a\n \u2029 \nb'
	];

	it('gives the same text as the old pattern on mixed inputs', () => {
		for (const t of mixed) expect(joinLines(t), JSON.stringify(t)).toBe(old(t));
		for (let n = 0; n < 500; n++) {
			const t = Array.from(
				{ length: 12 },
				(_, k) => ' \n\r\ta\u2028'[(n * 7 + k * k * 3 + (n >> 2)) % 6]
			).join('');
			expect(joinLines(t), JSON.stringify(t)).toBe(old(t));
		}
	});

	it('takes time in line with the length, not its square, on a long run of spaces', () => {
		const t = `a${' '.repeat(100_000)}b`;
		const start = performance.now();
		expect(joinLines(t)).toBe(t);
		expect(joinLines(`${t}\nc`)).toBe(`${t} c`);
		expect(joinLines(`a${' '.repeat(100_000)}\n${' '.repeat(100_000)}b`)).toBe('a b');
		expect(performance.now() - start).toBeLessThan(500);
	});
});
