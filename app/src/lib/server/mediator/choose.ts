/**
 * Which checker runs (ADR-0031). Pure: the settings come in as arguments, nothing is read
 * from the environment here. On a laptop the free practice checker is the default, and a key left in
 * `app/.env` for the evals never switches paid checks on.
 */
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

export function chooseMediator({ setting, hosted, teamKey, ownerKey }: ChooseInput): Chosen {
	if (setting === 'off') return { kind: 'off' };
	if (setting === 'practice') return { kind: 'practice' };
	if (setting === undefined && !hosted) return { kind: 'practice' };

	// Only Anthropic has an adapter today; a key from any other company is ignored.
	if (teamKey && teamKey.provider === 'anthropic' && teamKey.key.trim() !== '') {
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
