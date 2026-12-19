/**
 * What a notice is, in rules only (no database, no clock): the kinds, which one wins when several fit,
 * which entry tells whom, and the plain words for each. `server/notices/write.ts` applies the rules.
 */

/** From the strongest to the weakest: when one call tells a person several things, the first that fits wins. */
export const KINDS = [
	'needs_answer',
	'clash_with_yours',
	'objected_to_yours',
	'returned_to_you',
	// An owner's edit also changes steps: the more particular word wins.
	'owner_edit',
	'official',
	'submitted',
	'answered',
	'clash',
	'document',
	'update'
] as const;

export type NoticeKind = (typeof KINDS)[number];

/** The kinds that need the person: a round asking them, a clash with their change, an objection, a return. */
export const NEEDS_YOU: readonly NoticeKind[] = [
	'needs_answer',
	'clash_with_yours',
	'objected_to_yours',
	'returned_to_you'
];

/** The kinds that always come live, whatever the person chose. */
export const ALWAYS_LIVE: readonly NoticeKind[] = ['needs_answer', 'clash_with_yours'];

export const isKind = (value: unknown): value is NoticeKind =>
	typeof value === 'string' && (KINDS as readonly string[]).includes(value);

export const needsYou = (kind: NoticeKind): boolean => NEEDS_YOU.includes(kind);

/** Whether the person may move this kind to the daily summary. */
export const canBeDaily = (kind: NoticeKind): boolean => !ALWAYS_LIVE.includes(kind);

/** Whether the person may switch emails for this kind off: "needs your answer" always emails. */
export const canSkipEmail = (kind: NoticeKind): boolean => kind !== 'needs_answer';

/** The strongest of these kinds, or null for none. */
export function strongest(kinds: Iterable<NoticeKind>): NoticeKind | null {
	let best: NoticeKind | null = null;
	for (const kind of kinds)
		if (best === null || KINDS.indexOf(kind) < KINDS.indexOf(best)) best = kind;
	return best;
}

/** Who an entry tells, before the actor and the people who cannot read the document are taken out. */
export type Audience =
	/** Everyone who can read the document. */
	| 'readers'
	/** The author of the change the entry is about. */
	| 'author'
	/** The people a round or a clash asked: worked out from what was written with the entry. */
	| 'asked'
	/** The authors of other waiting changes that touch the same steps. */
	| 'overlap';

export type Rule = {
	to: Audience;
	kind: NoticeKind;
	/** Tell the actor too: their own change became official, or came back. */
	includeActor?: boolean;
	/** The kind instead when the change the entry is about has gone back to its author. */
	ifBack?: NoticeKind;
};

/** The part of an entry the rules look at. */
export type EntryFacts = { type: string; after: string | null; submissionId: string | null };

/**
 * Whom an entry tells, and of what. An entry about nobody (a change to a team) tells nobody; the caller
 * leaves those out. Anything new that others can see falls into `update`, so a new kind of entry is told
 * live without a rule being written first.
 */
export function rulesFor(entry: EntryFacts): Rule[] {
	const { type } = entry;
	switch (type) {
		case 'change.submitted':
			return [
				{ to: 'readers', kind: 'submitted' },
				{ to: 'overlap', kind: 'clash_with_yours' }
			];
		// Revised after its round went out, it asks everyone again, with a new time to answer.
		case 'change.revised':
			return [
				{ to: 'readers', kind: 'submitted' },
				{ to: 'asked', kind: 'needs_answer' },
				{ to: 'overlap', kind: 'clash_with_yours' }
			];
		case 'change.out':
			// The others were told when it was sent in.
			return [{ to: 'asked', kind: 'needs_answer', includeActor: true }];
		case 'change.held':
			return [
				{ to: 'author', kind: 'clash_with_yours', includeActor: true },
				{ to: 'readers', kind: 'update' }
			];
		case 'change.answered':
			return [
				{ to: 'author', kind: entry.after === 'object' ? 'objected_to_yours' : 'answered' },
				{ to: 'readers', kind: 'answered' }
			];
		// Said in the same call as the outcome, which tells the same people more.
		case 'change.silent':
		case 'change.left_out':
			return [];
		case 'change.agreed':
			return [{ to: 'readers', kind: 'official', includeActor: true }];
		case 'change.back':
			return [
				{ to: 'author', kind: 'returned_to_you', includeActor: true },
				{ to: 'readers', kind: 'update' }
			];
		case 'change.taken_back':
			return [{ to: 'readers', kind: 'update' }];
		case 'section.added':
		case 'section.edited':
		case 'section.moved':
		case 'section.removed':
			// The steps of an agreed change are told with it, its author too.
			return [{ to: 'readers', kind: 'official', includeActor: entry.submissionId !== null }];
		case 'document.owner_edited':
			return [{ to: 'readers', kind: 'owner_edit' }];
		// The checker's results go to the author only.
		case 'change.checked':
			return [{ to: 'author', kind: 'update' }];
		case 'clash.found':
			return [{ to: 'author', kind: 'clash' }];
		case 'clash.asked':
			return [{ to: 'asked', kind: 'clash_with_yours', includeActor: true }];
		case 'clash.combine_asked':
			return [];
		case 'clash.dropped':
		case 'clash.not_a_clash':
		case 'clash.settled':
			// How a clash ended, for the author of the change it was about: back with them (theirs to act on), or only news: it asks nothing of them.
			return [
				{ to: 'author', kind: 'clash', ifBack: 'returned_to_you' },
				{ to: 'readers', kind: 'clash' }
			];
		case 'clash.kept':
		case 'clash.accepted':
		case 'clash.combined':
			return [{ to: 'readers', kind: 'clash' }];
		case 'suggestion.offered':
			return [{ to: 'author', kind: 'update' }];
		// What the author does with advice is their own business.
		case 'suggestion.taken':
		case 'suggestion.ignored':
			return [];
		default:
			if (type.startsWith('document.')) return [{ to: 'readers', kind: 'document' }];
			return [{ to: 'readers', kind: 'update' }];
	}
}

/** What happened, in plain words, as a heading. */
export function noticeTitle(kind: NoticeKind): string {
	switch (kind) {
		case 'needs_answer':
			return 'Needs your answer';
		case 'clash_with_yours':
			return 'A clash with your change';
		case 'objected_to_yours':
			return 'Someone objected to your change';
		case 'returned_to_you':
			return 'Your change came back';
		case 'official':
			return 'The document changed';
		case 'owner_edit':
			return 'The team owner edited the document';
		case 'submitted':
			return 'A change was sent in';
		case 'answered':
			return 'A change was answered';
		case 'clash':
			return 'A clash was looked at';
		case 'document':
			return 'The document was updated';
		case 'update':
			return 'Something happened';
	}
}

/** One line: who did it (and through which key), then what, with no document text. */
export function noticeLine(kind: NoticeKind, who: string, agentName?: string | null): string {
	const by = agentName ? `${who}, through the key "${agentName}"` : who;
	return `${by}: ${noticeTitle(kind).toLowerCase()}`;
}
