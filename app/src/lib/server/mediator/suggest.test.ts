import { describe, expect, it } from 'vitest';
import { setCodeSpansAside, tidy } from './suggest.ts';

const aside = (t: string) => {
	const spans: string[] = [];
	return { out: setCodeSpansAside(t, spans), spans };
};

describe('code spans set aside', () => {
	it('sets aside the same spans as the old pattern on ordinary text', () => {
		const old = (t: string) => {
			const spans: string[] = [];
			return {
				out: t.replace(/(`+)[\s\S]*?\1/g, (s) => `\uE000${spans.push(s) - 1}\uE000`),
				spans
			};
		};
		for (const t of [
			'no code',
			'run `npm  test` now and `x`',
			'a ``b ` c`` d',
			'```ts  x``` after',
			'one `open only',
			'`a` `b` `c`',
			'`` double `` and ` single `'
		]) {
			expect(aside(t), t).toEqual(old(t));
		}
	});

	it('follows CommonMark where the old pattern differed: a span closes at a run of the same length', () => {
		expect(aside('`a``b`')).toEqual({ out: '\uE0000\uE000', spans: ['`a``b`'] });
		expect(aside('``a`b``')).toEqual({ out: '\uE0000\uE000', spans: ['``a`b``'] });
		expect(aside('`` and `')).toEqual({ out: '`` and `', spans: [] });
	});

	it('keeps code spacing and case in tidy, and is fast on a very long run of backticks', () => {
		expect(tidy('run `Npm  Test`   now')).toBe('Run `Npm  Test` now.');
		const start = performance.now();
		for (const t of [
			`a${'`'.repeat(100_000)}`,
			`a${'`'.repeat(100_001)} b`,
			'`'.repeat(100_000),
			'` '.repeat(50_000)
		]) {
			tidy(t);
		}
		expect(performance.now() - start).toBeLessThan(1000);
	});
});
