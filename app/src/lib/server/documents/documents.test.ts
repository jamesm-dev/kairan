import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { DEMO_DOCUMENT_ID, seedDemo } from './demo.ts';
import { listDocuments, listDocumentsIn, readDocument } from './read.ts';

const NOW = new Date('2026-12-15T09:00:00Z');

describe('TSK-2BBF09 reading a document', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	it('reads the example SOP in its order', async () => {
		const { db } = opened;
		await seedDemo(db, NOW);

		const doc = await readDocument(db, DEMO_DOCUMENT_ID);
		expect(doc?.title).toBe('New hire onboarding');
		expect(doc?.markdown.split('\n').slice(0, 3)).toEqual([
			'## Before the first day',
			'',
			'1. Send the welcome email with the start time, the address and who to ask for'
		]);
		expect(doc?.version).toBe(1);
		expect(doc?.steps).toBe(6);
		// One entry for the document and one for each of its nine sections.
		expect(doc?.record).toEqual({ entries: 10, lastAt: NOW });
	});

	it('lists the documents, oldest first, with their steps and last entry', async () => {
		expect(await listDocuments(opened.db)).toEqual([
			{ id: DEMO_DOCUMENT_ID, title: 'New hire onboarding', steps: 6, lastAt: NOW }
		]);
	});

	it('lists just the documents it is given, and none for an empty list', async () => {
		expect(await listDocumentsIn(opened.db, [])).toEqual([]);
		expect(await listDocumentsIn(opened.db, [DEMO_DOCUMENT_ID])).toEqual(
			await listDocuments(opened.db)
		);
		expect(await listDocumentsIn(opened.db, ['00000000-0000-4000-8000-00000000dead'])).toEqual([]);
	});

	it('answers null for an id that is unknown or is not an id', async () => {
		for (const id of ['00000000-0000-4000-8000-00000000dead', 'nope', "' or 1=1 --", '']) {
			expect(await readDocument(opened.db, id)).toBeNull();
		}
	});
});
