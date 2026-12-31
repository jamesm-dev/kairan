import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import type { event } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { wordsOf } from '#lib/server/editor/rewrite.ts';
import { words } from './history.ts';

/**
 * "Only the list number or blank space at the end changed" is worked out twice: by the database for History,
 * the line record and the reopen guard (`words`), and in code for freshness and the last editor (`wordsOf`).
 * The two must say the same of every step, or a renumbering counts as a review in one place and not another.
 */
const SAMPLES = [
	'1. Open\n',
	'2. Open  ',
	'10) Open',
	'1.5 ml',
	'9.30 Open',
	'  3. Indented',
	'\n\n4. After blank lines',
	'1.',
	'1. ',
	'1.\tTab',
	'1.\vVertical tab',
	'123456789. Nine digits',
	'1234567890. Ten digits',
	' 1. No-break space first',
	'Open ',
	'Open\t\r\n\f',
	'Open\v',
	'- Item',
	'## Heading',
	'a\nb\n',
	'',
	' '
];

describe("a step's words: the database and the code agree", () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	it('gives the same words for every sample', async () => {
		for (const sample of SAMPLES) {
			const answer: unknown = await opened.db.execute(
				sql`select ${words(sql`${sample}::text` as unknown as typeof event.before)} as w`
			);
			// PGlite answers with its rows in `rows`.
			const { rows } = answer as { rows: { w: string }[] };
			expect(rows[0]!.w, JSON.stringify(sample)).toBe(wordsOf(sample));
		}
	});
});
