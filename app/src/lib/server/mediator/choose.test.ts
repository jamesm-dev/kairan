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
	company: 'anthropic',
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

describe('TSK-BEE698 a team’s OpenAI key (ADR-0043 rule 8)', () => {
	const theirs = { provider: 'openai', key: 'openai-test-key' };
	const gpt: ScoredModel = { ...passed, company: 'openai', model: 'gpt-6.2-sol' };

	it('runs the first offered OpenAI model, in file order, as OpenAI’s', () => {
		const second: ScoredModel = { ...gpt, model: 'gpt-6-luna' };
		expect(
			chooseMediator({
				hosted: true,
				teamKey: theirs,
				ownerKey: 'o',
				offered: [passed, gpt, second]
			})
		).toEqual({
			kind: 'claude',
			key: 'openai-test-key',
			paidBy: 'team',
			company: 'openai',
			model: 'gpt-6.2-sol',
			effort: CLAUDE_EFFORT
		});
	});

	it('is never used while no OpenAI model is offered, whatever Claude’s models did', () => {
		expect(
			chooseMediator({ hosted: true, teamKey: theirs, ownerKey: 'o', offered: [passed] })
		).toEqual(claude('o', 'owner'));
		expect(chooseMediator({ hosted: true, teamKey: theirs, offered: [passed] })).toEqual({
			kind: 'off'
		});
	});

	it('does not run a Claude key on an OpenAI model, or the other way round', () => {
		expect(chooseMediator({ hosted: true, teamKey: team, ownerKey: 'o', offered: [gpt] })).toEqual(
			claude('o', 'owner')
		);
	});

	it('leaves Kairan’s own key on Claude’s model, even where an OpenAI model is offered', () => {
		expect(chooseMediator({ hosted: true, ownerKey: 'o', offered: [gpt] })).toMatchObject({
			paidBy: 'owner',
			company: 'anthropic',
			model: CLAUDE_MODEL
		});
	});

	it('runs on a laptop only where the setting lets a paid check run', () => {
		expect(chooseMediator({ hosted: false, teamKey: theirs, offered: [gpt] })).toEqual({
			kind: 'practice'
		});
		expect(
			chooseMediator({ setting: 'claude', hosted: false, teamKey: theirs, offered: [gpt] })
		).toMatchObject({ company: 'openai', model: 'gpt-6.2-sol' });
	});
});
