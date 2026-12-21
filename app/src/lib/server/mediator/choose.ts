/**
 * Which checker runs (ADR-0031, amended by ADR-0040 rule 9). Pure: the settings come in as arguments, nothing is
 * read from the environment here. On a laptop the free practice checker is the default, and a key left in
 * `app/.env` for the evals never switches paid checks on.
 */
import { modelFor, offeredModels, type ScoredModel } from './scores.ts';

export const CLAUDE_MODEL = 'claude-opus-5-5';
export const CLAUDE_EFFORT = 'medium' as const;

export type MediatorSetting = 'off' | 'practice' | 'claude';

export type ChooseInput = {
	/** The `MEDIATOR` setting, if any. */
	setting?: MediatorSetting | undefined;
	/** True once published; false on a computer or in a test. */
	hosted: boolean;
	/** The key the team saved in its settings. */
	teamKey?: { provider: string; key: string } | null;
	/**
	 * The models whose scores met the bar (`offeredModels()`, from `evals/mediator/scores.json`), which is where
	 * a team's key is used: only for the first of its company's, and never when there is none. Tests pass it.
	 */
	offered?: ScoredModel[];
	/** `ANTHROPIC_API_KEY`, the owner's own. */
	ownerKey?: string | undefined;
};

export type Chosen =
	| { kind: 'off' }
	| { kind: 'practice' }
	| {
			kind: 'claude';
			key: string;
			paidBy: 'team' | 'owner';
			/**
			 * Whose model runs: Anthropic's through `claudeMediator`, or OpenAI's through `openaiMediator` (ADR-0043).
			 * Kairan's own key is always Anthropic's. The kind stays `claude`: it means a paid model, and the stored
			 * `checker` value is unchanged.
			 */
			company: 'anthropic' | 'openai';
			/** Kairan's own key runs CLAUDE_MODEL; a team's key runs the model its scores offer. */
			model: string;
			effort: typeof CLAUDE_EFFORT;
	  };

/** Whether a team's saved key is looked at at all: the same settings that let a paid check run. */
export const usesTeamKey = (setting: MediatorSetting | undefined, hosted: boolean) =>
	setting === 'claude' || (setting === undefined && hosted);

export function chooseMediator({
	setting,
	hosted,
	teamKey,
	ownerKey,
	offered = offeredModels()
}: ChooseInput): Chosen {
	if (setting === 'off') return { kind: 'off' };
	if (setting === 'practice') return { kind: 'practice' };
	if (setting === undefined && !hosted) return { kind: 'practice' };

	// Anthropic and OpenAI have an adapter, and a team's key is used only for a model that met the bar: with none
	// offered for its company, a saved key is never used. A key from any other company is ignored.
	const model = teamKey ? modelFor(teamKey.provider, offered) : null;
	if (
		teamKey &&
		model &&
		(teamKey.provider === 'anthropic' || teamKey.provider === 'openai') &&
		teamKey.key.trim() !== ''
	) {
		return {
			kind: 'claude',
			key: teamKey.key.trim(),
			paidBy: 'team',
			company: teamKey.provider,
			model,
			effort: CLAUDE_EFFORT
		};
	}
	if (ownerKey && ownerKey.trim() !== '') {
		return {
			kind: 'claude',
			key: ownerKey.trim(),
			paidBy: 'owner',
			company: 'anthropic',
			model: CLAUDE_MODEL,
			effort: CLAUDE_EFFORT
		};
	}
	return hosted ? { kind: 'off' } : { kind: 'practice' };
}
