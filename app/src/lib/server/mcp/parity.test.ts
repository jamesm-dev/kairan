/**
 * TSK-6445E2 (Phase 3 exit criterion 2): one scenario run through the website's own form actions and
 * through the tools of /mcp, each on a database of its own, leaves the same record. The events are
 * compared whole, apart from their numbers and the three columns that say "through an
 * assistant" (via_agent, agent_name, evidence), which only the tool run fills in.
 *
 * Every step is driven for real on both sides: the route side calls the page's own action with a stand-in
 * for the request (the form fields a browser sends); the tool side sends the JSON-RPC call to the handler.
 * Where a step reads what the page showed (a change's revision, a clash's `seen` text) both sides read it
 * from the same service the page and get_pending both use (`documentPending`).
 */
import { asc, gt } from 'drizzle-orm';
import { isActionFailure, isRedirect } from '@sveltejs/kit';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { event, notice } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { openEditor, reviewDraft } from '#lib/server/editor/index.ts';
import { setRounds } from '#lib/server/rounds/index.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { shops, T0 } from '#lib/server/rounds/shop.fixture.ts';
import { call, keyFor } from './call.fixture.ts';

// The pages ask for the database by name; here it is the one the test is driving.
const current: { db?: Db } = {};
vi.mock('#lib/server/db/index.ts', () => ({ getDb: () => Promise.resolve(current.db!) }));

type Editor = typeof import('../../../routes/(app)/documents/[id]/edit/+page.server.ts');
type Review = typeof import('../../../routes/(app)/documents/[id]/edit/review/+page.server.ts');
type Pending = typeof import('../../../routes/(app)/documents/[id]/pending.ts');

const BEN_TEXT = '1. Open the shop\n2. Count the till twice\n3. Lock the door at six\n';
const CAT_TEXT =
	'1. Open the shop\n2. Count the till with a witness\n3. Lock the door and the safe\n';
const BEN_WHY = 'The till was out by ten pounds on Friday.';
const CAT_WHY = 'Two people should always see the money counted.';
const OBJECTION = 'A witness is too much for a small shop.';

/** What a person says to their assistant: always at least ten characters, never what anyone wrote in Kairan. */
const SAID = [
	'Yes, please keep my version of that step.',
	'Yes, take the other version of that step, I am happy with it.',
	'Please agree to that change for me.',
	'Please object to that one for me, and give my reason.'
];

/** One step of the scenario, done one way or the other. */
type Driver = {
	save(who: string, doc: string, text: string, now: Date): Promise<void>;
	submit(who: string, doc: string, reason: string, now: Date): Promise<void>;
	answer(
		who: string,
		doc: string,
		c: { id: string; revision: number },
		answer: 'agree' | 'object',
		reason: string,
		now: Date
	): Promise<void>;
	keep(who: string, doc: string, c: { id: string; seen: string }, now: Date): Promise<void>;
	accept(
		who: string,
		doc: string,
		c: { id: string; seen: string },
		take: string,
		now: Date
	): Promise<void>;
};

describe('the same scenario through the pages and through the tools (TSK-6445E2)', () => {
	let web: Opened;
	let tools: Opened;
	let editor: Editor;
	let review: Review;
	let pending: Pending;
	beforeAll(async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		web = await openLocal('memory://');
		tools = await openLocal('memory://');
		current.db = web.db;
		editor = await import('../../../routes/(app)/documents/[id]/edit/+page.server.ts');
		review = await import('../../../routes/(app)/documents/[id]/edit/review/+page.server.ts');
		pending = await import('../../../routes/(app)/documents/[id]/pending.ts');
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
		fields: Record<string, string>,
		run: (e: never) => unknown,
		now: Date
	): Promise<void> {
		vi.setSystemTime(now);
		const data = new FormData();
		for (const [k, v] of Object.entries(fields)) data.set(k, v);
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
		answer: (who, doc, c, answer, reason, now) =>
			form(
				who,
				doc,
				{ change: c.id, revision: String(c.revision), answer, reason },
				pending.pendingActions.answer,
				now
			),
		keep: (who, doc, c, now) =>
			form(who, doc, { clash: c.id, seen: c.seen }, pending.pendingActions.keep, now),
		accept: (who, doc, c, take, now) =>
			form(who, doc, { clash: c.id, seen: c.seen, take }, pending.pendingActions.take, now)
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
			answer: async (who, doc, c, answer, reason, now) => {
				await tool(
					who,
					'respond',
					{
						documentId: doc,
						action: answer,
						change: c.id,
						revision: c.revision,
						reason,
						evidence: evidence()
					},
					now
				);
			},
			keep: async (who, doc, c, now) => {
				await tool(
					who,
					'respond',
					{
						documentId: doc,
						action: 'keep',
						clashKind: 'step',
						clash: c.id,
						seen: c.seen,
						evidence: evidence()
					},
					now
				);
			},
			accept: async (who, doc, c, take, now) => {
				await tool(
					who,
					'respond',
					{
						documentId: doc,
						action: 'accept',
						clashKind: 'step',
						clash: c.id,
						seen: c.seen,
						change: take,
						evidence: evidence()
					},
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
	 * The scenario on one database: Ben and Cat each write a change to steps 2 and 3, so they clash on both;
	 * Ben keeps his own version of step 2 and accepts Cat's of step 3; Ana, who approves, agrees to Ben's
	 * change and objects to Cat's, with a reason. Returns what the record says about it.
	 */
	async function run(opened: Opened, how: (db: Db, people: Map<string, string>) => Driver) {
		const db = opened.db;
		const { shop } = shops(() => db);
		const s = await shop(['Editor', 'Editor', 'Approver']);
		const [ben, cat, ana] = s.people as [string, string, string];
		await setRounds(db, s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		const keys = new Map<string, string>();
		for (const [who, name] of [
			[ben, 'Ben’s assistant'],
			[cat, 'Cat’s assistant'],
			[ana, 'Ana’s assistant']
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

		const clashes = async (who: string, now: Date) =>
			(await documentPending(db, who, s.id, { now }))!.clashes.filter((c) => !c.found && c.forYou);
		const mine = await clashes(ben, minute(5));
		expect(mine.length).toBe(2);
		await driver.keep(ben, s.id, mine[0]!, minute(5));
		const rest = await clashes(ben, minute(6));
		expect(rest.length).toBe(1);
		const theirs = rest[0]!.versions.find((v) => !v.you)!.change;
		await driver.accept(ben, s.id, rest[0]!, theirs, minute(6));

		const waiting = async (reason: string) =>
			(await documentPending(db, ana, s.id, { now: minute(7) }))!.waiting.find(
				(c) => c.reason === reason
			)!;
		const benChange = await waiting(BEN_WHY);
		await driver.answer(ana, s.id, benChange, 'agree', '', minute(7));
		const catChange = await waiting(CAT_WHY);
		await driver.answer(ana, s.id, catChange, 'object', OBJECTION, minute(8));

		const rows = await db
			.select({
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
		const notices = (await db.select().from(notice).orderBy(asc(notice.id)))
			.filter((n) => n.eventId > start)
			.map((n) => ({
				to: people.indexOf(n.accountId),
				kind: n.kind,
				needsYou: n.needsYou,
				live: n.live,
				at: n.at,
				deadline: n.deadline,
				documentId: n.documentId,
				submissionId: n.submissionId
			}));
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
		// Something happened at all: submissions, answers, a clash kept and one accepted.
		const types = byPage.rows.map((r) => r.type);
		expect(types).toEqual(expect.arrayContaining(['clash.kept', 'clash.accepted']));
		expect(types.length).toBeGreaterThan(8);

		expect(plain(strip(byTool.rows))).toBe(plain(strip(byPage.rows)));
		expect(plain(byTool.notices)).toBe(plain(byPage.notices));

		// The pages never mark an entry as an assistant's; the tools mark exactly the people's own.
		expect(
			byPage.rows.every((r) => !r.viaAgent && r.agentName === null && r.evidence === null)
		).toBe(true);
		const marked = byTool.rows.filter((r) => r.viaAgent);
		expect(marked.length).toBeGreaterThan(4);
		for (const r of marked) expect(r.agentName).toMatch(/assistant$/);
		expect(byTool.rows.filter((r) => r.actorLabel === 'Kairan').every((r) => !r.viaAgent)).toBe(
			true
		);
		// Evidence only where an answer was given through respond.
		for (const r of byTool.rows) if (r.evidence !== null) expect(SAID).toContain(r.evidence);
		expect(byTool.rows.some((r) => r.evidence !== null)).toBe(true);
	});
});
