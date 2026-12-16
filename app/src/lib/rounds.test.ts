import { describe, expect, it } from 'vitest';
import { deadlineOf, goesOutAt, outcome, standing, type Answer } from './rounds.ts';

const at = (time: string) => new Date(`2026-12-${time}Z`);

describe('TSK-27FC31 when a change goes out', () => {
	it('goes out at once on a document where nothing went out lately', () => {
		expect(goesOutAt(null, 24, at('16T10:00'))).toEqual(at('16T10:00'));
		expect(goesOutAt(at('14T09:00'), 24, at('16T10:00'))).toEqual(at('16T10:00'));
		expect(goesOutAt(at('15T10:00'), 24, at('16T10:00'))).toEqual(at('16T10:00'));
	});

	it('waits for the next round when one went out less than the interval ago', () => {
		expect(goesOutAt(at('16T09:00'), 24, at('16T10:00'))).toEqual(at('17T09:00'));
		expect(goesOutAt(at('16T09:00'), 168, at('17T10:00'))).toEqual(at('23T09:00'));
	});

	it('never waits when the interval is nothing', () => {
		expect(goesOutAt(at('16T09:59'), 0, at('16T10:00'))).toEqual(at('16T10:00'));
	});

	it('gives the hours asked for to answer', () => {
		expect(deadlineOf(at('16T10:00'), 48)).toEqual(at('18T10:00'));
	});
});

describe('TSK-7E49FD TSK-D9FE79 what becomes of a change', () => {
	const deadline = at('18T10:00');
	const before = at('18T09:59');
	const row = (
		answers: string,
		authorCounts: boolean,
		expected: 'open' | 'agreed' | 'back',
		now = deadline
	) => ({
		answers: [...answers].map(
			(a): Answer | null => ({ a: 'agree', o: 'object', '-': null })[a] as Answer | null
		),
		authorCounts,
		expected,
		now,
		name: `${answers || 'nobody'}${authorCounts ? ' + the author' : ''} ${now === deadline ? 'at the deadline' : 'before it'}`
	});

	for (const r of [
		// Silence agrees, at the deadline and not a moment before.
		row('---', false, 'agreed'),
		row('---', false, 'open', before),
		row('aa-', false, 'open', before),
		// Everyone answered: no need to wait.
		row('aaa', false, 'agreed', before),
		row('aoo', false, 'back', before),
		row('', false, 'agreed', before),
		// More than half sends it back; exactly half does not.
		row('oa', false, 'agreed'),
		row('o-', false, 'agreed'),
		row('oo-', false, 'back'),
		row('oo--', false, 'agreed'),
		row('ooo--', false, 'back'),
		row('o', false, 'back'),
		// The author counts as agreeing with their own change when they may approve here.
		row('o', true, 'agreed'),
		row('oo', true, 'back'),
		row('oo-', true, 'agreed')
	])
		it(`${r.name}: ${r.expected}`, () => {
			expect(outcome({ deadline, answers: r.answers, authorCounts: r.authorCounts }, r.now)).toBe(
				r.expected
			);
		});

	it('says how many objections it takes', () => {
		expect(standing(['object', null, 'agree'], true)).toEqual({
			agree: 2,
			object: 1,
			silent: 1,
			total: 4,
			toSendBack: 3
		});
		expect(standing([null, null, null], false).toSendBack).toBe(2);
	});
});
