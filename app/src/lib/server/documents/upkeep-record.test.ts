/**
 * What History and a line's record say of Phase 4's entries (TSK-828FA5, TSK-11AB03, TSK-95FD4C, TSK-82CBE9,
 * TSK-D7EB30; ADR-0037, ADR-0038): a title for each, its reason visible to every reader, the two quiet ones
 * hidden, and a line's record with owner approvals, overrides, reopens (counted) and confirmations. The
 * services that write these entries are other slices': they are written here straight through `record()`.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { account, checkEntry, event, membership, section } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import {
	CHANGE_OVERRIDDEN,
	CHANGE_OWNER_APPROVED,
	CHANGE_OWNER_ASKED,
	CHANGE_OWNER_REJECTED,
	DOCUMENT_FRESHNESS,
	DOCUMENT_OWNER_SET,
	DOCUMENT_SIGN_OFF,
	LINE_REOPENED,
	SECTION_CONFIRMED,
	SECTION_FRESHNESS_ASKED
} from '#lib/server/rounds/events.ts';
import { at, shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { documentHistory } from './history.ts';
import { LINE_TYPES, lineRecord } from './line.ts';

const COUNTED = TEXT.replace('Count the till', 'Count the till twice');

describe('History and the line record, for owners, reopening and freshness', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, only } = shops(db);

	type S = Awaited<ReturnType<typeof shop>>;
	const labelOf = async (accountId: string) =>
		(await db().select().from(membership).where(eq(membership.accountId, accountId)))[0]!.label;
	const entry = (
		s: S,
		type: string,
		actorLabel: string,
		when: Date,
		more: Partial<NewEvent> = {}
	) =>
		({
			documentId: s.id,
			organizationId: s.orgId,
			type,
			actorLabel,
			at: when,
			...more
		}) satisfies NewEvent;
	const write = (...entries: NewEvent[]) => record(db(), entries, () => Promise.resolve());
	const stepsOf = (s: S) =>
		db().select().from(section).where(eq(section.documentId, s.id)).orderBy(section.position);
	const lastId = async (s: S, type: string) =>
		(
			await db()
				.select({ id: event.id })
				.from(event)
				.where(and(eq(event.documentId, s.id), eq(event.type, type)))
		).at(-1)!.id;
	const emailOf = async (accountId: string) =>
		(await db().select().from(account).where(eq(account.id, accountId)))[0]!.email;
	const history = async (s: S, viewer: string) => (await documentHistory(db(), viewer, s.id))!;

	it('gives each new entry a title, and its reason to every reader', async () => {
		const s = await shop(['Editor', 'Viewer', 'Editor']);
		const [ben, vi, cat] = s.people as [string, string, string];
		await submit(s, ben, COUNTED, 'Twice.', T0);
		const c = await only(s);
		const [, step] = await stepsOf(s);
		const owner = await labelOf(s.owner);
		const catLabel = await labelOf(cat);
		const benLabel = await labelOf(ben);
		await write(
			entry(s, DOCUMENT_OWNER_SET, owner, at(10), {
				before: '',
				after: benLabel,
				reason: 'Ben runs the till.'
			})
		);
		await write(entry(s, DOCUMENT_OWNER_SET, owner, at(11), { before: benLabel, after: catLabel }));
		await write(
			entry(s, DOCUMENT_SIGN_OFF, owner, at(12), { before: 'off', after: 'on', reason: 'Audit.' })
		);
		await write(
			entry(s, DOCUMENT_FRESHNESS, owner, at(13), { before: '90 days', after: '30 days' })
		);
		await write(
			entry(s, CHANGE_OWNER_APPROVED, catLabel, at(14), {
				submissionId: c.id,
				reason: 'Fine by me.'
			})
		);
		await write(
			entry(s, CHANGE_OVERRIDDEN, owner, at(15), {
				submissionId: c.id,
				reason: 'The till must be counted twice.'
			})
		);
		await write(
			entry(s, SECTION_CONFIRMED, benLabel, at(16), {
				sectionId: step!.id,
				reason: 'Checked on site.'
			})
		);
		await write(
			entry(s, CHANGE_OWNER_REJECTED, catLabel, at(17), {
				submissionId: c.id,
				reason: 'Not this month.'
			}),
			// As the service writes it: the change goes back under its author's label, with the change's own reason.
			entry(s, 'change.back', benLabel, at(17), {
				submissionId: c.id,
				after: 'rejected',
				reason: 'Twice.'
			})
		);

		// The same for a reader who is only a viewer, for the one it is about, and for the team owner.
		for (const viewer of [vi, ben, s.owner]) {
			const entries = (await history(s, viewer)).entries;
			const by = (title: string) => entries.filter((e) => e.title === title);
			expect(by('Changed the owner').map((e) => e.reason)).toEqual([null, 'Ben runs the till.']);
			expect(by('Changed the owner sign-off').map((e) => e.reason)).toEqual(['Audit.']);
			expect(by('Changed how often steps are checked').map((e) => e.reason)).toEqual([null]);
			expect(by('Approved a change as the owner').map((e) => e.reason)).toEqual(['Fine by me.']);
			expect(by('Made a change official over objections').map((e) => e.reason)).toEqual([
				'The till must be counted twice.'
			]);
			expect(by('Confirmed a step is still right').map((e) => e.reason)).toEqual([
				'Checked on site.'
			]);
			expect(by('Rejected a change as the owner').map((e) => e.reason)).toEqual([
				'Not this month.'
			]);
			// Rejected, then sent back for that reason, in words.
			expect(by('Rejected a change as the owner')[0]!.notes).toContain('Rejected by the owner.');
			// One entry, the owner's: the change going back is not a second one by its author.
			expect(entries.filter((e) => e.title === 'Asked for a change that was sent back')).toEqual(
				[]
			);
			expect(by('Rejected a change as the owner')[0]!.who).toBe(
				viewer === s.owner ? await emailOf(cat) : catLabel
			);
		}
	});

	it('shows an approval that finds the text moved on as the owner entry, with the note of why it went back', async () => {
		const s = await shop(['Editor', 'Editor']);
		const [ben, cat] = s.people as [string, string];
		await submit(s, ben, COUNTED, 'Twice.', T0);
		const c = await only(s);
		await write(
			entry(s, CHANGE_OWNER_APPROVED, await labelOf(cat), at(20), {
				submissionId: c.id,
				reason: 'Fine by me.'
			}),
			entry(s, 'change.back', await labelOf(ben), at(20), {
				submissionId: c.id,
				after: 'changed',
				reason: 'Twice.'
			})
		);
		const mine = (await history(s, ben)).entries.filter((e) => e.at.getTime() === at(20).getTime());
		expect(mine).toHaveLength(1);
		expect(mine[0]).toMatchObject({
			title: 'Approved a change as the owner',
			reason: 'Fine by me.'
		});
		expect(mine[0]!.notes).toEqual([
			'A step it changes was changed by someone else before it was agreed to.',
			'Its author wrote: Twice.'
		]);
	});

	it('shows before and after for the owner, the sign-off and the window', async () => {
		const s = await shop(['Editor']);
		const [ben] = s.people as [string];
		const benLabel = await labelOf(ben);
		const owner = await labelOf(s.owner);
		await write(entry(s, DOCUMENT_OWNER_SET, owner, at(10), { before: '', after: benLabel }));
		await write(entry(s, DOCUMENT_OWNER_SET, owner, at(11), { before: benLabel, after: '' }));
		await write(entry(s, DOCUMENT_SIGN_OFF, owner, at(12), { before: 'off', after: 'on' }));
		await write(
			entry(s, DOCUMENT_FRESHNESS, owner, at(13), { before: '90 days', after: '7 days' })
		);
		const notes = (await history(s, ben)).entries.flatMap((e) => e.notes);
		// Newest first. The person it is about reads "you"; a person who left, or nobody, reads as such.
		expect(notes).toEqual([
			'Steps are checked every: 90 days → 7 days',
			'Owner sign-off: off → on',
			'Owner: you → nobody',
			'Owner: nobody → you'
		]);
		const asViewer = (await history(s, s.owner)).entries.flatMap((e) => e.notes);
		expect(asViewer.at(-1)).toMatch(/^Owner: nobody → .+@/);
	});

	it('names the entry a reopen questions, and says when a reopen names none', async () => {
		const s = await shop(['Editor', 'Editor']);
		const [ben, cat] = s.people as [string, string];
		const [, step] = await stepsOf(s);
		await write(entry(s, SECTION_CONFIRMED, await labelOf(cat), at(10), { sectionId: step!.id }));
		await write(
			entry(s, LINE_REOPENED, await labelOf(ben), at(11), {
				sectionId: step!.id,
				after: String(await lastId(s, SECTION_CONFIRMED)),
				reason: 'Wrong now.'
			})
		);
		await write(
			entry(s, LINE_REOPENED, await labelOf(ben), at(12), {
				sectionId: step!.id,
				after: '99999999',
				reason: 'Again.'
			})
		);
		const reopens = (await history(s, ben)).entries.filter((e) => e.title === 'Reopened a step');
		expect(reopens.map((e) => e.reason)).toEqual(['Again.', 'Wrong now.']);
		expect(reopens[1]!.notes).toEqual([`It questions what ${await labelOf(cat)} wrote.`]);
		expect(reopens[0]!.notes).toEqual(['It questions an earlier entry of this line.']);
	});

	it('still shows the checker status of a reopen that became official at once', async () => {
		const s = await shop(['Editor']);
		const [ben] = s.people as [string];
		const [, step] = await stepsOf(s);
		const label = await labelOf(ben);
		// What submitText writes for an official-at-once reopen: the edit and the reopen, one moment, no change.
		await write(
			entry(s, 'section.edited', label, at(60), {
				sectionId: step!.id,
				before: '2. Count the till',
				after: '2. Count the till twice',
				reason: 'Wrong.'
			}),
			entry(s, LINE_REOPENED, label, at(60), {
				sectionId: step!.id,
				after: '1',
				reason: 'Wrong.'
			})
		);
		await db()
			.insert(checkEntry)
			.values({
				kind: 'check',
				documentId: s.id,
				organizationId: s.orgId,
				status: 'waiting',
				notBefore: at(60),
				enqueuedAt: at(60)
			});
		const shown = (await documentHistory(db(), ben, s.id, { checker: 'claude' }))!.entries[0]!;
		expect(shown.title).toBe('Reopened a step and changed 1 step');
		expect(shown.check).toBe('Not checked for clashes yet');
	});

	it('keeps the two quiet entries out of History', async () => {
		const s = await shop(['Editor']);
		const [ben] = s.people as [string];
		await submit(s, ben, COUNTED, 'Twice.', T0);
		const c = await only(s);
		const [, step] = await stepsOf(s);
		const before = (await history(s, ben)).entries.length;
		await write(entry(s, CHANGE_OWNER_ASKED, 'Kairan', at(10), { submissionId: c.id }));
		await write(entry(s, SECTION_FRESHNESS_ASKED, 'Kairan', at(11), { sectionId: step!.id }));
		expect((await history(s, ben)).entries).toHaveLength(before);
	});

	it('shows owner approvals, overrides, reopens (counted) and confirmations on the line', async () => {
		const s = await shop(['Editor', 'Editor', 'Viewer']);
		const [ben, cat, vi] = s.people as [string, string, string];
		const [, line, other] = await stepsOf(s);
		const owner = await labelOf(s.owner);
		const benLabel = await labelOf(ben);
		const catLabel = await labelOf(cat);
		// A change that reached the line, approved by the owner and one overridden.
		await submit(s, ben, COUNTED, 'Twice.', T0);
		const first = await only(s);
		await write(
			entry(s, CHANGE_OWNER_APPROVED, owner, at(10), { submissionId: first.id, reason: 'Good.' }),
			entry(s, 'section.edited', benLabel, at(10), {
				sectionId: line!.id,
				submissionId: first.id,
				before: '2. Count the till',
				after: '2. Count the till twice',
				reason: 'Twice.'
			})
		);
		await write(
			entry(s, CHANGE_OVERRIDDEN, owner, at(11), {
				submissionId: first.id,
				reason: 'Counting matters.'
			})
		);
		// A change that did not touch it: its decisions are not this line's.
		await submit(s, cat, TEXT.replace('Lock the door', 'Lock up'), 'Door.', at(12));
		const unrelated = await only(s);
		await write(
			entry(s, CHANGE_OWNER_APPROVED, owner, at(13), { submissionId: unrelated.id }),
			entry(s, 'section.edited', catLabel, at(13), {
				sectionId: other!.id,
				submissionId: unrelated.id,
				before: '3. Lock the door',
				after: '3. Lock up'
			})
		);
		// Two reopens, one with a change that the owner then rejected, and a confirmation.
		await submit(s, cat, COUNTED.replace('Open the shop', 'Open up'), 'Reopen.', at(14));
		const reopened = await only(s);
		await write(
			entry(s, LINE_REOPENED, catLabel, at(15), {
				sectionId: line!.id,
				submissionId: reopened.id,
				after: String(await lastId(s, 'section.edited')),
				reason: 'It is not twice.'
			})
		);
		await write(
			entry(s, CHANGE_OWNER_REJECTED, owner, at(16), {
				submissionId: reopened.id,
				reason: 'Not this month.'
			})
		);
		await write(
			entry(s, LINE_REOPENED, benLabel, at(17), {
				sectionId: line!.id,
				after: '1',
				reason: 'Once more.'
			})
		);
		await write(
			entry(s, SECTION_CONFIRMED, benLabel, at(18), { sectionId: line!.id, reason: 'Still right.' })
		);

		const record = (await lineRecord(db(), vi, s.id, line!.id))!;
		const said = record.entries.map((e) => [e.said, e.reason]);
		expect(said).toContainEqual([
			`${owner} approved, as the owner, the change that reached it.`,
			'Good.'
		]);
		expect(said).toContainEqual([
			`${owner} made the change that reached it official over objections.`,
			'Counting matters.'
		]);
		expect(said).toContainEqual([
			`${owner} rejected, as the owner, the change that would have reached it.`,
			'Not this month.'
		]);
		expect(said).toContainEqual([
			expect.stringMatching(new RegExp(`^${catLabel} reopened it, questioning what .+ wrote\\.$`)),
			'It is not twice.'
		]);
		expect(said).toContainEqual([`${benLabel} reopened it.`, 'Once more.']);
		expect(said).toContainEqual([`${benLabel} confirmed it is still right.`, 'Still right.']);
		// The first reopen names the entry it questions; the decisions on a change about another line are not here.
		expect(record.entries.some((e) => e.said.includes('questioning what'))).toBe(true);
		expect(record.entries.filter((e) => e.said.includes('approved, as the owner'))).toHaveLength(1);
		// Counted for the whole line, with the id of its newest entry for a reopen to carry.
		expect(record.reopened).toBe(2);
		expect(record.newest).toBe(await lastId(s, SECTION_CONFIRMED));
		// The other line has no reopens, and the unrelated approval is its own.
		const elsewhere = (await lineRecord(db(), vi, s.id, other!.id))!;
		expect(elsewhere.reopened).toBe(0);
		expect(elsewhere.entries.filter((e) => e.said.includes('approved, as the owner'))).toHaveLength(
			1
		);
	});

	it('lists the line entry types the evidence check also reads', () => {
		expect(LINE_TYPES).toContain(LINE_REOPENED);
		expect(LINE_TYPES).toContain(SECTION_CONFIRMED);
		// The quiet asks are not in a line's record.
		expect(LINE_TYPES).not.toContain(SECTION_FRESHNESS_ASKED);
	});

	it('gives a line nothing of its own a reopen count of none, and the same refusal as before', async () => {
		const s = await shop(['Editor']);
		const [, line] = await stepsOf(s);
		const nobody = await shop([]);
		expect((await lineRecord(db(), s.owner, s.id, line!.id))!.reopened).toBe(0);
		expect(await lineRecord(db(), nobody.owner, s.id, line!.id)).toBeNull();
	});
});
