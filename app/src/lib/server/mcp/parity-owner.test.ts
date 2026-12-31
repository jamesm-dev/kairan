/**
 * TSK-EA9E44 TSK-B935CD TSK-828FA5 (Phase 4 exit criterion): one signed-off scenario, run through the pages'
 * own form actions and through the tools of /mcp, each on a database of its own, leaves the same record.
 * A change is submitted and goes through a round; the owner approves one change and rejects another; someone
 * reopens one line; someone confirms one section at a clock later than the ask, so the ask closes. Events and
 * notices are compared whole, apart from their numbers and the columns that say "through an assistant".
 * Nothing becomes official before the owner's answer, in either run. Overriding stays on the web (ADR-0037
 * rule 12): it is not in this scenario, and `respond` has no such action.
 */
import { asc, gt } from 'drizzle-orm';
import { isActionFailure, isRedirect } from '@sveltejs/kit';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { event, notice } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { openEditor, reviewDraft } from '#lib/server/editor/index.ts';
import { askDue, asksFor } from '#lib/server/freshness/index.ts';
import { setRounds } from '#lib/server/rounds/index.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { reopenView } from '#lib/server/rounds/reopen.ts';
import { sectionsOf } from '#lib/server/editor/sections.ts';
import { shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { call, keyFor } from './call.fixture.ts';

// The pages ask for the database by name; here it is the one the test is driving.
const current: { db?: Db } = {};
vi.mock('#lib/server/db/index.ts', () => ({ getDb: () => Promise.resolve(current.db!) }));

type Editor = typeof import('../../../routes/(app)/documents/[id]/edit/+page.server.ts');
type Review = typeof import('../../../routes/(app)/documents/[id]/edit/review/+page.server.ts');
type Pending = typeof import('../../../routes/(app)/documents/[id]/pending.ts');
type Reopen = typeof import('../../../routes/(app)/documents/[id]/reopen/+page.server.ts');
type Fresh = typeof import('../../../routes/(app)/documents/[id]/fresh/+page.server.ts');

const BEN_TEXT = TEXT.replace('Count the till', 'Count the till twice');
const CAT_TEXT = TEXT.replace('Lock the door', 'Lock the door at six');
const BEN_WHY = 'The till was out by ten pounds on Friday.';
const CAT_WHY = 'The shop closes at six on weekdays.';
const REJECTION = 'Not before the audit is done.';
const REOPEN_WHY = 'It was counted three times on Sunday and that was too slow.';
const REOPEN_WORDS = '2. Count the till twice and sign';
const NOTE = 'Read it again on the shop floor.';

/** What a person says to their assistant: always at least ten characters, never what anyone wrote in Kairan. */
const SAID = [
	'Please agree to that change for me.',
	'Yes, agree to it, I have read it on my phone.',
	'Go ahead and approve that one for me.',
	'No, turn that one down for me, and give my reason.',
	'Yes, I want that line looked at again, please.',
	'Yes, those steps are still right, say so for me.'
];

/** One step of the scenario, done one way or the other. */
type Driver = {
	save(who: string, doc: string, text: string, now: Date): Promise<void>;
	submit(who: string, doc: string, reason: string, now: Date): Promise<void>;
	agree(who: string, doc: string, c: { id: string; revision: number }, now: Date): Promise<void>;
	decide(
		who: string,
		doc: string,
		c: { id: string; revision: number },
		what: 'approve' | 'reject',
		reason: string,
		now: Date
	): Promise<void>;
	reopen(who: string, doc: string, line: string, now: Date): Promise<void>;
	confirm(who: string, doc: string, sections: string[], note: string, now: Date): Promise<void>;
};

describe('the same signed-off scenario through the pages and through the tools (TSK-EA9E44)', () => {
	let web: Opened;
	let tools: Opened;
	let editor: Editor;
	let review: Review;
	let pending: Pending;
	let reopenPage: Reopen;
	let fresh: Fresh;
	beforeAll(async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		web = await openLocal('memory://');
		tools = await openLocal('memory://');
		current.db = web.db;
		editor = await import('../../../routes/(app)/documents/[id]/edit/+page.server.ts');
		review = await import('../../../routes/(app)/documents/[id]/edit/review/+page.server.ts');
		pending = await import('../../../routes/(app)/documents/[id]/pending.ts');
		reopenPage = await import('../../../routes/(app)/documents/[id]/reopen/+page.server.ts');
		fresh = await import('../../../routes/(app)/documents/[id]/fresh/+page.server.ts');
	});
	afterEach(() => vi.setSystemTime(T0));
	afterAll(async () => {
		vi.useRealTimers();
		await web.close();
		await tools.close();
	});

	/** What the browser sends, and what comes back: a redirect or data is "it worked", a failure is refused. */
	async function form(
		who: string,
		doc: string,
		fields: Record<string, string | string[]>,
		run: (e: never) => unknown,
		now: Date
	): Promise<void> {
		vi.setSystemTime(now);
		const data = new FormData();
		for (const [k, v] of Object.entries(fields))
			for (const one of Array.isArray(v) ? v : [v]) data.append(k, one);
		const stub = {
			locals: { account: { id: who } },
			params: { id: doc },
			cookies: { get: () => undefined, set: () => {} },
			request: { formData: () => Promise.resolve(data) }
		} as never;
		try {
			const result: unknown = await run(stub);
			if (isActionFailure(result))
				throw new Error(String((result as { data?: { problem?: string } }).data?.problem));
		} catch (thrown) {
			if (!isRedirect(thrown)) throw thrown;
		}
	}

	const route = (db: Db): Driver => ({
		save: (who, doc, text, now) =>
			openEditor(db, who, doc).then((open) =>
				form(
					who,
					doc,
					{ text, baseVersion: String(open!.document.version) },
					editor.actions.save,
					now
				)
			),
		submit: async (who, doc, reason, now) => {
			const r = (await reviewDraft(db, who, doc))!;
			await form(
				who,
				doc,
				{ reason, baseVersion: String(r.baseVersion), savedAt: r.savedAt },
				review.actions.submit,
				now
			);
		},
		agree: (who, doc, c, now) =>
			form(
				who,
				doc,
				{ change: c.id, revision: String(c.revision), answer: 'agree', reason: '' },
				pending.pendingActions.answer,
				now
			),
		decide: (who, doc, c, what, reason, now) =>
			form(
				who,
				doc,
				{ change: c.id, revision: String(c.revision), reason },
				what === 'approve'
					? pending.pendingActions.ownerApprove
					: pending.pendingActions.ownerReject,
				now
			),
		reopen: async (who, doc, line, now) => {
			const view = (await reopenView(db, who, doc, line))!;
			await form(
				who,
				doc,
				{ line, words: REOPEN_WORDS, reason: REOPEN_WHY, seen: view.seen },
				reopenPage.actions.reopen,
				now
			);
		},
		confirm: (who, doc, sections, note, now) =>
			form(who, doc, { section: sections, note }, fresh.actions.confirm, now)
	});

	/** The same steps through a key each person made on their Account page. */
	const viaTools = (db: Db, keys: Map<string, string>, state: { said: number }): Driver => {
		const tool = async (
			who: string,
			name: string,
			args: Record<string, unknown>,
			now: Date
		): Promise<Record<string, unknown>> => {
			const out = await call(db, keys.get(who)!, name, args, now);
			if (!out.ok) throw new Error(`${name}: ${out.problem}`);
			return out;
		};
		const evidence = () => SAID[state.said++ % SAID.length]!;
		let saved = '';
		return {
			save: async (who, doc, text, now) => {
				const read = await tool(who, 'read_document', { documentId: doc }, now);
				const out = await tool(
					who,
					'save_draft',
					{ documentId: doc, text, baseVersion: read.version },
					now
				);
				saved = out.savedAt as string;
			},
			submit: async (who, doc, reason, now) => {
				await tool(who, 'submit_update', { documentId: doc, reason, savedAt: saved }, now);
			},
			agree: async (who, doc, c, now) => {
				await tool(
					who,
					'respond',
					{
						documentId: doc,
						action: 'agree',
						change: c.id,
						revision: c.revision,
						evidence: evidence()
					},
					now
				);
			},
			decide: async (who, doc, c, what, reason, now) => {
				await tool(
					who,
					'respond',
					{
						documentId: doc,
						action: what === 'approve' ? 'owner_approve' : 'owner_reject',
						change: c.id,
						revision: c.revision,
						reason,
						evidence: evidence()
					},
					now
				);
			},
			reopen: async (who, doc, line, now) => {
				const read = await tool(who, 'request_reopen', { documentId: doc, line }, now);
				await tool(
					who,
					'request_reopen',
					{
						documentId: doc,
						line,
						reason: REOPEN_WHY,
						words: REOPEN_WORDS,
						seen: read.seen,
						evidence: evidence()
					},
					now
				);
			},
			confirm: async (who, doc, sections, note, now) => {
				await tool(
					who,
					'confirm_section',
					{ documentId: doc, sectionIds: sections, note, evidence: evidence() },
					now
				);
			}
		};
	};

	/** Every id (a uuid) replaced by the order it first appears in. */
	function plain(rows: unknown[]): string {
		const seen = new Map<string, number>();
		return JSON.stringify(rows).replace(
			/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
			(id) => {
				if (!seen.has(id)) seen.set(id, seen.size + 1);
				return `#${seen.get(id)}`;
			}
		);
	}

	/**
	 * The scenario on one database: the document asks for sign-off and Ana, an approver, is its owner. Ben and
	 * Cat each change a different step; the owner and Ana agree to both; both still wait for Ana. She approves
	 * Ben's and rejects Cat's. Ben reopens step 2. Months later the owner confirms a step Kairan asked about.
	 */
	async function run(opened: Opened, how: (db: Db, people: Map<string, string>) => Driver) {
		const db = opened.db;
		const { shop, textOf } = shops(() => db);
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [ben, cat, ana] = s.people as [string, string, string];
		await setRounds(db, s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		expect(await setOwner(db, s.owner, s.id, { ownerId: ana }, T0)).toEqual({ ok: true });
		expect(await setSignOff(db, s.owner, s.id, { on: true }, T0)).toEqual({ ok: true });
		const keys = new Map<string, string>();
		for (const [who, name] of [
			[ben, 'Ben’s assistant'],
			[cat, 'Cat’s assistant'],
			[ana, 'Ana’s assistant'],
			[s.owner, 'Owner’s assistant']
		] as const)
			keys.set(who, (await keyFor(db, who, name)).token);
		const people = [s.owner, ben, cat, ana];
		const driver = how(db, keys);
		const start = (await db.select({ id: event.id }).from(event).orderBy(asc(event.id))).at(-1)!.id;

		const minute = (n: number) => new Date(T0.getTime() + n * 60_000);
		await driver.save(ben, s.id, BEN_TEXT, minute(1));
		await driver.submit(ben, s.id, BEN_WHY, minute(2));
		await driver.save(cat, s.id, CAT_TEXT, minute(3));
		await driver.submit(cat, s.id, CAT_WHY, minute(4));

		const waiting = async (who: string, reason: string, now: Date) =>
			(await documentPending(db, who, s.id, { now }))!.waiting.find((c) => c.reason === reason)!;
		// The round: both approvers agree to both changes, one after the other.
		for (const [who, at] of [
			[s.owner, 5],
			[ana, 6]
		] as const) {
			await driver.agree(who, s.id, await waiting(who, BEN_WHY, minute(at)), minute(at));
			await driver.agree(who, s.id, await waiting(who, CAT_WHY, minute(at)), minute(at));
		}
		// Agreed to by everyone asked, yet nothing is official until the owner answers.
		expect(await textOf(s)).toBe(TEXT);
		const benWait = await waiting(ana, BEN_WHY, minute(7));
		const catWait = await waiting(ana, CAT_WHY, minute(7));
		expect(benWait.ownerWait).toMatchObject({ you: true, mayDecide: true });
		expect(catWait.ownerWait).toMatchObject({ you: true, mayDecide: true });

		await driver.decide(ana, s.id, benWait, 'approve', '', minute(8));
		expect(await textOf(s)).toBe(BEN_TEXT);
		await driver.decide(ana, s.id, catWait, 'reject', REJECTION, minute(9));
		expect(await textOf(s)).toBe(BEN_TEXT);

		const line = (await sectionsOf(db, s.id))[1]!.id;
		await driver.reopen(ben, s.id, line, minute(10));

		// Months later Kairan asks about the steps, and the owner confirms the first at a clock after the ask.
		const asked = new Date(T0.getTime() + 200 * 24 * 60 * 60 * 1000);
		expect(await askDue(db, asked)).toBeGreaterThan(0);
		const later = new Date(asked.getTime() + 60 * 60 * 1000);
		const list = (await asksFor(db, s.owner, s.id, later))!.sections;
		const third = list.find((x) => x.text.startsWith('3.'))!;
		expect(list.length).toBeGreaterThan(1);
		await driver.confirm(s.owner, s.id, [third.id], NOTE, later);
		const closed = (await asksFor(db, s.owner, s.id, later))!.sections;
		expect(closed.map((x) => x.id)).not.toContain(third.id);

		const places = new Map((await sectionsOf(db, s.id)).map((l, i) => [l.id, `step ${i + 1}`]));
		const written = await db
			.select({
				id: event.id,
				documentId: event.documentId,
				organizationId: event.organizationId,
				sectionId: event.sectionId,
				type: event.type,
				at: event.at,
				actorLabel: event.actorLabel,
				before: event.before,
				after: event.after,
				reason: event.reason,
				submissionId: event.submissionId,
				place: event.place,
				viaAgent: event.viaAgent,
				agentName: event.agentName,
				evidence: event.evidence
			})
			.from(event)
			.where(gt(event.id, start))
			.orderBy(asc(event.id));
		// Kairan asks about its steps in the order of their ids, which are random: name each step by its place.
		// Which entry each notice belongs to, by what the entry is, not by its number.
		const entryOf = new Map(
			written.map((r) => [
				r.id,
				{
					type: r.type,
					// Kairan's asks are compared among the rows, by place; which ask a person's one notice points at is not fixed.
					step:
						r.type === 'section.freshness_asked'
							? null
							: (r.sectionId && places.get(r.sectionId)) || null,
					change: r.submissionId,
					at: r.at,
					by: r.actorLabel
				}
			])
		);
		const rows = written.map((r) => ({
			...r,
			id: 0,
			sectionId: r.sectionId && (places.get(r.sectionId) ?? r.sectionId)
		}));
		const slots = rows.flatMap((r, i) => (r.type === 'section.freshness_asked' ? [i] : []));
		const asks = slots
			.map((i) => rows[i]!)
			.sort((a, b) => `${a.sectionId}`.localeCompare(`${b.sectionId}`));
		slots.forEach((slot, n) => (rows[slot] = asks[n]!));
		const notices = (await db.select().from(notice).orderBy(asc(notice.id)))
			.filter((n) => n.eventId > start)
			.map((n) => ({
				to: people.indexOf(n.accountId),
				kind: n.kind,
				needsYou: n.needsYou,
				live: n.live,
				at: n.at,
				entry: entryOf.get(n.eventId),
				deadline: n.deadline,
				documentId: n.documentId,
				submissionId: n.submissionId
			}));
		// Kairan's asks go out in the order of random ids: compare notices by what they are, in a fixed order.
		const key = (n: (typeof notices)[number]) =>
			JSON.stringify({ ...n, documentId: 0, submissionId: 0, entry: { ...n.entry, change: 0 } });
		notices.sort((a, b) => key(a).localeCompare(key(b)));
		return { rows, notices };
	}

	it('leaves the same events and the same notices, apart from "via agent"', async () => {
		current.db = web.db;
		const byPage = await run(web, (db) => route(db));
		current.db = tools.db;
		const byTool = await run(tools, (db, keys) => viaTools(db, keys, { said: 0 }));

		const strip = (rows: typeof byPage.rows) =>
			rows.map(({ viaAgent, agentName, evidence, ...rest }) => {
				void viaAgent;
				void agentName;
				void evidence;
				return rest;
			});
		// Something happened at all: every kind of entry this phase adds.
		const types = byPage.rows.map((r) => r.type);
		expect(types).toEqual(
			expect.arrayContaining([
				'change.owner_asked',
				'change.owner_approved',
				'change.owner_rejected',
				'line.reopened',
				'section.freshness_asked',
				'section.confirmed'
			])
		);
		expect(byPage.notices.map((n) => n.kind)).toEqual(
			expect.arrayContaining(['owner_decision', 'fresh_check'])
		);

		expect(plain(strip(byTool.rows))).toBe(plain(strip(byPage.rows)));
		expect(plain(byTool.notices)).toBe(plain(byPage.notices));

		// The pages never mark an entry as an assistant's; the tools mark exactly the people's own.
		expect(
			byPage.rows.every((r) => !r.viaAgent && r.agentName === null && r.evidence === null)
		).toBe(true);
		const marked = byTool.rows.filter((r) => r.viaAgent);
		for (const r of marked) expect(r.agentName).toMatch(/assistant$/);
		for (const type of [
			'change.owner_approved',
			'change.owner_rejected',
			'line.reopened',
			'section.confirmed'
		])
			expect(
				byTool.rows.filter((r) => r.type === type).every((r) => r.viaAgent),
				type
			).toBe(true);
		expect(byTool.rows.filter((r) => r.actorLabel === 'Kairan').every((r) => !r.viaAgent)).toBe(
			true
		);
		// Evidence only where a person said something to their assistant.
		for (const r of byTool.rows) if (r.evidence !== null) expect(SAID).toContain(r.evidence);
		const reopened = byTool.rows.filter((r) => r.type === 'line.reopened');
		expect(reopened).toHaveLength(1);
		expect(SAID).toContain(reopened[0]!.evidence);
		expect(reopened[0]!.reason).toBe(REOPEN_WHY);
	});
});
