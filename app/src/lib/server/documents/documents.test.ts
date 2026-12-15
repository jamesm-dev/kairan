import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { groupSections } from '#lib/documents/groups.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { DEMO_DOCUMENT_ID, seedDemo } from './demo.ts';
import { firstDocumentId, listDocuments, readDocument } from './read.ts';

const NOW = new Date('2026-12-15T09:00:00Z');

describe('TSK-2BBF09 reading a document', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	it('finds nothing in an empty database, then the example SOP in its order', async () => {
		const { db } = opened;
		expect(await firstDocumentId(db)).toBeNull();
		await seedDemo(db, NOW);
		expect(await firstDocumentId(db)).toBe(DEMO_DOCUMENT_ID);

		const doc = await readDocument(db, DEMO_DOCUMENT_ID);
		expect(doc?.title).toBe('New hire onboarding');
		expect(doc?.sections.map((s) => s.text).slice(0, 2)).toEqual([
			'Before the first day',
			'Send the welcome email with the start time, the address and who to ask for'
		]);
		// One entry for the document and one for each of its nine sections.
		expect(doc?.record).toEqual({ entries: 10, lastAt: NOW });
	});

	it('lists the documents, oldest first, with their steps and last entry', async () => {
		expect(await listDocuments(opened.db)).toEqual([
			{ id: DEMO_DOCUMENT_ID, title: 'New hire onboarding', steps: 6, lastAt: NOW }
		]);
	});

	it('answers null for an id that is unknown or is not an id', async () => {
		for (const id of ['00000000-0000-4000-8000-00000000dead', 'nope', "' or 1=1 --", '']) {
			expect(await readDocument(opened.db, id)).toBeNull();
		}
	});
});

describe('TSK-2BBF09 numbering steps', () => {
	const s = (kind: 'heading' | 'step', text: string) => ({ id: text, kind, text });
	const shape = (sections: ReturnType<typeof s>[]) =>
		groupSections(sections).map((g) => [g.heading?.text, g.firstNumber, g.steps.length]);

	it('runs on through headings, and copes with steps before the first one', () => {
		expect(
			shape([
				s('step', 'a'),
				s('heading', 'H1'),
				s('heading', 'H2'),
				s('step', 'b'),
				s('step', 'c')
			])
		).toEqual([
			[undefined, 1, 1],
			['H1', 2, 0],
			['H2', 2, 2]
		]);
		expect(shape([])).toEqual([]);
	});
});
