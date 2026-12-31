import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Change, CheckInput } from './mediator.ts';
import { isPractice, PRACTICE_MODEL, practiceMediator } from './practice.ts';

const change = (c: Partial<Change> & Pick<Change, 'id'>): Change => ({
	type: 'edit',
	sectionId: 's1',
	before: null,
	after: null,
	reason: '',
	...c
});
const input = (sections: string[], changes: Change[]): CheckInput => ({
	document: { title: 'T', sections: sections.map((text, i) => ({ id: `s${i + 1}`, text })) },
	changes
});
const run = (i: CheckInput) => practiceMediator().check(i);

describe('practice checker', () => {
	it('finds the day 1 against day 3 clash in dev-001, and labels both changes', async () => {
		const cases = JSON.parse(readFileSync('evals/mediator/cases/dev.json', 'utf8')) as {
			id: string;
			document: CheckInput['document'];
			changes: Change[];
		}[];
		const dev = cases.find((c) => c.id === 'dev-001')!;
		const result = await run({ document: dev.document, changes: dev.changes });
		expect(result.contradictions).toHaveLength(1);
		expect(result.contradictions[0]).toMatchObject({
			change: 'c1',
			other: 's2',
			changeQuote: 'day 3',
			otherQuote: 'day 1'
		});
		expect(result.labels).toEqual({ c1: 'contradiction', c2: 'addition' });
		expect(result).toMatchObject({
			model: PRACTICE_MODEL,
			tokensOut: 100,
			misquoted: 0
		});
		expect(result.tokensIn).toBeGreaterThan(0);
		expect(isPractice(result)).toBe(true);
	});

	const flagged: [string, string, string][] = [
		['Reply to the customer within 24 hours.', 'Reply to the customer within 48 hours.', 'number'],
		['Hold the weekly meeting on Monday.', 'Hold the weekly meeting on Friday.', 'weekday'],
		['Close the shop at 5pm.', 'Close the shop at 6pm.', 'time'],
		['Always lock the cash drawer.', 'Never lock the cash drawer.', 'polarity'],
		['Staff must wear gloves.', 'Staff must not wear gloves.', 'must'],
		[
			'Hold the weekly team meeting on Monday in the back office.',
			'Hold the weekly meeting on Friday with all kitchen staff.',
			'edit with other words'
		],
		[
			'Reply to customer emails within 24 hours.',
			'Customer emails get an answer within 48 hours.',
			'edit, reworded'
		],
		['Two approvers: get 2 approvals.', 'Two approvers: get 3 approvals.', 'count']
	];
	it.each(flagged)('flags %s against %s (%s)', async (a, b) => {
		const result = await run(input([a], [change({ id: 'c1', after: b, before: a })]));
		expect(result.contradictions).toHaveLength(1);
		expect(result.labels.c1).toBe('contradiction');
		expect(result.misquoted).toBe(0);
	});

	it('does not flag the same amount in other units', async () => {
		const result = await run(
			input(
				['Reply to the customer within 48 hours.'],
				[change({ id: 'c1', after: 'Reply to the customer within 2 days.', before: 'x' })]
			)
		);
		expect(result.contradictions).toEqual([]);
	});

	it('does not flag numbers of different subjects', async () => {
		const result = await run(
			input(
				['Keep invoices for 7 years.', 'Check the oven every 2 hours.'],
				[change({ id: 'c1', type: 'add', sectionId: 's2', after: 'Order stock every 3 days.' })]
			)
		);
		expect(result.contradictions).toEqual([]);
		expect(result.labels.c1).toBe('addition');
	});

	it('labels rewording and fuller versions', async () => {
		const result = await run(
			input(
				['Lock the door.', 'Check the oven.'],
				[
					change({ id: 'c1', sectionId: 's1', before: 'Lock the door.', after: 'lock the door' }),
					change({
						id: 'c2',
						sectionId: 's2',
						before: 'Check the oven.',
						after: 'Check the oven and the fridge.'
					})
				]
			)
		);
		expect(result.labels).toEqual({ c1: 'wording', c2: 'addition' });
	});

	it('finds clashes between two changes', async () => {
		const result = await run(
			input(
				['Open the shop.'],
				[
					change({ id: 'c1', type: 'add', after: 'Always count the till drawer.' }),
					change({ id: 'c2', type: 'add', after: 'Never count the till drawer.' })
				]
			)
		);
		expect(result.contradictions.map((c) => [c.change, c.other])).toEqual([['c1', 'c2']]);
	});

	const quiet: [string, string, string[], string][] = [
		[
			'a step holding both words, reworded',
			'Always lock the door and never leave keys out.',
			['always lock the door and never leave keys out.'],
			'edit'
		],
		[
			'a step holding must and must not, with an addition',
			'Staff must wear gloves and must not touch food.',
			['Staff must wear gloves and must not touch food or cash.'],
			'edit'
		],
		['must is not mustard', 'Staff wear mustard gloves.', ['Staff must not wear gloves.'], 'edit'],
		[
			'minutes are a unit, not a subject',
			'Rinse the pan with water for 5 minutes.',
			['Rinse the pan with soap for 10 minutes.'],
			'add'
		],
		[
			'shared words, different subjects',
			'Managers approve refunds on Monday.',
			['Managers review the refunds log on Friday.'],
			'add'
		]
	];
	it.each(quiet)('says nothing: %s', async (_name, step, afters, type) => {
		const result = await run(
			input(
				[step],
				afters.map((after, i) =>
					change({ id: `c${i + 1}`, type: type as Change['type'], before: step, after })
				)
			)
		);
		expect(result.contradictions).toEqual([]);
	});

	it('reads "mustn\'t" as must not', async () => {
		const result = await run(
			input(
				['Staff must wear gloves.'],
				[
					change({
						id: 'c1',
						type: 'add',
						sectionId: undefined,
						after: "Staff mustn't wear gloves."
					})
				]
			)
		);
		expect(result.contradictions).toHaveLength(1);
	});
});
