/** TSK-F61FD0 the waiting line and its tables, TSK-C47CB4 the event names. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { record } from '#lib/server/db/record.ts';
import {
	account,
	checkEntry,
	document,
	event,
	finding,
	foundClash,
	foundClashSide,
	organization,
	submission,
	suggestion
} from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import * as events from '#lib/server/rounds/events.ts';
import { kick, setKicker } from './kick.ts';
import { enqueueCheck, enqueueJob } from './line.ts';

const NOW = new Date('2026-12-19T10:00:00Z');
let opened: Opened;
let documentId: string;
let organizationId: string;
let accountId: string;

beforeAll(async () => {
	opened = await openLocal('memory://');
	const a = one(
		await opened.db
			.insert(account)
			.values({ email: 'a@example.com', passwordHash: 'x', createdAt: NOW })
			.returning()
	);
	const o = one(
		await opened.db
			.insert(organization)
			.values({ name: 'Shop', ownerAccountId: a.id, createdAt: NOW })
			.returning()
	);
	organizationId = o.id;
	accountId = a.id;
	const d = one(
		await opened.db
			.insert(document)
			.values({ title: 'Doc', organizationId, createdAt: NOW })
			.returning()
	);
	documentId = d.id;
});
afterAll(() => opened.close());

/** The one row an insert returned. */
function one<T>(rows: T[]): T {
	if (rows[0] === undefined) throw new Error('no row');
	return rows[0];
}

const base = () => ({ documentId, organizationId, now: NOW });

describe('the check constraints refuse unknown values', () => {
	/** The database must refuse, and its message must name this very constraint. */
	async function refused(run: Promise<unknown>, name: string) {
		const error = await run.then(
			() => null,
			(e: Error & { cause?: Error }) => e
		);
		expect(error).not.toBeNull();
		expect(String(error?.cause?.message ?? error?.message)).toContain(name);
	}
	const entryRowNow = () => ({ documentId, organizationId, notBefore: NOW, enqueuedAt: NOW });
	const clashRow = (checkId: string) => ({
		documentId,
		organizationId,
		checkId,
		sectionId: randomUUID(),
		text: 'a',
		quote: 'a',
		otherSectionId: randomUUID(),
		otherText: 'b',
		otherQuote: 'b',
		why: 'w',
		status: 'open' as const
	});
	async function anEntry() {
		const e = one(
			await opened.db
				.insert(checkEntry)
				.values({ ...entryRowNow(), kind: 'check', status: 'waiting' })
				.returning()
		);
		return e.id;
	}

	it('a line entry with an unknown kind, status or checker', async () => {
		await refused(
			opened.db
				.insert(checkEntry)
				.values({ ...entryRowNow(), kind: 'x' as 'check', status: 'waiting' }),
			'check_entry_kind'
		);
		await refused(
			opened.db
				.insert(checkEntry)
				.values({ ...entryRowNow(), kind: 'check', status: 'x' as 'waiting' }),
			'check_entry_status'
		);
		await refused(
			opened.db
				.insert(checkEntry)
				.values({ ...entryRowNow(), kind: 'check', status: 'waiting', checker: 'x' as 'claude' }),
			'check_entry_checker'
		);
	});

	it('a combine entry with no step', async () => {
		await refused(
			opened.db.insert(checkEntry).values({ ...entryRowNow(), kind: 'combine', status: 'waiting' }),
			'check_entry_combine_step'
		);
	});

	it('a finished or failed entry that still holds the document text', async () => {
		for (const status of ['done', 'failed'] as const) {
			await refused(
				opened.db
					.insert(checkEntry)
					.values({ ...entryRowNow(), kind: 'check', status, changes: [{ after: 'text' }] }),
				'check_entry_changes_cleared'
			);
			await opened.db.insert(checkEntry).values({ ...entryRowNow(), kind: 'check', status });
		}
		await opened.db
			.insert(checkEntry)
			.values({ ...entryRowNow(), kind: 'check', status: 'taken', changes: [] });
	});

	it('a team that does not exist as the one paying', async () => {
		await expect(
			opened.db
				.insert(checkEntry)
				.values({ ...entryRowNow(), kind: 'check', status: 'waiting', paidBy: randomUUID() })
		).rejects.toBeDefined();
	});

	it('a finding with an unknown label', async () => {
		const checkId = await anEntry();
		await refused(
			opened.db.insert(finding).values({
				checkId,
				documentId,
				sectionId: randomUUID(),
				label: 'x' as 'wording',
				at: NOW
			}),
			'finding_label'
		);
	});

	it('a found clash with an unknown status, or a change but no revision', async () => {
		const checkId = await anEntry();
		await refused(
			opened.db.insert(foundClash).values({ ...clashRow(checkId), status: 'x' as 'open' }),
			'found_clash_status'
		);
		const sub = one(
			await opened.db
				.insert(submission)
				.values({
					documentId,
					organizationId,
					accountId,
					status: 'waiting',
					baseVersion: 1,
					reason: 'r',
					submittedAt: NOW
				})
				.returning()
		);
		await refused(
			opened.db.insert(foundClash).values({ ...clashRow(checkId), submissionId: sub.id }),
			'found_clash_change_revision'
		);
		await opened.db
			.insert(foundClash)
			.values({ ...clashRow(checkId), submissionId: sub.id, revision: 1 });
	});

	it('a side with an unknown role or answer, and one account twice on a clash', async () => {
		const checkId = await anEntry();
		const clash = one(await opened.db.insert(foundClash).values(clashRow(checkId)).returning());
		const side = { clashId: clash.id, accountId, role: 'change' as const };
		await refused(
			opened.db.insert(foundClashSide).values({ ...side, role: 'x' as 'change' }),
			'found_clash_side_role'
		);
		await refused(
			opened.db.insert(foundClashSide).values({ ...side, answer: 'x' as 'kept' }),
			'found_clash_side_answer'
		);
		await opened.db.insert(foundClashSide).values(side);
		await refused(
			opened.db.insert(foundClashSide).values({ ...side, role: 'other' }),
			'found_clash_side_account'
		);
		// A step whose last editor has left belongs to nobody; there may be more than one such side.
		await opened.db
			.insert(foundClashSide)
			.values({ clashId: clash.id, accountId: null, role: 'other' });
		await opened.db
			.insert(foundClashSide)
			.values({ clashId: clash.id, accountId: null, role: 'other' });
	});

	it('a suggestion with an unknown kind or state', async () => {
		const row = { documentId, text: 'words', at: NOW };
		await refused(
			opened.db.insert(suggestion).values({ ...row, kind: 'x' as 'pass', state: 'offered' }),
			'suggestion_kind'
		);
		await refused(
			opened.db.insert(suggestion).values({ ...row, kind: 'pass', state: 'x' as 'offered' }),
			'suggestion_state'
		);
	});
});

describe('enqueueCheck', () => {
	it('is rolled back with a change that throws', async () => {
		const before = (await opened.db.select().from(checkEntry)).length;
		await expect(
			record(
				opened.db,
				[{ documentId, type: 'change.submitted', actorLabel: 'x', at: NOW }],
				async (tx) => {
					await enqueueCheck(tx, {
						...base(),
						submissionId: null as unknown as string,
						revision: 1,
						changes: []
					});
					throw new Error('the change failed');
				}
			)
		).rejects.toThrow('the change failed');
		expect(await opened.db.select().from(checkEntry)).toHaveLength(before);
		expect(
			await opened.db.select().from(event).where(eq(event.documentId, documentId))
		).toHaveLength(0);
	});

	it('is written with its change, as a waiting snapshot', async () => {
		const changes = [
			{ id: 'c1', type: 'edit' as const, sectionId: null, before: 'a', after: 'b', reason: 'r' }
		];
		const id = await record(
			opened.db,
			[{ documentId, type: 'change.submitted', actorLabel: 'x', at: NOW }],
			(tx) =>
				enqueueCheck(tx, {
					...base(),
					submissionId: null as unknown as string,
					revision: 2,
					changes
				})
		);
		one(changes).after = 'changed later';
		const row = one(await opened.db.select().from(checkEntry).where(eq(checkEntry.id, id)));
		expect(row).toMatchObject({ kind: 'check', status: 'waiting', tries: 0, revision: 2 });
		expect(row.notBefore).toEqual(NOW);
		expect(one(row.changes as { after: string }[]).after).toBe('b');
	});
});

describe('enqueueJob', () => {
	it('writes a combine for a step and, optionally, a found clash and the team paying', async () => {
		const checkId = await enqueueCheck(opened.db, {
			...base(),
			submissionId: null as unknown as string,
			revision: 1,
			changes: []
		});
		const clash = one(
			await opened.db
				.insert(foundClash)
				.values({
					documentId,
					organizationId,
					checkId,
					sectionId: randomUUID(),
					text: 'a',
					quote: 'a',
					otherSectionId: randomUUID(),
					otherText: 'b',
					otherQuote: 'b',
					why: 'w',
					status: 'open'
				})
				.returning()
		);
		const stepId = randomUUID();
		const id = await enqueueJob(opened.db, {
			...base(),
			kind: 'combine',
			sectionId: stepId,
			foundClashId: clash.id,
			paidBy: organizationId
		});
		const row = one(await opened.db.select().from(checkEntry).where(eq(checkEntry.id, id)));
		expect(row).toMatchObject({
			kind: 'combine',
			status: 'waiting',
			sectionId: stepId,
			foundClashId: clash.id,
			paidBy: organizationId,
			changes: null
		});
	});

	it('writes a same-step combine with no found clash, and a pass with no step', async () => {
		const stepId = randomUUID();
		const combine = one(
			await opened.db
				.select()
				.from(checkEntry)
				.where(
					eq(
						checkEntry.id,
						await enqueueJob(opened.db, { ...base(), kind: 'combine', sectionId: stepId })
					)
				)
		);
		expect(combine).toMatchObject({ sectionId: stepId, foundClashId: null, paidBy: null });
		const pass = one(
			await opened.db
				.select()
				.from(checkEntry)
				.where(eq(checkEntry.id, await enqueueJob(opened.db, { ...base(), kind: 'pass' })))
		);
		expect(pass).toMatchObject({ kind: 'pass', sectionId: null });
	});

	it('refuses a combine with no step', async () => {
		await expect(enqueueJob(opened.db, { ...base(), kind: 'combine' })).rejects.toBeDefined();
	});
});

describe('kick', () => {
	afterEach(() => {
		setKicker(null);
		vi.restoreAllMocks();
	});

	it('calls the kicker once per kick, and not at all after it is removed', async () => {
		const kicker = vi.fn();
		setKicker(kicker);
		await kick();
		expect(kicker).toHaveBeenCalledTimes(1);
		await kick();
		expect(kicker).toHaveBeenCalledTimes(2);
		setKicker(null);
		await kick();
		expect(kicker).toHaveBeenCalledTimes(2);
	});

	it('resolves even when the kicker throws or rejects, logging one fixed line', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		setKicker(() => {
			throw new Error('down sk-secret-key document text');
		});
		await expect(kick()).resolves.toBeUndefined();
		setKicker(() => Promise.reject(new Error('down sk-secret-key document text')));
		await expect(kick()).resolves.toBeUndefined();
		expect(log).toHaveBeenCalledTimes(2);
		for (const call of log.mock.calls) {
			expect(call).toHaveLength(1);
			expect(String(call[0])).not.toMatch(/sk-secret|document text|down/);
		}
	});

	it('does not wait for a slow kicker unless asked', async () => {
		let finished = false;
		setKicker(() => new Promise<void>((r) => setTimeout(() => ((finished = true), r()), 30)));
		const waiting = kick();
		expect(finished).toBe(false);
		await waiting;
		expect(finished).toBe(true);
	});
});

describe('event names', () => {
	const names = [
		events.CHANGE_CHECKED,
		events.CLASH_FOUND,
		events.CLASH_ASKED,
		events.CLASH_NOT_A_CLASH,
		events.SUGGESTION_OFFERED,
		events.SUGGESTION_TAKEN,
		events.SUGGESTION_IGNORED
	];
	it('are exported, and quiet except how a clash ended', () => {
		expect(names).toEqual([
			'change.checked',
			'clash.found',
			'clash.asked',
			'clash.not_a_clash',
			'suggestion.offered',
			'suggestion.taken',
			'suggestion.ignored'
		]);
		for (const name of names.filter((n) => n !== events.CLASH_NOT_A_CLASH)) {
			expect(events.QUIET_EVENTS).toContain(name);
		}
		expect(events.QUIET_EVENTS).not.toContain(events.CLASH_NOT_A_CLASH);
		expect(events.CLAUDE_CHECKER_LABEL).toBe('Kairan clash checker');
		expect(events.PRACTICE_CHECKER_LABEL).toBe('Kairan practice checker');
	});
});

describe('the migration journal', () => {
	it('lists 0014 right after 0013', () => {
		const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as {
			entries: { idx: number; tag: string }[];
		};
		const at = (tag: string) => journal.entries.find((e) => e.tag === tag);
		const before = at('0013_event_place');
		const entry = at('0014_clash_check');
		expect(before).toBeDefined();
		expect(entry?.idx).toBe((before?.idx ?? -2) + 1);
	});
});
