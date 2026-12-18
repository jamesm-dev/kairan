import { describe, expect, it } from 'vitest';
import {
	CLAUDE_EFFORT,
	CLAUDE_MODEL,
	TEAM_KEYS_ALLOWED,
	chooseMediator,
	type ChooseInput
} from './choose.ts';

const team = { provider: 'anthropic', key: 'team-key' };
const claude = (key: string, paidBy: 'team' | 'owner') => ({
	kind: 'claude',
	key,
	paidBy,
	model: CLAUDE_MODEL,
	effort: CLAUDE_EFFORT
});

const rows: [string, ChooseInput, unknown][] = [
	['off, laptop', { setting: 'off', hosted: false, teamKey: team, ownerKey: 'o' }, { kind: 'off' }],
	['off, hosted', { setting: 'off', hosted: true, teamKey: team, ownerKey: 'o' }, { kind: 'off' }],
	['practice, hosted', { setting: 'practice', hosted: true, ownerKey: 'o' }, { kind: 'practice' }],
	['practice, laptop', { setting: 'practice', hosted: false }, { kind: 'practice' }],
	['unset, laptop, no key', { hosted: false }, { kind: 'practice' }],
	['unset, laptop, owner key ignored', { hosted: false, ownerKey: 'o' }, { kind: 'practice' }],
	['unset, laptop, team key ignored', { hosted: false, teamKey: team }, { kind: 'practice' }],
	[
		'unset, hosted, team key once allowed',
		{ hosted: true, teamKey: team, ownerKey: 'o', teamKeysAllowed: true },
		claude('team-key', 'team')
	],
	['unset, hosted, owner key', { hosted: true, ownerKey: 'o' }, claude('o', 'owner')],
	['unset, hosted, no key', { hosted: true }, { kind: 'off' }],
	[
		'unset, hosted, other company falls to owner',
		{ hosted: true, teamKey: { provider: 'openai', key: 'x' }, ownerKey: 'o' },
		claude('o', 'owner')
	],
	[
		'unset, hosted, only other company',
		{ hosted: true, teamKey: { provider: 'openai', key: 'x' } },
		{ kind: 'off' }
	],
	[
		'claude, laptop, team key once allowed',
		{ setting: 'claude', hosted: false, teamKey: team, teamKeysAllowed: true },
		claude('team-key', 'team')
	],
	[
		'claude, laptop, owner key',
		{ setting: 'claude', hosted: false, ownerKey: 'o' },
		claude('o', 'owner')
	],
	['claude, laptop, no key', { setting: 'claude', hosted: false }, { kind: 'practice' }],
	[
		'claude, hosted, team key once allowed, trimmed',
		{
			setting: 'claude',
			hosted: true,
			teamKey: { provider: 'anthropic', key: '  team-key\n' },
			teamKeysAllowed: true
		},
		claude('team-key', 'team')
	],
	[
		'claude, hosted, owner key, trimmed',
		{ setting: 'claude', hosted: true, ownerKey: ' o ' },
		claude('o', 'owner')
	],
	['claude, hosted, no key', { setting: 'claude', hosted: true }, { kind: 'off' }],
	[
		'claude, hosted, empty key',
		{ setting: 'claude', hosted: true, ownerKey: ' ' },
		{ kind: 'off' }
	],
	// Until a model passes the clash test (ADR-0022 rule 5), a team's key is never used.
	[
		'unset, hosted, team key waits for the clash test',
		{ hosted: true, teamKey: team, ownerKey: 'o' },
		claude('o', 'owner')
	],
	['unset, hosted, only a team key: off', { hosted: true, teamKey: team }, { kind: 'off' }],
	[
		'claude, laptop, only a team key: practice',
		{ setting: 'claude', hosted: false, teamKey: team },
		{ kind: 'practice' }
	]
];

describe('chooseMediator', () => {
	it.each(rows)('%s', (_name, input, expected) => {
		expect(chooseMediator(input)).toEqual(expected);
	});

	it('uses no team key until a model passes the clash test', () => {
		expect(TEAM_KEYS_ALLOWED).toBe(false);
	});

	it('uses Opus 5.5 at medium effort', () => {
		expect(CLAUDE_MODEL).toBe('claude-opus-5-5');
		expect(CLAUDE_EFFORT).toBe('medium');
	});
});
