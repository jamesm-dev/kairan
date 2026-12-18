/**
 * Which checker runs (ADR-0031). Pure: the settings come in as arguments, nothing is read
 * from the environment here. On a laptop the free practice checker is the default, and a key left in
 * `app/.env` for the evals never switches paid checks on.
 */
export const CLAUDE_MODEL = 'claude-opus-5-5';
export const CLAUDE_EFFORT = 'medium' as const;

/**
 * A team's own key is used only once a model from its company has passed the clash test (ADR-0022 rule 5,
 * and what the Account page tells team owners). The decision record that closes the Clash Judgement Spike
 * (TSK-2D03F5) says so; until it records a pass, this stays false and only Kairan's own key runs Claude.
 */
export const TEAM_KEYS_ALLOWED = false;

export type MediatorSetting = 'off' | 'practice' | 'claude';

export type ChooseInput = {
	/** The `MEDIATOR` setting, if any. */
	setting?: MediatorSetting | undefined;
	/** True once published; false on a computer or in a test. */
	hosted: boolean;
	/** The key the team saved in its settings. */
	teamKey?: { provider: string; key: string } | null;
	/** Whether a team's key may be used yet. Defaults to `TEAM_KEYS_ALLOWED`; tests pass it. */
	teamKeysAllowed?: boolean;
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
			model: typeof CLAUDE_MODEL;
			effort: typeof CLAUDE_EFFORT;
	  };

export function chooseMediator({
	setting,
	hosted,
	teamKey,
	ownerKey,
	teamKeysAllowed = TEAM_KEYS_ALLOWED
}: ChooseInput): Chosen {
	if (setting === 'off') return { kind: 'off' };
	if (setting === 'practice') return { kind: 'practice' };
	if (setting === undefined && !hosted) return { kind: 'practice' };

	// Only Anthropic has an adapter today; a key from any other company is ignored, and every team key
	// waits for the clash test.
	if (teamKeysAllowed && teamKey && teamKey.provider === 'anthropic' && teamKey.key.trim() !== '') {
		return claude(teamKey.key.trim(), 'team');
	}
	if (ownerKey && ownerKey.trim() !== '') return claude(ownerKey.trim(), 'owner');
	return hosted ? { kind: 'off' } : { kind: 'practice' };
}

const claude = (key: string, paidBy: 'team' | 'owner'): Chosen => ({
	kind: 'claude',
	key,
	paidBy,
	model: CLAUDE_MODEL,
	effort: CLAUDE_EFFORT
});
