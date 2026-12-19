import { describe, expect, it } from 'vitest';
import {
	ALWAYS_LIVE,
	KINDS,
	canBeDaily,
	canSkipEmail,
	needsYou,
	noticeLine,
	noticePath,
	noticeTitle,
	rulesFor,
	strongest
} from './notices.ts';

describe('notice rules (TSK-C0DD7B)', () => {
	it('lets the strongest kind win', () => {
		expect(strongest(['update', 'official', 'needs_answer'])).toBe('needs_answer');
		expect(strongest(['document', 'clash'])).toBe('clash');
		expect(strongest([])).toBeNull();
		// The order of KINDS is the order of strength.
		expect(strongest([...KINDS].reverse())).toBe('needs_answer');
	});

	it('orders the kinds strongest first, the four of Phase 4 among them', () => {
		expect([...KINDS]).toEqual([
			'needs_answer',
			'owner_decision',
			'clash_with_yours',
			'objected_to_yours',
			'returned_to_you',
			'fresh_check',
			'overridden',
			'owner_edit',
			'official',
			'draft_overtaken',
			'submitted',
			'answered',
			'clash',
			'document',
			'update'
		]);
	});

	it('marks the six kinds that need a person', () => {
		expect(KINDS.filter(needsYou)).toEqual([
			'needs_answer',
			'owner_decision',
			'clash_with_yours',
			'objected_to_yours',
			'returned_to_you',
			'fresh_check'
		]);
	});

	it('TSK-FAADCB keeps three kinds always live, and emails for two; a freshness check may go daily', () => {
		expect(ALWAYS_LIVE).toEqual(['needs_answer', 'owner_decision', 'clash_with_yours']);
		expect(KINDS.filter((k) => !canBeDaily(k))).toEqual(ALWAYS_LIVE);
		expect(KINDS.filter((k) => !canSkipEmail(k))).toEqual(['needs_answer', 'owner_decision']);
		expect(canBeDaily('fresh_check')).toBe(true);
	});

	it('opens a freshness check on its own page and every other kind on the document', () => {
		expect(noticePath('fresh_check', 'abc')).toBe('/documents/abc/fresh');
		for (const kind of KINDS.filter((k) => k !== 'fresh_check'))
			expect(noticePath(kind, 'abc')).toBeNull();
	});

	it('tells readers of a new kind of entry, and nobody of a team change', () => {
		expect(rulesFor({ type: 'thing.new', after: null, submissionId: null })).toEqual([
			{ to: 'readers', kind: 'update' }
		]);
		expect(rulesFor({ type: 'document.renamed', after: null, submissionId: null })[0]?.kind).toBe(
			'document'
		);
	});

	it('tells the author of an objection and everyone of an agreement', () => {
		const object = rulesFor({ type: 'change.answered', after: 'object', submissionId: 'x' });
		expect(object[0]).toEqual({ to: 'author', kind: 'objected_to_yours' });
		const agree = rulesFor({ type: 'change.answered', after: 'agree', submissionId: 'x' });
		expect(agree[0]).toEqual({ to: 'author', kind: 'answered' });
	});

	it('keeps the checker and suggestions to the author', () => {
		for (const type of ['change.checked', 'clash.found', 'suggestion.offered'])
			expect(rulesFor({ type, after: null, submissionId: null }).map((r) => r.to)).toEqual([
				'author'
			]);
		expect(rulesFor({ type: 'suggestion.taken', after: null, submissionId: null })).toEqual([]);
	});

	it('words every kind plainly, naming the key an agent used', () => {
		for (const kind of KINDS) expect(noticeTitle(kind).length).toBeGreaterThan(5);
		expect(noticeLine('needs_answer', 'Ben', 'Ben’s helper')).toBe(
			'Ben, through the key "Ben’s helper": needs your answer'
		);
		expect(noticeLine('official', 'Ana')).toBe('Ana: the document changed');
	});
});
