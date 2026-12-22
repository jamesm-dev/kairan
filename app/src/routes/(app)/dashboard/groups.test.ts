import { describe, expect, it } from 'vitest';
import type { NoticeItem } from '#lib/server/notices/read.ts';
import { groupByDocument } from './groups.ts';

const notice = (id: number, documentId: string, unread = false): NoticeItem => ({
	id,
	kind: 'update',
	title: 'The document changed',
	line: 'Ben: the document changed',
	who: 'Ben',
	agentName: null,
	why: null,
	deadline: null,
	documentId,
	documentTitle: `Document ${documentId}`,
	needsYou: false,
	stillWaits: false,
	unread,
	pickedUp: false,
	at: new Date(id * 1000)
});

describe('TSK-0B2A6F the Dashboard groups notices by document', () => {
	it('makes one row a document, in the order of each one’s newest notice', () => {
		const groups = groupByDocument([
			notice(9, 'a', true),
			notice(8, 'b'),
			notice(7, 'a', true),
			notice(6, 'c', true),
			notice(5, 'a')
		]);
		expect(groups.map((g) => g.documentId)).toEqual(['a', 'b', 'c']);
		expect(groups[0]).toMatchObject({
			documentTitle: 'Document a',
			count: 3,
			unread: 2,
			ids: [9, 7, 5]
		});
		expect(groups[0]!.latest.id).toBe(9);
		expect(groups[1]).toMatchObject({ count: 1, unread: 0, ids: [8] });
		expect(groups[2]).toMatchObject({ count: 1, unread: 1, ids: [6] });
	});

	it('has nothing to show for no notices', () => {
		expect(groupByDocument([])).toEqual([]);
	});
});
