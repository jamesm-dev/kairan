/**
 * TSK-4D2A02, TSK-5A4017, TSK-E4C688 and TSK-B3DBC5 (local channel): the one list of notices, who can see it,
 * the Dashboard that shows it, opening a notice, and the stream that tells an open page something is new.
 * Driven through the real services, as flows.test.ts does.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { notice } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { publish } from '#lib/server/live/signals.ts';
import { setRounds } from '#lib/server/rounds/index.ts';
import { at, shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { actingThrough, withEvidence } from '#lib/server/agents/acting.ts';
import { memberOf, removeMember } from '#lib/server/team/index.ts';
import { record } from '#lib/server/db/record.ts';
import { sectionsOf } from '#lib/server/editor/sections.ts';
import type { NoticeGroup } from '../../../routes/(app)/dashboard/groups.ts';
import { CLAUDE_CHECKER_LABEL } from '#lib/clashes.ts';
import { activityFor, dayIn, type Activity } from './activity.ts';
import { markPickedUp, markRead, noticesFor, OTHER_SIDE, type NoticeItem } from './read.ts';

// The pages ask for the database by name; here it is the one this test opened.
const current: { db?: Db } = {};
vi.mock('#lib/server/db/index.ts', () => ({ getDb: () => Promise.resolve(current.db!) }));

const TWICE = TEXT.replace('Count the till', 'Count the till twice');

type Dashboard = typeof import('../../../routes/(app)/dashboard/+page.server.ts');
type Layout = typeof import('../../../routes/(app)/+layout.server.ts');
type Stream = typeof import('../../../routes/notices/stream/+server.ts');

describe('the list of notices (TSK-4D2A02)', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let dashboard: Dashboard;
	let stream: Stream;
	let layout: Layout;
	beforeAll(async () => {
		// The Dashboard reads the clock itself: it is the day the rounds in these tests are still open.
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(at(1));
		opened = await openLocal('memory://');
		current.db = opened.db;
		dashboard = await import('../../../routes/(app)/dashboard/+page.server.ts');
		layout = await import('../../../routes/(app)/+layout.server.ts');
		stream = await import('../../../routes/notices/stream/+server.ts');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes } = shops(db);

	/** A team with a writer, an approver and a viewer; the writer's change is out for an answer. */
	const world = async () => {
		const s = await shop(['Editor', 'Approver', 'Viewer']);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		const [ben, cat, vi] = s.people as [string, string, string];
		await submit(s, ben, TWICE, 'It was wrong on Friday.', T0);
		return { s, ben, cat, vi };
	};
	const load = async (id: string, search = '') => {
		const result = await dashboard.load({
			locals: { account: { id } },
			depends: () => {},
			url: new URL(`http://kairan.test/dashboard${search}`)
		} as never);
		return result as unknown as {
			waiting: { answer: { id: string }[] };
			notices: {
				needs: NoticeItem[];
				updates: NoticeGroup[];
				others: NoticeGroup[];
				otherCount: number;
			};
		};
	};

	it('says who, what and why, with the deadline of what needs the person', async () => {
		const { s, ben, cat, vi } = await world();
		const list = await noticesFor(db(), cat, { limit: 20, now: at(1) });
		const asked = list.items.find((i) => i.kind === 'needs_answer')!;
		expect(asked).toMatchObject({
			needsYou: true,
			stillWaits: true,
			unread: true,
			documentId: s.id,
			documentTitle: 'Shop rules',
			deadline: at(48),
			why: { words: 'It was wrong on Friday.' }
		});
		expect(asked.who).toBe(asked.why!.from);
		expect(asked.line).toContain(asked.who);
		expect(asked.agentName).toBeNull();
		// A reader who is only told gets the news, nothing waits on them.
		const told = await noticesFor(db(), vi, { limit: 20, now: at(1) });
		expect(
			told.items.filter((i) => i.kind !== 'document').map((i) => [i.kind, i.needsYou, i.stillWaits])
		).toEqual([['submitted', false, false]]);
		// The author is told nothing of their own change.
		expect(
			(await noticesFor(db(), ben, { limit: 20 })).items.filter((i) => i.kind !== 'document')
		).toEqual([]);
	});

	it('gives the reason in a clash the checker asks about to the other side, never to the checker', async () => {
		const { s, ben } = await world();
		const mine = (await changes(s)).find((c) => c.accountId === ben)!;
		const [line] = await sectionsOf(db(), s.id);
		// What the checker writes when it asks Ben (checks/write.ts): the other side's words and reason.
		await record(
			db(),
			[
				{
					documentId: s.id,
					organizationId: s.orgId,
					submissionId: mine.id,
					sectionId: line!.id,
					type: 'clash.asked',
					actorLabel: 'Kairan checker',
					at: at(1),
					before: 'Lock the door at 5',
					reason: 'Locking is at 5.',
					after: 'They disagree.'
				}
			],
			() => Promise.resolve()
		);
		const asked = (await noticesFor(db(), ben, { limit: 20, now: at(1) })).items.find(
			(i) => i.kind === 'clash_with_yours'
		)!;
		expect(asked.who).toBe('Kairan checker');
		expect(asked.why).toEqual({ words: 'Locking is at 5.', from: OTHER_SIDE });
	});

	it('stops saying it waits once the person has answered, and counts only what is unread', async () => {
		const { s, cat } = await world();
		const first = await noticesFor(db(), cat, { limit: 20, now: at(1) });
		expect(first.unread).toBeGreaterThanOrEqual(1);
		const id = first.items.find((i) => i.kind === 'needs_answer')!.id;
		expect((await markRead(db(), cat, id, at(2)))?.documentId).toBe(s.id);
		const after = await noticesFor(db(), cat, { limit: 20, now: at(3) });
		expect(after.unread).toBe(first.unread - 1);
		expect(after.items.find((i) => i.id === id)!.unread).toBe(false);
		// Past its deadline it no longer waits.
		const late = await noticesFor(db(), cat, { limit: 20, now: at(60) });
		expect(late.items.find((i) => i.id === id)!.stillWaits).toBe(false);
	});

	it('never carries what a person said to their assistant (evidence), only the key name', async () => {
		const { s, ben, cat } = await world();
		const member = (await memberOf(db(), ben))!;
		await actingThrough(
			{
				accountId: ben,
				organizationId: s.orgId,
				label: member.label,
				tokenId: crypto.randomUUID(),
				tokenName: 'Ben laptop key'
			},
			() =>
				withEvidence('please send the change about the evening rota', () =>
					submit(s, ben, TWICE.replace('twice', 'at 7'), 'The evening rota moved.', at(1))
				)
		);
		const list = await noticesFor(db(), cat, { limit: 50 });
		const seen = list.items.find((i) => i.agentName === 'Ben laptop key');
		expect(seen?.line).toContain('Ben laptop key');
		expect(JSON.stringify(list)).not.toContain('please send the change');
		expect(JSON.stringify(list)).not.toContain('evidence');
	});

	it('refuses a limit or marker that is not a number, and clamps a negative one', async () => {
		const { cat } = await world();
		await expect(noticesFor(db(), cat, { limit: Number.NaN })).rejects.toThrow(RangeError);
		await expect(noticesFor(db(), cat, { limit: 5, after: Number.NaN })).rejects.toThrow(
			RangeError
		);
		const all = await noticesFor(db(), cat, { limit: 50 });
		expect((await noticesFor(db(), cat, { limit: -3 })).items).toHaveLength(1);
		expect((await noticesFor(db(), cat, { limit: 50, after: -5 })).items).toHaveLength(
			all.items.length
		);
	});

	it('is newest first, and oldest first from a marker', async () => {
		const { s, cat } = await world();
		await submit(s, s.owner, TWICE.replace('twice', 'at 5'), 'Closing is at 6.', at(1));
		const newest = (await noticesFor(db(), cat, { limit: 50 })).items.map((i) => i.id);
		expect([...newest].sort((a, b) => b - a)).toEqual(newest);
		const from = newest.at(-1)!;
		const oldest = await noticesFor(db(), cat, { limit: 50, after: from, oldestFirst: true });
		expect(oldest.items.map((i) => i.id)).toEqual(newest.slice(0, -1).reverse());
		const one = await noticesFor(db(), cat, { limit: 1 });
		expect(one.items).toHaveLength(1);
		expect(one.more).toBe(newest.length > 1);
	});

	it('shows nothing about a document the person can no longer read: list, count and Dashboard', async () => {
		const { s, vi } = await world();
		const before = await noticesFor(db(), vi, { limit: 20 });
		expect(before.items.length).toBeGreaterThan(0);
		expect(before.unread).toBeGreaterThan(0);
		const page = await load(vi, '?others=1');
		expect(JSON.stringify(page.notices)).toContain('Shop rules');
		expect(await removeMember(db(), s.owner, vi, at(2))).toEqual({ ok: true });
		const gone = await noticesFor(db(), vi, { limit: 20 });
		expect(gone).toEqual({ items: [], unread: 0, more: false });
		const after = await load(vi, '?others=1');
		expect(after.notices).toMatchObject({ needs: [], updates: [], others: [], otherCount: 0 });
		expect(JSON.stringify(after)).not.toContain('Shop rules');
		// Marking it read does not bring it back, and an assistant gets nothing either.
		expect(
			(await noticesFor(db(), vi, { limit: 20, forAssistant: true, oldestFirst: true })).items
		).toEqual([]);
	});

	it('leaves what was moved to the daily summary out for an assistant until it is summarised', async () => {
		const { cat } = await world();
		const [first] = (await noticesFor(db(), cat, { limit: 5 })).items;
		await db().update(notice).set({ live: false }).where(eq(notice.id, first!.id));
		const plain = await noticesFor(db(), cat, { limit: 50, forAssistant: true });
		expect(plain.items.map((i) => i.id)).not.toContain(first!.id);
		expect((await noticesFor(db(), cat, { limit: 50 })).items.map((i) => i.id)).toContain(
			first!.id
		);
		await db()
			.update(notice)
			.set({ summarisedAt: at(5) })
			.where(eq(notice.id, first!.id));
		expect(
			(await noticesFor(db(), cat, { limit: 50, forAssistant: true })).items.map((i) => i.id)
		).toContain(first!.id);
	});

	describe('the Dashboard', () => {
		it('puts what needs the person first, once, then updates on documents they work on', async () => {
			const { s, cat } = await world();
			const page = await load(cat);
			// A round asking them is in the "Waiting for you" block already: not listed again.
			expect(page.waiting.answer.map((d) => d.id)).toEqual([s.id]);
			expect(page.notices.needs).toEqual([]);
			// Seen there, so it stops counting as new.
			const seen = (await noticesFor(db(), cat, { limit: 20 })).items.find(
				(i) => i.kind === 'needs_answer'
			);
			expect(seen?.unread).toBe(false);
			// And noted as shown, not only read: otherwise its email would still go out (TSK-5A4017).
			const [row] = await db().select().from(notice).where(eq(notice.id, seen!.id));
			expect(row!.pickedUpAt).not.toBeNull();
			// The owner made the document, so news on it is "on documents you work on", unread first seen.
			const owner = await load(s.owner);
			// One row for the document, however many notices it has: the newest, and how many. What still waits for
			// the owner's answer is in Needs you or the Waiting block instead, not in the row.
			const listed = (await noticesFor(db(), s.owner, { limit: 20 })).items.filter(
				(i) => !(i.needsYou && i.stillWaits)
			);
			expect(owner.notices.updates.map((g) => g.documentId)).toEqual([s.id]);
			expect(owner.notices.updates[0]).toMatchObject({
				count: listed.length,
				ids: listed.map((i) => i.id)
			});
			expect(listed.map((i) => i.kind)).toContain('submitted');
		});

		it('keeps updates on other documents behind one link', async () => {
			const { s, vi } = await world();
			const page = await load(vi);
			// The viewer never did anything on it.
			expect(page.notices.updates).toEqual([]);
			expect(page.notices.otherCount).toBeGreaterThan(0);
			expect(page.notices.others).toEqual([]);
			const more = await load(vi, '?others=1');
			expect(more.notices.others.length).toBe(page.notices.otherCount);
			expect(more.notices.others.map((g) => g.documentId)).toEqual([s.id]);
		});

		it('notes that what it shows was picked up', async () => {
			const { s, vi } = await world();
			await load(vi, '?others=1');
			const rows = await db()
				.select({ at: notice.pickedUpAt })
				.from(notice)
				.where(and(eq(notice.accountId, vi), eq(notice.documentId, s.id)));
			expect(rows.length).toBeGreaterThan(0);
			expect(rows.every((r) => r.at !== null)).toBe(true);
		});

		it('opening a notice marks it read for that person only, and only their own', async () => {
			const { s, cat, vi } = await world();
			const mine = (await noticesFor(db(), vi, { limit: 5 })).items[0]!;
			const open = (who: string, id: number) =>
				dashboard.actions.open!({
					locals: { account: { id: who } },
					request: new Request('http://kairan.test/dashboard?/open', {
						method: 'POST',
						body: new URLSearchParams({ notice: String(id) })
					})
				} as never);
			// Someone else's notice: refused, and nothing changes.
			const refused = (await open(cat, mine.id)) as { status: number };
			expect(refused.status).toBe(404);
			expect((await noticesFor(db(), vi, { limit: 5 })).items[0]!.unread).toBe(true);
			// Not a number at all.
			expect(((await open(vi, Number.NaN)) as { status: number }).status).toBe(404);
			// Their own: marked, and they go to the document's activity.
			await expect(open(vi, mine.id)).rejects.toMatchObject({
				status: 303,
				location: `/documents/${s.id}/activity`
			});
			expect((await noticesFor(db(), vi, { limit: 5 })).items[0]!.unread).toBe(false);
			expect((await markRead(db(), vi, mine.id, at(9)))?.readable).toBe(true);
			// Marking it again, or someone else's by the service, changes nothing.
			expect(await markRead(db(), cat, mine.id, at(9))).toBeNull();
			await markPickedUp(db(), cat, [mine.id], at(9));
			const [row] = await db().select().from(notice).where(eq(notice.id, mine.id));
			expect(row!.pickedUpAt).toBeNull();
		});

		it('TSK-0B2A6F opening a row marks the rest of its document read too, and nothing of another document', async () => {
			const { s, vi } = await world();
			const other = await world();
			const all = (await noticesFor(db(), vi, { limit: 50 })).items;
			const here = all.filter((i) => i.documentId === s.id);
			const elsewhere = (await noticesFor(db(), other.vi, { limit: 50 })).items;
			expect(here.length).toBeGreaterThan(0);
			const [newest, ...rest] = here;
			// A row sends the newest and the rest. One of someone else's, and one of another document, ride along.
			const body = new URLSearchParams({ notice: String(newest!.id) });
			for (const id of [...rest.map((i) => i.id), elsewhere[0]!.id])
				body.append('also', String(id));
			const sameAccountElsewhere = all.find((i) => i.documentId !== s.id);
			if (sameAccountElsewhere) body.append('also', String(sameAccountElsewhere.id));
			body.append('also', 'not a number');
			await expect(
				dashboard.actions.open!({
					locals: { account: { id: vi } },
					request: new Request('http://kairan.test/dashboard?/open', { method: 'POST', body })
				} as never)
			).rejects.toMatchObject({ status: 303 });
			const after = (await noticesFor(db(), vi, { limit: 50 })).items;
			expect(after.filter((i) => i.documentId === s.id).every((i) => !i.unread)).toBe(true);
			if (sameAccountElsewhere)
				expect(after.find((i) => i.id === sameAccountElsewhere.id)?.unread).toBe(true);
			// Someone else's notice is theirs alone to mark.
			expect((await noticesFor(db(), other.vi, { limit: 50 })).items[0]!.unread).toBe(true);
		});

		it('TSK-2DAEF9 counts what people did on the reader’s documents by the reader’s own day, one update however many entries, for a team member only', async () => {
			const { s, vi } = await world();
			const zone = 'Asia/Tokyo';
			const today = (a: Activity) => a.days.at(-1)!;
			const on = (a: Activity, day: string) => a.days.find((d) => d.day === day)!.count;
			const sum = (a: Activity) => a.days.reduce((n, d) => n + d.count, 0);
			const first = await activityFor(db(), vi, zone, at(1));
			expect(first.days).toHaveLength(14);
			expect(today(first).day).toBe(dayIn(at(1), zone));
			expect(first.days[0]!.day).toBe('2026-12-03');
			expect(today(first).documents).toContain('Shop rules');

			const note = (
				documentId: string,
				organizationId: string,
				actorLabel: string,
				when: Date
			) => ({
				documentId,
				organizationId,
				type: 'document.note',
				actorLabel,
				at: when,
				after: 'A note.'
			});
			const minuteAgo = new Date(at(1).getTime() - 60_000);
			const other = await shop(['Editor']);
			await record(
				db(),
				[
					// Two entries of one person at one moment: one update.
					note(s.id, s.orgId, 'Ben', minuteAgo),
					note(s.id, s.orgId, 'Ben', minuteAgo),
					// Kairan and the clash checker are not people at work.
					note(s.id, s.orgId, 'Kairan', minuteAgo),
					note(s.id, s.orgId, CLAUDE_CHECKER_LABEL, minuteAgo),
					// Already the 16th in Tokyo, still the 15th in London.
					note(s.id, s.orgId, 'Ben', new Date('2026-12-15T15:30:00Z')),
					// Before the two weeks.
					note(s.id, s.orgId, 'Ben', new Date('2026-11-20T10:00:00Z')),
					// A document the reader cannot read.
					note(other.id, other.orgId, 'Ben', minuteAgo)
				],
				() => Promise.resolve()
			);
			const second = await activityFor(db(), vi, zone, at(1));
			expect(today(second).count).toBe(today(first).count + 2);
			expect(sum(second)).toBe(sum(first) + 2);
			expect(on(second, '2026-12-15')).toBe(0);
			const london = await activityFor(db(), vi, 'Europe/London', at(1));
			expect(on(london, '2026-12-15')).toBe(1);
			expect(second.busiest).toEqual([{ id: s.id, title: 'Shop rules', count: sum(second) }]);

			// The Dashboard shows it to a member, in the zone the browser saved, and to nobody else.
			const view = (member: unknown) =>
				dashboard.load({
					locals: { account: { id: vi }, member },
					cookies: { get: () => zone },
					depends: () => {},
					url: new URL('http://kairan.test/dashboard')
				} as never) as Promise<{ activity: unknown }>;
			expect((await view({ organizationId: 'x' })).activity).toEqual(second);
			expect((await view(null)).activity).toBeNull();
		});
	});

	it('the layout notes the newest notice as shown only on a page that shows it, not the Dashboard', async () => {
		const { vi } = await world();
		const run = (path: string) =>
			layout.load({
				locals: { account: { id: vi }, member: null },
				cookies: { get: () => undefined },
				depends: () => {},
				url: new URL(`http://kairan.test${path}`)
			} as never) as Promise<{ notices: { unread: number; newest: unknown } }>;
		const newest = async () => {
			const id = (await noticesFor(db(), vi, { limit: 1, unreadOnly: true })).items[0]!.id;
			const [row] = await db().select().from(notice).where(eq(notice.id, id));
			return row!;
		};
		const first = await run('/dashboard');
		expect(first.notices.newest).not.toBeNull();
		// The bar is hidden there: nothing was shown, so nothing is noted.
		expect((await newest()).pickedUpAt).toBeNull();
		const second = await run('/documents');
		expect(second.notices.unread).toBe(first.notices.unread);
		expect((await newest()).pickedUpAt).not.toBeNull();
	});

	describe('the stream that tells an open page something is new', () => {
		const call = (account: { id: string } | null) =>
			stream.GET({
				locals: { account },
				request: new Request('http://kairan.test/notices/stream')
			} as never) as Promise<Response> | Response;
		const later = (ms = 30) =>
			new Promise<'quiet'>((resolve) => setTimeout(() => resolve('quiet'), ms));
		// A read that timed out is still waiting: the next call picks it up, so no chunk is lost between them.
		const waiting = new WeakMap<object, Promise<ReadableStreamReadResult<Uint8Array>>>();
		const text = async (reader: ReadableStreamDefaultReader<Uint8Array>) => {
			const read = waiting.get(reader) ?? reader.read();
			waiting.set(reader, read);
			const got = await Promise.race([read, later()]);
			if (got === 'quiet') return got;
			waiting.delete(reader);
			return got.done ? 'closed' : new TextDecoder().decode(got.value);
		};

		it('is 401 without a session', async () => {
			const response = await call(null);
			expect(response.status).toBe(401);
			expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream');
		});

		it('tells each person only their own signal, with no text', async () => {
			const ana = await call({ id: 'ana-stream' });
			const ben = await call({ id: 'ben-stream' });
			expect(ana.status).toBe(200);
			expect(ana.headers.get('content-type')).toBe('text/event-stream');
			expect(ana.headers.get('cache-control')).toBe('no-store');
			const a = ana.body!.getReader();
			const b = ben.body!.getReader();
			expect(await text(a)).toContain('connected');
			expect(await text(b)).toContain('connected');
			publish(['ana-stream']);
			expect(await text(a)).toBe('event: new\ndata: {}\n\n');
			// Ben hears nothing of Ana's.
			expect(await text(b)).toBe('quiet');
			await a.cancel();
			await b.cancel();
		});

		it('takes the person from the session, never from the request', async () => {
			const response = await stream.GET({
				locals: { account: { id: 'cat-stream' } },
				request: new Request('http://kairan.test/notices/stream?account=ana-stream', {
					headers: { 'x-account': 'ana-stream' }
				})
			} as never);
			const reader = response.body!.getReader();
			await text(reader);
			publish(['ana-stream']);
			expect(await text(reader)).toBe('quiet');
			publish(['cat-stream']);
			expect(await text(reader)).toContain('event: new');
			await reader.cancel();
			// The page going away takes the listener with it.
			const hub = (globalThis as Record<symbol, { listeners: Map<string, unknown> }>)[
				Symbol.for('kairan.live.hub')
			]!;
			expect(hub.listeners.has('cat-stream')).toBe(false);
		});

		it('stops listening once the page goes away, closes after ten minutes, and beats now and then', async () => {
			vi.useFakeTimers();
			try {
				const response = await call({ id: 'dan-stream' });
				const reader = response.body!.getReader();
				expect(new TextDecoder().decode((await reader.read()).value)).toContain('connected');
				await vi.advanceTimersByTimeAsync(stream._HEARTBEAT_MS);
				expect(new TextDecoder().decode((await reader.read()).value)).toBe(': still here\n\n');
				const hub = (globalThis as Record<symbol, { listeners: Map<string, unknown> }>)[
					Symbol.for('kairan.live.hub')
				]!;
				expect(hub.listeners.has('dan-stream')).toBe(true);
				const ended = reader.read();
				await vi.advanceTimersByTimeAsync(stream._STREAM_LASTS_MS);
				// What is left is quiet lines, then the end.
				let last = await ended;
				while (!last.done) last = await reader.read();
				expect(last.done).toBe(true);
				// Closed: nobody listens for this person any more.
				expect(hub.listeners.has('dan-stream')).toBe(false);
				expect(stream._STREAM_LASTS_MS).toBe(10 * 60 * 1000);
			} finally {
				vi.useRealTimers();
			}
		});
	});
});
