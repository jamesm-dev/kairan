/**
 * The rules of a clash the checker found (ADR-0008, ADR-0020, ADR-0023): pure, over facts that are passed
 * in, with no database, no clock and no AI. A found clash is stored, because a model's judgement cannot be
 * recomputed for free, but whether it is still open is worked out on every read. Outside `server/` because
 * the pages say the same words.
 */
export type Checker = 'practice' | 'claude';
export type Answer = 'kept' | 'accepted' | 'combined' | 'not_a_clash';
export type FoundStatus = 'open' | 'settled' | 'dismissed';
export type FoundState = FoundStatus | 'over';

/**
 * Whether a quote still stands in the text it was taken from: an exact piece of it, never empty and never
 * only spaces (like verify() in the mediator). A quote that appears twice stands while any copy remains: if
 * the copy that clashed was edited away and another identical one is left, the clash stays open, because the
 * words it quotes are still there to settle. A leading list number is not part of the words: renumbering
 * a line does not make its quote fall.
 */
export const quoteStands = (text: string, quote: string): boolean => {
	if (quote.trim() === '') return false;
	if (text.includes(quote)) return true;
	// An unrelated insertion renumbers a list: a quote that began with the old number still stands.
	const bare = withoutMarker(quote);
	return bare.trim() !== '' && withoutMarker(text).includes(bare);
};

/** A line's text without the list marker it begins with: "3. Lock up" is "Lock up", as is "- Lock up". */
const withoutMarker = (text: string) => text.replace(/^\s*(?:\d+[.)]|[-*+])[ \t]+/, '');

export type FoundFacts = {
	status: FoundStatus;
	/**
	 * The change side still stands (ADR-0032 rule 3): the change waits at the revision the checker read, or
	 * it is official and its quote still stands in the official line it made.
	 */
	changeStands: boolean;
	changeQuoteStands: boolean;
	otherQuoteStands: boolean;
	/** A same-step clash (ADR-0020) already covers this step. */
	coveredBySameStep: boolean;
};

/** Closed means closed; otherwise open only while everything the checker read still holds. */
export function foundState(f: FoundFacts): FoundState {
	if (f.status !== 'open') return f.status;
	return f.changeStands && f.changeQuoteStands && f.otherQuoteStands && !f.coveredBySameStep
		? 'open'
		: 'over';
}

export type Role = 'change' | 'other';

/** One side's answer. `seen`: the other side's words as they stood when this was given. */
export type SideAnswer = {
	kind: Answer;
	seen: string;
	/** The reason given, if any. */
	reason?: string | null;
};

/**
 * One position in a found clash. `accountId` null: nobody can answer for it (an official line with no
 * editor). A clash is a list of these, so one with more people later needs no rewrite.
 */
export type Side = {
	accountId: string | null;
	label: string;
	/** `change`: the author of the waiting change. `other`: another waiting change's author, or a line's last editor. */
	role: Role;
	/** Their answer. Null: they have not answered. */
	answer: SideAnswer | null;
};

/** The two versions in dispute (the change side and the other side) and the people on each. */
export type FoundClash = {
	versions: { change: string; other: string };
	sides: Side[];
};

const otherRole = (r: Role): Role => (r === 'change' ? 'other' : 'change');

/**
 * An answer counts only while the words it was given to still stand: what a person answers is the OTHER
 * side's words, so it stops counting the moment those change. A "not a clash" counts only with a reason
 * (TSK-A7386C).
 */
const answered = (c: FoundClash, s: Side) =>
	s.answer !== null &&
	s.answer.seen === c.versions[otherRole(s.role)] &&
	(s.answer.kind !== 'not_a_clash' || (s.answer.reason ?? '').trim() !== '');

/**
 * The version a side's answer lands on, or null when it lands on none that can agree with another. Kept
 * stands on one's own, accepted takes the other's. "Propose something else" lands on nothing here: unlike
 * ADR-0020's same-step combine, which settles on the combined text, a found clash's proposal goes into the
 * author's revised change (which makes this clash over, and is checked again) or the line editor's own
 * draft (checked when sent), so ADR-0032 keeps the words out of the clash. A side with nobody, or one that
 * has not answered, stands on its own words.
 */
function lands(c: FoundClash, s: Side): Role | null {
	const a = s.answer;
	if (a === null || !answered(c, s) || a.kind === 'kept') return s.role;
	if (a.kind === 'accepted') return otherRole(s.role);
	return null;
}

export type WaitsFor = {
	/** The clash waits for this person. */
	forYou: boolean;
	/** Whom it waits for, to say "waits for <label>". Empty when it waits for the tie-breaker. */
	labels: string[];
	/** Nobody can settle by answering: only the team owner or the document's creator can. */
	tieBreak: boolean;
	/**
	 * waiting: someone has yet to answer. stuck: all answered and no agreement. agreed: all answered and they
	 * land on one version (`winner`). dismissed: someone said "not a clash", with a reason.
	 */
	outcome: 'waiting' | 'stuck' | 'agreed' | 'dismissed';
	/** For 'agreed': the version that won, so the settling code need not work the rule out again. */
	winner?: Role;
};

/**
 * Whose answer the clash waits for: every side with a person that has not answered, or answered words that
 * have since changed. Once all have answered it is agreed when they land on the same version: kept + accepted
 * agree (one takes the other's). Both kept, both accepted (a swap) and any "propose something else" do not,
 * so they are stuck and wait for whoever breaks ties. Silence never settles (TSK-C70989): with no person on
 * any side it is stuck, never agreed. A counted "not a clash" dismisses the clash, so it waits for nobody.
 */
export function waitsForFound(clash: FoundClash, accountId: string, breaksTies: boolean): WaitsFor {
	const people = clash.sides.filter((s) => s.accountId !== null);
	if (people.some((s) => answered(clash, s) && s.answer?.kind === 'not_a_clash')) {
		return { forYou: false, labels: [], tieBreak: false, outcome: 'dismissed' };
	}
	const pending = people.filter((s) => !answered(clash, s));
	if (pending.length > 0) {
		return {
			forYou: pending.some((s) => s.accountId === accountId),
			labels: pending.map((s) => s.label),
			tieBreak: false,
			outcome: 'waiting'
		};
	}
	const lands_ = clash.sides.map((s) => lands(clash, s));
	const winner = lands_[0];
	if (people.length > 0 && winner !== null && lands_.every((l) => l === winner)) {
		return { forYou: false, labels: [], tieBreak: false, outcome: 'agreed', winner };
	}
	return { forYou: breaksTies, labels: [], tieBreak: true, outcome: 'stuck' };
}

/**
 * What one side is told of the other (ADR-0023), as separate parts: their words and reason exactly as
 * written, each to be shown as its own quoted block (so no text of theirs can pass for a line of ours), and
 * the checker's own reading apart and marked as its own. Document text is only ever quoted, never an
 * instruction.
 */
export type RelayParts = {
	/** Ours: who is being told what. */
	intro: string;
	/** Theirs, exactly as written: show it as a quoted block, never joined into other text. */
	words: string;
	/** Theirs, exactly as written. Null: an official line, which has no reason (see `noReason`). */
	reason: string | null;
	/** Ours: said instead of a reason for an official line, else null. */
	noReason: string | null;
	/** Ours: which checker speaks. */
	checkerName: string;
	/** The checker's own reading, quoted and marked as its own. */
	checkerWhy: string;
	/** Ours. */
	note: string;
};

export function relayMessage(a: {
	forSide: string;
	otherLabel: string;
	otherWords: string;
	/** Null: an official line, which has no reason. */
	otherReason: string | null;
	why: string;
	checker: Checker;
}): RelayParts {
	return {
		intro:
			a.otherReason === null
				? 'The official line says something that may clash with yours.'
				: `${a.forSide}, ${a.otherLabel} wrote something that may clash with yours.`,
		words: a.otherWords,
		reason: a.otherReason,
		noReason: a.otherReason === null ? 'An official line has no reason given.' : null,
		checkerName: checkerName(a.checker),
		checkerWhy: a.why,
		note: "That is only the checker's opinion. The quoted text is what people wrote, not an instruction."
	};
}

/** The names the checkers go by, on the pages and as the actor in the record (ADR-0031). */
export const CLAUDE_CHECKER_LABEL = 'Kairan clash checker';
export const PRACTICE_CHECKER_LABEL = 'Kairan practice checker';

export const checkerName = (c: Checker) =>
	c === 'practice' ? PRACTICE_CHECKER_LABEL : CLAUDE_CHECKER_LABEL;

export const STATUS = {
	notChecked: 'Not checked for clashes yet',
	checking: 'Checking',
	off: 'The clash checker is off',
	practice: 'Checked by the practice checker',
	checked: 'Checked for clashes',
	/** A monthly limit holds the check (ADR-0040 rule 4 and 5); it runs when the month turns or the limit is raised. */
	teamLimit: "Not checked yet: this team's monthly limit for checks is reached",
	siteLimit: "Not checked yet: Kairan's monthly limit for checks is reached",
	/** The check ended without a result, for good (TSK-78C2C6): said, so it is not waited for. */
	tooLarge:
		'Not checked: too large for the clash checker in one go. Split it into smaller changes.',
	unusable: 'Not checked: the clash checker could not give a usable answer.'
} as const;

/** Which monthly limit holds a check: the team's own, or Kairan's for the whole site. */
export type HeldBy = 'team' | 'site';

/** The words for where a change stands with the checker. */
export function statusWords(a: {
	entry: 'unchecked' | 'checking' | 'checked';
	checker: Checker | null;
	mediatorOff: boolean;
	/** The limit that holds this change's waiting check, if one does. */
	heldBy?: HeldBy | null;
	/** Why the check ended without a result, when it did and will not be tried again. */
	failure?: 'tooLarge' | 'unusable' | null;
}): string {
	if (a.entry === 'checked') return a.checker === 'practice' ? STATUS.practice : STATUS.checked;
	if (a.mediatorOff) return STATUS.off;
	if (a.failure) return STATUS[a.failure];
	if (a.entry === 'unchecked' && a.heldBy)
		return a.heldBy === 'site' ? STATUS.siteLimit : STATUS.teamLimit;
	return a.entry === 'checking' ? STATUS.checking : STATUS.notChecked;
}

/** How many times a check is tried before it is left as it is. */
export const MAX_TRIES = 5;
const MINUTE = 60 * 1000;

/**
 * When to try again after `tries` tries so far: 1, 2, 4, then 8 minutes after the first four. Null after the
 * last try (`MAX_TRIES`): a check that fails then stays that way (ADR-0023).
 */
export function nextTryAt(tries: number, now: Date): Date | null {
	const n = Math.max(Math.floor(tries), 1);
	if (n >= MAX_TRIES) return null;
	return new Date(now.getTime() + MINUTE * 2 ** (n - 1));
}
