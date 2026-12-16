/**
 * The rules of agreeing to a change (ADR-0006, ADR-0018, ADR-0019): pure, over times and answers that
 * are passed in, with no clock and no database. Outside `server/` because the pages say the same rules
 * in words.
 */
export type Answer = 'agree' | 'object';

/** How often a round may go out: at most one in this many hours. 0: each change goes out at once. */
export const ROUND_EVERY = [
	{ hours: 0, label: 'At once', words: 'each change goes out at once' },
	{ hours: 24, label: 'Once a day', words: 'changes go out at most once a day' },
	{ hours: 72, label: 'Every 3 days', words: 'changes go out at most every 3 days' },
	{ hours: 168, label: 'Once a week', words: 'changes go out at most once a week' }
] as const;

/** How long people have to answer. */
export const ANSWER_WITHIN = [
	{ hours: 24, label: '24 hours' },
	{ hours: 48, label: '48 hours' },
	{ hours: 72, label: '3 days' },
	{ hours: 168, label: '1 week' }
] as const;

export const roundEveryWords = (hours: number) =>
	ROUND_EVERY.find((r) => r.hours === hours)?.words ?? `changes go out every ${hours} hours`;
export const answerWithinWords = (hours: number) =>
	ANSWER_WITHIN.find((a) => a.hours === hours)?.label ?? `${hours} hours`;

const HOUR = 60 * 60 * 1000;

/**
 * When a change that waits for a round goes out (ADR-0019 rule 1): at once on a document where none
 * went out in the last `everyHours`, else when that time is up, together with the others waiting.
 */
export function goesOutAt(lastOut: Date | null, everyHours: number, submittedAt: Date): Date {
	if (!lastOut) return submittedAt;
	const next = lastOut.getTime() + everyHours * HOUR;
	return next > submittedAt.getTime() ? new Date(next) : submittedAt;
}

export const deadlineOf = (outAt: Date, answerHours: number) =>
	new Date(outAt.getTime() + answerHours * HOUR);

export type Standing = {
	/** The author's own agreement included, when they count (ADR-0006 rule 2). */
	agree: number;
	object: number;
	silent: number;
	/** Everyone who counts. */
	total: number;
	/** How many objections send it back: more than half of `total` (ADR-0006 rule 4: half is not enough). */
	toSendBack: number;
};

/** Where a change stands. `authorCounts`: its author may approve here too, so they count as agreeing. */
export function standing(answers: (Answer | null)[], authorCounts: boolean): Standing {
	const count = (answer: Answer | null) => answers.filter((a) => a === answer).length;
	const own = authorCounts ? 1 : 0;
	const total = answers.length + own;
	return {
		agree: count('agree') + own,
		object: count('object'),
		silent: count(null),
		total,
		toSendBack: Math.floor(total / 2) + 1
	};
}

/**
 * What becomes of a change that went out: still open, agreed, or sent back. It closes at its deadline,
 * or as soon as everyone asked has answered (ADR-0006 rule 3). Silence counts as agreeing.
 */
export function outcome(
	{
		deadline,
		answers,
		authorCounts
	}: { deadline: Date; answers: (Answer | null)[]; authorCounts: boolean },
	now: Date
): 'open' | 'agreed' | 'back' {
	const at = standing(answers, authorCounts);
	if (now.getTime() < deadline.getTime() && at.silent > 0) return 'open';
	return at.object >= at.toSendBack ? 'back' : 'agreed';
}
