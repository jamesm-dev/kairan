import { desc, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTIVITY_DOCUMENT, DEMO_ACCOUNT, seedDemoAccount } from '#lib/server/accounts/demo.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { record } from '#lib/server/db/record.ts';
import { OWNER_EDITED } from '#lib/server/editor/owner.ts';
import { account, document, event, section, submission } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { seedDemo } from './demo.ts';
import { removeMember } from '#lib/server/team/index.ts';
import {
	CLASH_ACCEPTED,
	CLASH_ASKED,
	CLASH_COMBINE_ASKED,
	CLASH_FOUND,
	CLASH_NOT_A_CLASH,
	CLASH_SETTLED,
	SUGGESTION_IGNORED,
	SUGGESTION_OFFERED,
	SUGGESTION_TAKEN
} from '#lib/server/rounds/events.ts';
import { CLAUDE_CHECKER_LABEL, PRACTICE_CHECKER_LABEL } from '#lib/clashes.ts';
import { LINE_PAGE, lineFrom, lineRecord, lineStart, sentenceOf } from './line.ts';

const NOW = new Date('2026-12-15T09:00:00Z');

describe('TSK-B808FA the record of one line', () => {
	let opened: Opened;
	let owner: string;
	let meet: string;
	const idOf = async (email: string) =>
		(await opened.db.select({ id: account.id }).from(account).where(eq(account.email, email)))[0]!
			.id;

	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(opened.db, NOW);
		await seedDemoAccount(opened.db, NOW);
		owner = await idOf(DEMO_ACCOUNT.email);
		meet = (
			await opened.db
				.select({ id: section.id })
				.from(section)
				.where(like(section.text, '%Meet at reception%'))
		)[0]!.id;
	});
	afterAll(() => opened.close());

	it('tells who wrote it and who changed it and why, oldest first, with every answer', async () => {
		const line = (await lineRecord(opened.db, owner, ACTIVITY_DOCUMENT.id, meet))!;
		expect(line.words).toBe('5. Meet at reception at 9:30');
		expect(line.total).toBe(2);
		expect(line.entries.map((e) => e.said)).toEqual([
			'You wrote it when the document was made.',
			'lead@kairan.test changed it.'
		]);
		expect(line.entries[1]!.reason).toMatch(/^Reception opens at 9:30/);
		expect(line.entries[0]!.at.getTime()).toBeLessThan(line.entries[1]!.at.getTime());
		expect(line.entries[0]!.answers).toBeNull();
		// The objection first, then the one who agreed, then the one who did not answer: the owner, "you".
		expect(line.entries[1]!.answers).toEqual([
			{
				sentence:
					'trainer@kairan.test objected: The training room is only free until 10:00, so half an hour later is tight.',
				answer: 'object'
			},
			{ sentence: 'approver@kairan.test agreed.', answer: 'agree' },
			{ sentence: 'You did not answer by the deadline, counted as agreeing.', answer: 'silent' }
		]);
	});

	it('shows labels, not emails, to everyone but the team owner, and "you" to the reader', async () => {
		const lead = await lineRecord(
			opened.db,
			await idOf('lead@kairan.test'),
			ACTIVITY_DOCUMENT.id,
			meet
		);
		const said = JSON.stringify(lead);
		expect(said).not.toContain('@kairan.test');
		expect(lead!.entries[1]!.said).toMatch(/^You changed it\.$/);
		const writer = await lineRecord(
			opened.db,
			await idOf('writer@kairan.test'),
			ACTIVITY_DOCUMENT.id,
			meet
		);
		expect(JSON.stringify(writer)).not.toContain('@kairan.test');
		expect(writer!.entries[1]!.said).not.toMatch(/^You/);
	});

	it('is the same nothing for anyone who cannot read the document, or a line that is not there', async () => {
		const viewer = await idOf('viewer@kairan.test');
		expect(await lineRecord(opened.db, viewer, ACTIVITY_DOCUMENT.id, meet)).toBeNull();
		expect(
			await lineRecord(opened.db, owner, '00000000-0000-4000-8000-0000000009ff', meet)
		).toBeNull();
		const none = await lineRecord(
			opened.db,
			owner,
			ACTIVITY_DOCUMENT.id,
			'00000000-0000-4000-8000-0000000009ff'
		);
		expect(none).toMatchObject({ words: null, entries: [], total: 0 });
	});

	it("marks the team owner's own edit and pages a long record", async () => {
		const [doc] = await opened.db
			.select()
			.from(document)
			.where(eq(document.id, ACTIVITY_DOCUMENT.id));
		const at = (n: number) => new Date(NOW.getTime() + n * 1000);
		await record(
			opened.db,
			[
				{
					documentId: doc!.id,
					organizationId: doc!.organizationId,
					type: OWNER_EDITED,
					actorLabel: 'Someone',
					at: at(0),
					reason: 'Round 0'
				},
				...Array.from({ length: LINE_PAGE + 5 }, (_, n) => ({
					documentId: doc!.id,
					organizationId: doc!.organizationId,
					sectionId: meet,
					type: 'section.edited',
					actorLabel: 'Someone',
					at: at(n),
					before: `a ${n}`,
					after: `a ${n + 1}`,
					reason: `Round ${n}`
				}))
			],
			() => Promise.resolve()
		);
		const first = (await lineRecord(opened.db, owner, ACTIVITY_DOCUMENT.id, meet))!;
		expect(first.entries).toHaveLength(LINE_PAGE);
		expect(first.total).toBe(LINE_PAGE + 5 + 2);
		expect(first.entries[2]!.said).toMatch(/directly as the team owner\.$/);
		expect(first.entries[3]!.said).not.toMatch(/owner/);
		expect(first.earlier).toBeNull();
		expect(first.later).toBe(LINE_PAGE);
		const next = (await lineRecord(opened.db, owner, ACTIVITY_DOCUMENT.id, meet, LINE_PAGE))!;
		expect(next.entries).toHaveLength(7);
		expect(next.entries.at(-1)!.reason).toBe(`Round ${LINE_PAGE + 4}`);
		expect(next.later).toBeNull();
		expect(next.earlier).toBe(0);
		const events = await opened.db.$count(event, eq(event.sectionId, meet));
		expect(events).toBeGreaterThan(LINE_PAGE);
	});

	it('tells a move, a removal, a taken version, a settled clash and an agent, each in its own words', async () => {
		const [doc] = await opened.db
			.select()
			.from(document)
			.where(eq(document.id, ACTIVITY_DOCUMENT.id));
		const other = (
			await opened.db
				.select({ id: section.id })
				.from(section)
				.where(like(section.text, '%Read the holiday rules%'))
		)[0]!.id;
		const [change] = await opened.db
			.select({ id: submission.id, email: account.email })
			.from(submission)
			.innerJoin(account, eq(account.id, submission.accountId))
			.where(eq(submission.documentId, ACTIVITY_DOCUMENT.id))
			.orderBy(submission.id)
			.limit(1);
		const base = {
			documentId: doc!.id,
			organizationId: doc!.organizationId,
			sectionId: other,
			actorLabel: 'Someone'
		};
		const at = (n: number) => new Date(NOW.getTime() + (100 + n) * 1000);
		await record(
			opened.db,
			[
				{ ...base, type: 'section.moved', at: at(0), before: '2', after: '6', reason: 'Closer' },
				{ ...base, type: CLASH_ACCEPTED, at: at(1), submissionId: change!.id },
				{ ...base, type: CLASH_SETTLED, at: at(2), submissionId: change!.id },
				{
					...base,
					type: 'section.removed',
					at: at(3),
					viaAgent: true,
					agentName: 'Helper',
					reason: null
				}
			],
			() => Promise.resolve()
		);
		const line = (await lineRecord(opened.db, owner, ACTIVITY_DOCUMENT.id, other))!;
		const said = line.entries.map((e) => e.said).slice(-4);
		expect(said).toEqual([
			'Someone moved it from place 3 to place 7.',
			`Someone accepted the version of ${change!.email} in a clash over it.`,
			`Someone settled a clash over it for everyone, taking the version of ${change!.email}.`,
			'Someone removed it through an agent.'
		]);
		expect(line.entries.at(-4)!.reason).toBe('Closer');
	});

	it('TSK-C47CB4 lists what the checker found, what people answered and what became of its advice', async () => {
		const [doc] = await opened.db
			.select()
			.from(document)
			.where(eq(document.id, ACTIVITY_DOCUMENT.id));
		const [last] = await opened.db
			.select({ id: section.id })
			.from(section)
			.where(eq(section.documentId, ACTIVITY_DOCUMENT.id))
			.orderBy(desc(section.position))
			.limit(1);
		const base = { documentId: doc!.id, organizationId: doc!.organizationId, sectionId: last!.id };
		const at = (n: number) => new Date(NOW.getTime() + (500 + n) * 1000);
		const made = (n: number, type: string, actorLabel: string) => ({
			...base,
			type,
			actorLabel,
			at: at(n)
		});
		await record(
			opened.db,
			[
				made(0, CLASH_FOUND, CLAUDE_CHECKER_LABEL),
				made(1, CLASH_ASKED, CLAUDE_CHECKER_LABEL),
				made(2, 'clash.kept', 'Ana'),
				made(3, 'clash.combined', 'Ana'),
				made(4, 'clash.dropped', 'Ana'),
				made(5, CLASH_NOT_A_CLASH, 'Ana'),
				made(6, CLASH_COMBINE_ASKED, 'Ana'),
				made(7, SUGGESTION_OFFERED, PRACTICE_CHECKER_LABEL),
				made(8, SUGGESTION_TAKEN, 'Ana'),
				made(9, SUGGESTION_IGNORED, 'Ana')
			],
			() => Promise.resolve()
		);
		const line = (await lineRecord(opened.db, owner, ACTIVITY_DOCUMENT.id, last!.id, 0))!;
		const said = line.entries.map((e) => e.said).slice(-10);
		expect(said).toEqual([
			`${CLAUDE_CHECKER_LABEL} found a clash over it with another line.`,
			`${CLAUDE_CHECKER_LABEL} asked a person to answer a clash over it.`,
			'Ana kept their version in a clash over it.',
			'Ana combined the versions in a clash over it.',
			'Ana gave up their version in a clash over it.',
			'Ana said a clash over it is not a clash.',
			'Ana asked for a combined version in a clash over it.',
			`${PRACTICE_CHECKER_LABEL} offered a practice suggestion for it.`,
			'Ana took a suggestion for it.',
			'Ana set a suggestion for it aside.'
		]);
	});

	it('writes what each person said, left out included', () => {
		const one = { who: 'Ana', you: false, reason: null };
		expect(sentenceOf({ ...one, answer: 'left' })).toBe(
			'Ana was left out: no longer able to approve here, so not counted.'
		);
		expect(sentenceOf({ ...one, you: true, answer: 'left' })).toMatch(/^You were left out/);
		expect(sentenceOf({ ...one, answer: 'object', reason: 'Too late' })).toBe(
			'Ana objected: Too late'
		);
		expect(sentenceOf({ ...one, answer: 'agree' })).toBe('Ana agreed.');
	});

	it('reads the line and the place of the page from the address', () => {
		const url = (q: string) => new URL(`https://x.test/documents/1?${q}`);
		expect(lineFrom(url('line=00000000-0000-4000-8000-000000000001'))).toBe(
			'00000000-0000-4000-8000-000000000001'
		);
		expect(lineFrom(url('line=nope'))).toBeNull();
		expect(lineFrom(url(''))).toBeNull();
		expect(lineStart(url('from=40'))).toBe(40);
		expect(lineStart(url('from=-3'))).toBe(0);
		expect(lineStart(url('from=x'))).toBe(0);
	});

	it('names someone who left by their label, even for the team owner', async () => {
		expect((await removeMember(opened.db, owner, await idOf('lead@kairan.test'), NOW)).ok).toBe(
			true
		);
		const line = (await lineRecord(opened.db, owner, ACTIVITY_DOCUMENT.id, meet))!;
		const changed = line.entries.find((e) => e.reason?.startsWith('Reception opens'))!;
		expect(changed.said).toMatch(/changed it\.$/);
		expect(changed.said).not.toContain('@kairan.test');
		expect(JSON.stringify(line.entries.slice(0, 2))).not.toContain('lead@kairan.test');
	});
});
