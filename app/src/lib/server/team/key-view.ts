/**
 * What a team owner is shown about the team's key (ADR-0040 rules 9 and 10): the models a key may be used for with
 * their scores, the model this team's key would run, and whether the key is failing. Pure: the scores file and the
 * key's status come in, so a test can try a populated file and a seeded failure.
 */
import { providerOf } from '#lib/ai-providers.ts';
import { modelFor, offeredFrom } from '../mediator/scores.ts';
import type { KeyStatus } from './key.ts';

export type OfferedRow = {
	model: string;
	company: string;
	caught: number;
	correct: number;
	cases: number;
	date: string;
};

export function keyView(
	scores: unknown,
	status: KeyStatus,
	/** Whether this site can run a team's key at all: the settings let it (`usesTeamKey`) and a secret opens it. */
	teamKeys = true
): {
	offered: OfferedRow[];
	/** False: a saved key is kept but nothing here uses it (a laptop, MEDIATOR=practice, no secret). */
	here: boolean;
	/** The model offered for the saved key's company, whether or not this site runs it. */
	offeredFor: string | null;
	/** The model the saved key runs, or null: none offered for its company, no key, or this site does not run team keys. */
	runs: string | null;
	/** The failure to show, with when, or null while the key works. */
	failing: { failure: NonNullable<NonNullable<KeyStatus>['failure']>; at: Date } | null;
} {
	const offered = offeredFrom(scores);
	return {
		offered: offered.map((m) => ({
			model: m.model,
			company: providerOf(m.company)?.name ?? m.company,
			caught: m.caught,
			correct: m.correct,
			cases: m.cases,
			date: m.date
		})),
		here: teamKeys,
		offeredFor: status ? modelFor(status.provider, offered) : null,
		runs: status && teamKeys ? modelFor(status.provider, offered) : null,
		failing:
			status?.failure && status.failedAt ? { failure: status.failure, at: status.failedAt } : null
	};
}
