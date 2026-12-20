import { describe, expect, it } from 'vitest';
import { currentPrompt, type ScoredModel } from './scores.ts';
import { CLAUDE_EFFORT, CLAUDE_MODEL, chooseMediator, type ChooseInput } from './choose.ts';

const team = { provider: 'anthropic', key: 'team-key' };
const passed: ScoredModel = {
	company: 'anthropic',
	model: 'claude-sonnet-5-5',
	caught: 0.97,
	correct: 0.93,
	failed: 0,
	cases: 60,
	date: '2027-01-05',
	set: 'holdout',
	effort: 'medium',
	runs: 3,
	prompt: currentPrompt()
};
const claude = (key: string, paidBy: 'team' | 'owner') => ({
	kind: 'claude',
	key,
	paidBy,
	model: paidBy === 'team' ? passed.model : CLAUDE_MODEL,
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
		'unset, hosted, team key for an offered model',
		{ hosted: true, teamKey: team, ownerKey: 'o', offered: [passed] },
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
		'claude, laptop, team key for an offered model',
		{ setting: 'claude', hosted: false, teamKey: team, offered: [passed] },
		claude('team-key', 'team')
	],
	[
		'claude, laptop, owner key',
		{ setting: 'claude', hosted: false, ownerKey: 'o' },
		claude('o', 'owner')
	],
	['claude, laptop, no key', { setting: 'claude', hosted: false }, { kind: 'practice' }],
	[
		'claude, hosted, team key for an offered model, trimmed',
		{
			setting: 'claude',
			hosted: true,
			teamKey: { provider: 'anthropic', key: '  team-key\n' },
			offered: [passed]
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
	// With no model offered (scores.json lists none today), a team's key is never used (ADR-0040 rule 9).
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

	it('uses no team key while the checked-in scores offer no model', () => {
		expect(chooseMediator({ hosted: true, teamKey: team, ownerKey: 'o' })).toEqual(
			claude('o', 'owner')
		);
		expect(chooseMediator({ hosted: true, teamKey: team })).toEqual({ kind: 'off' });
	});

	it('runs a team key on the first offered model of its company, in file order', () => {
		const other = { ...passed, model: 'claude-haiku-5-5' };
		const elsewhere: ScoredModel = { ...passed, company: 'openai', model: 'gpt-x' };
		expect(
			chooseMediator({
				hosted: true,
				teamKey: team,
				ownerKey: 'o',
				offered: [elsewhere, other, passed]
			})
		).toMatchObject({ paidBy: 'team', model: 'claude-haiku-5-5' });
		// A company with no offered model has its key ignored, even when another company has one.
		expect(
			chooseMediator({
				hosted: true,
				teamKey: { provider: 'openai', key: 'x' },
				ownerKey: 'o',
				offered: [passed]
			})
		).toEqual(claude('o', 'owner'));
		// Kairan's own key never takes a team key's model.
		expect(chooseMediator({ hosted: true, ownerKey: 'o', offered: [passed] })).toMatchObject({
			paidBy: 'owner',
			model: CLAUDE_MODEL
		});
	});

	it('uses Opus 5.5 at medium effort', () => {
		expect(CLAUDE_MODEL).toBe('claude-opus-5-5');
		expect(CLAUDE_EFFORT).toBe('medium');
	});
});
