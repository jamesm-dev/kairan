import { describe, expect, it } from 'vitest';
import { FONT_FILES, fontBytes } from './fonts.ts';

describe('fonts for the downloads', () => {
	it('are woff2 files, inlined', () => {
		for (const f of FONT_FILES) {
			const bytes = fontBytes(f.uri);
			expect(Buffer.from(bytes.subarray(0, 4)).toString('latin1')).toBe('wOF2');
		}
	});
});
