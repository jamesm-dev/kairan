import { describe, expect, it } from 'vitest';
import { colour, MARKDOWN_CSS, rootTokens, tint, TOKENS } from './theme.ts';

describe('theme for the downloads', () => {
	it('takes the light value of each token', () => {
		expect(colour('mint')).toBe('#b8f5d0');
		expect(colour('ink')).toBe('#0b0b0b');
		expect(colour('line')).toBe('#e2e2e2');
		expect(TOKENS['font-display']).toContain('Space Grotesk Variable');
	});

	it('defines every token the Markdown stylesheet uses', () => {
		const used = [...MARKDOWN_CSS.matchAll(/var\(--([a-z0-9-]+)\)/g)].map((m) => m[1]!);
		expect(used.length).toBeGreaterThan(10);
		const root = rootTokens();
		for (const name of used) expect(root).toContain(`--${name}:`);
		expect(root).not.toContain('light-dark');
	});

	it('mixes a tint toward white', () => {
		expect(tint('#000000', 0)).toBe('#ffffff');
		expect(tint('#000000', 1)).toBe('#000000');
	});
});
