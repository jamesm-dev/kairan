/**
 * What a notice is, in rules only (no database, no clock): the kinds, which one wins when several fit,
 * which entry tells whom, and the plain words for each. `server/notices/write.ts` applies the rules.
 */

/**
 * From the strongest to the weakest: when one call tells a person several things, the strongest that fits wins,
 * except where `winner` lets a warning about their own draft speak instead.
 */
export const KINDS = [
	'needs_answer',
	// The document's owner is asked to sign a change off (ADR-0037).
	'owner_decision',
	'clash_with_yours',
	'objected_to_yours',
	'returned_to_you',
	// A section past its freshness window, and you are the one asked to confirm it (ADR-0038).
	'fresh_check',
	// An objection was overridden (ADR-0037).
	'overridden',
	// An owner's edit also changes steps: the more particular word wins.
	'owner_edit',
	'official',
	// Something official touched a step your private draft changes (ADR-0038).
	'draft_overtaken',
	'submitted',
	'answered',
	'clash',
	'document',
	'update'
] as const;

export type NoticeKind = (typeof KINDS)[number];

/**
 * The kinds that need the person: a round asking them, the owner's decision, a clash with their change, an
 * objection, a return, a freshness check.
 */
export const NEEDS_YOU: readonly NoticeKind[] = [
	'needs_answer',
	'owner_decision',
	'clash_with_yours',
	'objected_to_yours',
	'returned_to_you',
	'fresh_check'
];

/** The kinds that always come live, whatever the person chose. */
export const ALWAYS_LIVE: readonly NoticeKind[] = [
	'needs_answer',
	'owner_decision',
	'clash_with_yours'
];

export const isKind = (value: unknown): value is NoticeKind =>
	typeof value === 'string' && (KINDS as readonly string[]).includes(value);

export const needsYou = (kind: NoticeKind): boolean => NEEDS_YOU.includes(kind);

/** Whether the person may move this kind to the daily summary. */
export const canBeDaily = (kind: NoticeKind): boolean => !ALWAYS_LIVE.includes(kind);

/** Whether the person may switch emails for this kind off: "needs your answer" and the owner's decision always email. */
export const canSkipEmail = (kind: NoticeKind): boolean =>
	kind !== 'needs_answer' && kind !== 'owner_decision';

/**
 * What a person is told when several things fit: the strongest kind, except that a warning about their own
 * draft is the more particular word and wins over the plain "the document changed" kinds (ADR-0038 rule 12).
 */
export function winner(kinds: Iterable<NoticeKind>): NoticeKind | null {
	const all = [...kinds];
	const best = strongest(all);
	return all.includes('draft_overtaken') && (best === 'official' || best === 'owner_edit')
		? 'draft_overtaken'
		: best;
}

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
	| 'overlap'
	/** Who decides for the document's owner now: the named owner while they can read it, else the team owner (ADR-0037). */
	| 'effective_owner'
	/** An overridden objection: the change's author, everyone asked in its round, and the document's owner. */
	| 'override_told'
	/** The person a freshness check was asked of, from the ask written with the entry. */
	| 'fresh_asked'
	/** People whose private draft changes one of the steps the entry is about, by `draft.touched` only (ADR-0038). */
	| 'drafters';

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
				{ to: 'overlap', kind: 'clash_with_yours' },
				{ to: 'drafters', kind: 'draft_overtaken' }
			];
		// Revised after its round went out, it asks everyone again, with a new time to answer.
		case 'change.revised':
			return [
				{ to: 'readers', kind: 'submitted' },
				{ to: 'asked', kind: 'needs_answer' },
				{ to: 'overlap', kind: 'clash_with_yours' },
				{ to: 'drafters', kind: 'draft_overtaken' }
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
			return [
				{ to: 'readers', kind: 'official', includeActor: entry.submissionId !== null },
				{ to: 'drafters', kind: 'draft_overtaken' }
			];
		// Kairan's own note that an agreed change waits for the owner: the one who decides is asked.
		case 'change.owner_asked':
			return [{ to: 'effective_owner', kind: 'owner_decision' }];
		// The change's author hears the owner agreed; what that made of the document is told by the entries
		// it writes (official, or back), which are stronger.
		case 'change.owner_approved':
			return [{ to: 'author', kind: 'update' }];
		case 'change.owner_rejected':
			return [{ to: 'author', kind: 'returned_to_you' }];
		case 'change.overridden':
			return [{ to: 'override_told', kind: 'overridden' }];
		// Written with its change (told as it is sent in) or with the official step: that tells everyone.
		case 'line.reopened':
			return [];
		case 'section.freshness_asked':
			return [{ to: 'fresh_asked', kind: 'fresh_check' }];
		// No words changed, and the asked person's notice stops waiting by itself: nobody is told.
		case 'section.confirmed':
			return [];
		case 'document.owner_set':
		case 'document.sign_off':
		case 'document.freshness':
			return [{ to: 'readers', kind: 'document' }];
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
		case 'owner_decision':
			return 'A change waits for your sign-off';
		case 'clash_with_yours':
			return 'A clash with your change';
		case 'objected_to_yours':
			return 'Someone objected to your change';
		case 'returned_to_you':
			return 'Your change came back';
		case 'fresh_check':
			return 'A section needs checking';
		case 'overridden':
			return 'An objection was overridden';
		case 'official':
			return 'The document changed';
		case 'draft_overtaken':
			return 'A change touches your draft';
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

/** Where a notice of this kind is best opened, if not on the document itself: null for the document page. */
export function noticePath(kind: NoticeKind, documentId: string): string | null {
	return kind === 'fresh_check' ? `/documents/${documentId}/fresh` : null;
}

/** One line: who did it (and through which key), then what, with no document text. */
export function noticeLine(kind: NoticeKind, who: string, agentName?: string | null): string {
	const by = agentName ? `${who}, through the key "${agentName}"` : who;
	return `${by}: ${noticeTitle(kind).toLowerCase()}`;
}
