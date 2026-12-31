import type { DocumentHistory } from '#lib/server/documents/history.ts';
import type { ChecksShown } from '#lib/server/findings/shown.ts';
import type { DocumentPending } from '#lib/server/rounds/pending.ts';

/**
 * What the document page is given for a solo document (ADR-0044, TSK-E287C9): nobody else is asked, so nothing
 * waits, nothing clashes and no AI checks it. The page shows none of these lists, but its code reads their shape.
 */
export const soloPending = (title: string, archived: boolean): DocumentPending => ({
	title,
	gate: { gated: false, everyHours: 24, answerHours: 48 },
	owner: null,
	approvers: 0,
	manages: false,
	waiting: [],
	count: 0,
	forYou: 0,
	back: [],
	overridable: [],
	clashes: [],
	clashCount: 0,
	clashesForYou: 0,
	tieBreaker: null,
	settledBy: 'creator',
	reasonRequired: false,
	writes: true,
	archived
});

export const soloHistory = (title: string): DocumentHistory => ({
	title,
	entries: [],
	older: null
});

export const NO_CHECKS: ChecksShown = { changes: [], pass: null, lines: [] };
