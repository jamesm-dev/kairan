import type { NoticeItem } from '#lib/server/notices/read.ts';

/** One document's notices, as one row of the Dashboard: the newest of them, and how many there are. */
export type NoticeGroup = {
	documentId: string;
	documentTitle: string;
	latest: NoticeItem;
	count: number;
	unread: number;
	/** Every notice in the row, the newest first: opening the row marks them all read. */
	ids: number[];
};

/**
 * Notices grouped by document, so a busy document is one row and not twenty. `items` come newest first, and
 * so do the groups: each in the place of its newest notice.
 */
export function groupByDocument(items: NoticeItem[]): NoticeGroup[] {
	const groups = new Map<string, NoticeGroup>();
	for (const item of items) {
		const group = groups.get(item.documentId);
		if (group) {
			group.count += 1;
			if (item.unread) group.unread += 1;
			group.ids.push(item.id);
		} else {
			groups.set(item.documentId, {
				documentId: item.documentId,
				documentTitle: item.documentTitle,
				latest: item,
				count: 1,
				unread: item.unread ? 1 : 0,
				ids: [item.id]
			});
		}
	}
	return [...groups.values()];
}
