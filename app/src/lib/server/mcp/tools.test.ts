/**
 * TSK-933A6D, TSK-AC91E3, TSK-6DD243, TSK-7162F8, TSK-6A5C61, TSK-AD356A: what an assistant can do through
 * /mcp, and what the record says about it afterwards.
 */
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { document, event, notice, section } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { discardIfUnchanged } from '#lib/server/agents/drafts.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { lineRecord } from '#lib/server/documents/line.ts';
import { setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { openEditor, saveDraft } from '#lib/server/editor/index.ts';
import { askDue } from '#lib/server/freshness/index.ts';
import { answerChange } from '#lib/server/rounds/index.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { at, shops, T0 } from '#lib/server/rounds/shop.fixture.ts';
import { createAccount } from '#lib/server/accounts/index.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { createInvite, joinWithInvite, NOT_FOUND, removeMember } from '#lib/server/team/index.ts';
import { call, keyFor, post, rpc } from './call.fixture.ts';

const CHANGED = '1. Open the shop\n2. Count the till twice\n3. Lock the door\n';
const BEN_WHY = 'The till was out by ten pounds on Friday.';

describe('the tools an assistant has', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const world = shops(db);

	/** A gated team: Ben writes, Ana approves (and so does the owner), a stranger is in another team. */
	async function team() {
		const s = await world.shop(['Editor', 'Approver']);
		const [ben, ana] = s.people as [string, string];
		const stranger = (await world.shop([], { gated: false })).owner;
		const keys = {
			ben: await keyFor(db(), ben, 'Ben’s helper'),
			ana: await keyFor(db(), ana, 'Ana’s helper'),
			owner: await keyFor(db(), s.owner, 'Owner’s helper'),
			stranger: await keyFor(db(), stranger, 'Stranger’s helper')
		};
		return { s, ben, ana, stranger, keys };
	}
	const entries = async (documentId: string) =>
		db().select().from(event).where(eq(event.documentId, documentId)).orderBy(asc(event.id));

	it('list_documents shows the person their own team’s documents, and no one else’s', async () => {
		const { s, keys } = await team();
		const mine = await call(db(), keys.ben.token, 'list_documents');
		expect(mine.ok).toBe(true);
		expect(
			(mine.documents as { documentId: string; title: string }[]).map((d) => d.documentId)
		).toContain(s.id);
		const theirs = await call(db(), keys.stranger.token, 'list_documents');
		expect(JSON.stringify(theirs.documents)).not.toContain(s.id);
	});

	it('read_document gives the official lines with their ids, and what the person may do', async () => {
		const { s, keys } = await team();
		const read = await call(db(), keys.ben.token, 'read_document', { documentId: s.id });
		expect(read).toMatchObject({ ok: true, title: 'Shop rules', version: 1, hasDraft: false });
		const lines = read.lines as { line: string; text: string }[];
		expect(lines.map((l) => l.text).join('')).toBe(await world.textOf(s));
		expect(read.youMay).toContain('doc:edit');
		expect(read.openClashes).toEqual([]);
	});

	describe('a clash between two waiting changes to one step (clashKind "step")', () => {
		/** Ben and Cat each change line 2; Ana approves. Whoever acts holds a key. */
		async function clash() {
			const s = await world.shop(['Editor', 'Editor', 'Approver']);
			const [ben, cat] = s.people as [string, string, string];
			const key = async (who: string, name: string) => (await keyFor(db(), who, name)).token;
			const keys = { ben: await key(ben, 'Ben’s helper'), cat: await key(cat, 'Cat’s helper') };
			const text = (line: string) => '1. Open the shop\n2. ' + line + '\n3. Lock the door\n';
			expect(
				(await world.submit(s, ben, text('Count the till twice'), 'Ben’s reason', at(1))).ok
			).toBe(true);
			expect(
				(await world.submit(s, cat, text('Count the till with a witness'), 'Cat’s reason', at(2)))
					.ok
			).toBe(true);
			const pending = await call(db(), keys.ben, 'get_pending');
			const doc = (pending.documents as { clashes: Record<string, unknown>[] }[])[0]!;
			const open = doc.clashes.find((c) => c.clashKind === 'step')!;
			expect(open).toBeTruthy();
			const versions = open.versions as { change: string; you: boolean; words: string }[];
			return {
				s,
				keys,
				open,
				mine: versions.find((v) => v.you)!,
				theirs: versions.find((v) => !v.you)!,
				base: { documentId: s.id, clashKind: 'step', clash: open.clash, seen: open.seen }
			};
		}
		const said = 'Please do that for me, it is what I decided.';
		/** The entries a call wrote, with the ones by this person's own label. */
		const written = async (documentId: string, after: number) =>
			(await entries(documentId)).filter((e) => e.id > after && e.actorLabel !== 'Kairan');

		it('keep records the answer as the person’s, via the key', async () => {
			const c = await clash();
			const last = (await entries(c.s.id)).at(-1)!.id;
			const out = await call(db(), c.keys.ben, 'respond', {
				...c.base,
				action: 'keep',
				evidence: said
			});
			expect(out.ok, out.problem).toBe(true);
			const wrote = await written(c.s.id, last);
			expect(wrote.map((e) => e.type)).toEqual(['clash.kept']);
			expect(wrote[0]).toMatchObject({ viaAgent: true, agentName: 'Ben’s helper', evidence: said });
		});

		it('accept takes the other version, via the key', async () => {
			const c = await clash();
			const last = (await entries(c.s.id)).at(-1)!.id;
			const out = await call(db(), c.keys.ben, 'respond', {
				...c.base,
				action: 'accept',
				change: c.theirs.change,
				evidence: said
			});
			expect(out.ok, out.problem).toBe(true);
			const wrote = await written(c.s.id, last);
			expect(wrote.length).toBeGreaterThan(0);
			expect(wrote.map((e) => e.type)).toContain('clash.accepted');
			for (const e of wrote) expect(e).toMatchObject({ viaAgent: true, agentName: 'Ben’s helper' });
		});

		it('combine writes the person’s own version into their change, via the key', async () => {
			const c = await clash();
			const last = (await entries(c.s.id)).at(-1)!.id;
			const out = await call(db(), c.keys.ben, 'respond', {
				...c.base,
				action: 'combine',
				change: c.mine.change,
				words: '2. Count the till twice, with a witness',
				evidence: said
			});
			expect(out.ok, out.problem).toBe(true);
			const wrote = await written(c.s.id, last);
			expect(wrote.map((e) => e.type)).toContain('clash.combined');
			for (const e of wrote) expect(e).toMatchObject({ viaAgent: true, agentName: 'Ben’s helper' });
		});

		it('refuses a mismatched kind and a step the person was not shown', async () => {
			const c = await clash();
			const before = (await entries(c.s.id)).length;
			expect(
				(
					await call(db(), c.keys.ben, 'respond', {
						...c.base,
						clashKind: 'found',
						action: 'keep',
						evidence: said
					})
				).ok
			).toBe(false);
			expect(
				(
					await call(db(), c.keys.ben, 'respond', {
						...c.base,
						seen: 'something else',
						action: 'keep',
						evidence: said
					})
				).ok
			).toBe(false);
			expect((await entries(c.s.id)).length).toBe(before);
		});
	});

	it('refuses an old assistant text when the document moved on since it was read, as the web editor does', async () => {
		const s = await world.shop(['Editor'], { gated: false });
		const [ben] = s.people as [string];
		const key = await keyFor(db(), ben, 'Ben’s helper');
		const read = await call(db(), key.token, 'read_document', { documentId: s.id });
		expect(read.version).toBe(1);
		// Someone else's change becomes official meanwhile.
		const theirs = '1. Open the shop early\n2. Count the till\n3. Lock the door\n';
		expect((await world.submit(s, s.owner, theirs, 'Earlier is better.', at(1))).ok).toBe(true);
		expect(await world.versionOf(s.id)).toBe(2);

		const before = await world.textOf(s);
		// Needs the version read, on both tools.
		expect(
			(await call(db(), key.token, 'save_draft', { documentId: s.id, text: CHANGED })).ok
		).toBe(false);
		// Written from version 1 when the document is at 2: nothing is saved, and there is no draft to send.
		const saved = await call(db(), key.token, 'save_draft', {
			documentId: s.id,
			text: CHANGED,
			baseVersion: 1
		});
		expect(saved.ok).toBe(false);
		expect((await openEditor(db(), ben, s.id))?.draft).toBeNull();
		const sendOld = await call(db(), key.token, 'submit_update', {
			documentId: s.id,
			reason: 'Twice is safer.',
			savedAt: saved.savedAt
		});
		expect(sendOld.ok).toBe(false);
		const withText = await call(db(), key.token, 'submit_update', {
			documentId: s.id,
			reason: 'Twice is safer.',
			text: CHANGED,
			baseVersion: 1
		});
		expect(withText.ok).toBe(false);
		expect(
			(
				await call(db(), key.token, 'submit_update', {
					documentId: s.id,
					reason: 'x',
					text: CHANGED
				})
			).ok
		).toBe(false);
		// The other person's official change stands.
		expect(await world.textOf(s)).toBe(before);
		expect(before).toContain('early');

		// The person saves a draft of their own in the browser, on version 2. The assistant's text from version 1
		// must not replace it with version 1 words on a version 2 base.
		await saveDraft(db(), ben, s.id, { text: CHANGED, baseVersion: 2 }, at(2));
		const mine = (await openEditor(db(), ben, s.id))!.draft!;
		const clobber = await call(db(), key.token, 'submit_update', {
			documentId: s.id,
			reason: 'Twice is safer.',
			text: '1. Open the shop\n2. Count the till twice\n3. Lock the door\n',
			baseVersion: 1
		});
		expect(clobber.ok).toBe(false);
		expect((await openEditor(db(), ben, s.id))!.draft).toEqual(mine);
		expect(await world.textOf(s)).toBe(before);

		// Read again and write again: it goes in.
		const fresh = '1. Open the shop early\n2. Count the till twice\n3. Lock the door\n';
		const sent = await call(db(), key.token, 'submit_update', {
			documentId: s.id,
			reason: 'Twice is safer.',
			text: fresh,
			baseVersion: 2
		});
		expect(sent).toMatchObject({ ok: true, submitted: true, version: 3 });
		expect(await world.textOf(s)).toBe(fresh);
	});

	it('replaces an older plain draft by text written from the newest version, and keeps nothing on the old base', async () => {
		const s = await world.shop(['Editor'], { gated: false });
		const [ben] = s.people as [string];
		const key = await keyFor(db(), ben, 'Ben’s helper');
		await saveDraft(db(), ben, s.id, { text: CHANGED, baseVersion: 1 }, at(1));
		expect(
			(
				await world.submit(
					s,
					s.owner,
					'1. Open early\n2. Count the till\n3. Lock the door\n',
					'Earlier.',
					at(2)
				)
			).ok
		).toBe(true);
		const fresh = '1. Open early\n2. Count the till twice\n3. Lock the door\n';
		const saved = await call(db(), key.token, 'save_draft', {
			documentId: s.id,
			text: fresh,
			baseVersion: 2
		});
		expect(saved).toMatchObject({ ok: true, basedOnVersion: 2, currentVersion: 2 });
		const mine = (await openEditor(db(), ben, s.id))!.draft!;
		expect(mine).toMatchObject({ text: fresh, baseVersion: 2 });
	});

	it('takes back its own draft only while it is unchanged: one the person saved meanwhile stays', async () => {
		const s = await world.shop(['Editor'], { gated: false });
		const [ben] = s.people as [string];
		await saveDraft(db(), ben, s.id, { text: CHANGED, baseVersion: 1 }, at(1));
		const mine = (await openEditor(db(), ben, s.id))!.draft!;
		// The person saves again, in the browser, before the assistant's takes-back arrives.
		await saveDraft(db(), ben, s.id, { text: CHANGED + 'More.\n', baseVersion: 1 }, at(2));
		expect(await discardIfUnchanged(db(), ben, s.id, mine)).toBe(false);
		const kept = (await openEditor(db(), ben, s.id))!.draft!;
		expect(kept.text).toBe(CHANGED + 'More.\n');
		expect(await discardIfUnchanged(db(), ben, s.id, kept)).toBe(true);
		expect((await openEditor(db(), ben, s.id))!.draft).toBeNull();
	});

	it('TSK-78C2C6 B3 a line that is no id is not found, and nothing typed reaches the database or the log', async () => {
		const { s, keys } = await team();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			for (const line of ['x', 'MARKER typed by a helper\nforged log line', '', ' '.repeat(40)]) {
				expect(
					await call(db(), keys.ben.token, 'get_decision_record', { documentId: s.id, line })
				).toMatchObject({ ok: false, problem: NOT_FOUND, isError: true });
			}
			expect(logged).not.toHaveBeenCalled();
		} finally {
			logged.mockRestore();
		}
	});

	it('answers an outsider, a stranger and an unknown document with one and the same not found', async () => {
		const { s, keys } = await team();
		const missing = await call(db(), keys.ben.token, 'read_document', {
			documentId: '00000000-0000-4000-8000-000000000000'
		});
		expect(missing).toMatchObject({ ok: false, problem: NOT_FOUND, isError: true });
		for (const who of [keys.stranger, keys.ben]) {
			for (const [tool, args] of [
				['read_document', { documentId: '00000000-0000-4000-8000-000000000000' }],
				['get_decision_record', { documentId: '00000000-0000-4000-8000-000000000000', line: 'x' }]
			] as const) {
				expect(await call(db(), who.token, tool, args)).toEqual(
					await call(db(), keys.ben.token, tool, args)
				);
			}
		}
		for (const [tool, args] of [
			['read_document', { documentId: s.id }],
			['get_decision_record', { documentId: s.id, line: '00000000-0000-4000-8000-000000000000' }]
		] as const) {
			expect(await call(db(), keys.stranger.token, tool, args)).toEqual(
				await call(db(), keys.stranger.token, tool, {
					...args,
					documentId: '00000000-0000-4000-8000-000000000001'
				})
			);
		}
		expect(
			await call(db(), keys.stranger.token, 'read_document', { documentId: 'not-an-id' })
		).toEqual(missing);
	});

	it('ADR-0044 a member’s own solo document, made before joining, is not there for any tool', async () => {
		const s = await world.shop(['Editor']);
		const made = await createAccount(
			db(),
			{
				email: `solo-mcp-${Math.random().toString(36).slice(2, 8)}@example.com`,
				password: 'correct horse battery',
				confirm: 'correct horse battery'
			},
			T0,
			'solo-mcp'
		);
		if (!made.ok) throw new Error('account not made');
		const me = made.account.id;
		const mine = await createDocument(
			db(),
			me,
			{ title: 'My own plan', text: '# Plan\n\n1. Mine alone.\n', departmentIds: [] },
			at(1)
		);
		if (!mine.ok) throw new Error(mine.problem);
		const link = await createInvite(db(), s.owner, await s.roleId('Editor'), T0);
		if (!link.ok) throw new Error(link.problem);
		expect((await joinWithInvite(db(), me, link.token, at(2))).ok).toBe(true);
		const key = await keyFor(db(), me, 'My helper');
		const missing = await call(db(), key.token, 'read_document', {
			documentId: '00000000-0000-4000-8000-000000000000'
		});
		for (const [tool, args] of [
			['read_document', { documentId: mine.id }],
			[
				'get_decision_record',
				{ documentId: mine.id, line: '00000000-0000-4000-8000-000000000000' }
			],
			['save_draft', { documentId: mine.id, text: '# Plan\n\n1. Changed.\n', baseVersion: 1 }],
			['confirm_section', { documentId: mine.id }]
		] as const) {
			expect(await call(db(), key.token, tool, args), tool).toEqual(missing);
		}
		const listed = await call(db(), key.token, 'list_documents');
		expect(JSON.stringify(listed.documents)).not.toContain(mine.id);
		// The team's own document is still there for the same key.
		expect((await call(db(), key.token, 'read_document', { documentId: s.id })).ok).toBe(true);
	});

	it('ADR-0044 every tool names a document only as documentId, the one name the solo guard reads', async () => {
		const s = await world.shop(['Editor']);
		const key = await keyFor(db(), s.owner, 'Lister');
		const listed = await post(db(), rpc('tools/list'), { token: key.token });
		const tools = (
			listed.body as {
				result: {
					tools: { name: string; inputSchema?: { properties?: Record<string, unknown> } }[];
				};
			}
		).result.tools;
		expect(tools.length).toBeGreaterThan(0);
		// A tool that took a document under another name would pass a solo document by the guard in server.ts.
		for (const tool of tools) {
			const names = Object.keys(tool.inputSchema?.properties ?? {});
			expect(
				names.filter((n) => /doc/i.test(n) && n !== 'documentId'),
				tool.name
			).toEqual([]);
		}
	});

	it('save_draft keeps a private draft and writes nothing in the record; a stranger cannot', async () => {
		const { s, ben, keys } = await team();
		const before = (await entries(s.id)).length;
		const saved = await call(db(), keys.ben.token, 'save_draft', {
			documentId: s.id,
			text: CHANGED,
			baseVersion: 1
		});
		expect(saved).toMatchObject({ ok: true, saved: true, basedOnVersion: 1 });
		expect((await openEditor(db(), ben, s.id))?.draft?.text).toBe(CHANGED);
		expect((await entries(s.id)).length).toBe(before);
		expect(
			await call(db(), keys.stranger.token, 'save_draft', {
				documentId: s.id,
				text: CHANGED,
				baseVersion: 1
			})
		).toMatchObject({ ok: false, problem: NOT_FOUND });
		expect(await call(db(), keys.ana.token, 'read_document', { documentId: s.id })).toMatchObject({
			hasDraft: false
		});
	});

	it('submit_update needs a reason, and sends the change in as the person’s own, via the key', async () => {
		const { s, keys } = await team();
		const last = (await entries(s.id)).at(-1)!.id;
		const noReason = await call(db(), keys.ben.token, 'submit_update', {
			documentId: s.id,
			reason: '  ',
			text: CHANGED,
			baseVersion: 1
		});
		expect(noReason).toMatchObject({ ok: false, problem: 'Say why you are making this change.' });
		const sent = await call(db(), keys.ben.token, 'submit_update', {
			documentId: s.id,
			reason: BEN_WHY,
			text: CHANGED,
			baseVersion: 1
		});
		expect(sent).toMatchObject({ ok: true, submitted: true, waitingForAgreement: true });
		const written = (await entries(s.id)).filter((e) => e.id > last);
		expect(written.length).toBeGreaterThan(0);
		const own = written.filter(
			(e) => e.actorLabel !== 'Kairan' && !e.actorLabel.startsWith('Checker')
		);
		expect(own.length).toBeGreaterThan(0);
		for (const e of own) {
			expect(e).toMatchObject({ viaAgent: true, agentName: 'Ben’s helper', evidence: null });
		}
		// Whatever Kairan itself wrote in the same call is its own, never marked.
		for (const e of written.filter((e) => !own.includes(e)))
			expect(e).toMatchObject({ viaAgent: false, agentName: null, evidence: null });
		// No draft is left to send twice; the same call again says so.
		expect(
			await call(db(), keys.ben.token, 'submit_update', { documentId: s.id, reason: BEN_WHY })
		).toMatchObject({ ok: false });
	});

	it('get_pending shows Ana what waits for her, with what respond needs sent back; Ben, who wrote it, sees none', async () => {
		const { s, keys } = await team();
		await call(db(), keys.ben.token, 'submit_update', {
			documentId: s.id,
			reason: BEN_WHY,
			text: CHANGED,
			baseVersion: 1
		});
		const ana = await call(db(), keys.ana.token, 'get_pending');
		expect(ana.ok).toBe(true);
		expect(ana.more).toBe(false);
		const docs = ana.documents as {
			documentId: string;
			toAnswer: {
				change: string;
				revision: number;
				reason: string;
				by: string;
				steps: { now: string }[];
			}[];
		}[];
		expect(docs).toHaveLength(1);
		const only = docs[0]!;
		expect(only.documentId).toBe(s.id);
		expect(only.toAnswer).toHaveLength(1);
		expect(only.toAnswer[0]).toMatchObject({ reason: BEN_WHY, revision: 1 });
		expect(only.toAnswer[0]!.steps[0]!.now).toContain('twice');
		expect((await call(db(), keys.ben.token, 'get_pending')).documents).toEqual([]);
	});

	it('respond needs the person’s own words: missing, short, or copied from what was written is refused, and changes nothing', async () => {
		const { s, keys } = await team();
		await call(db(), keys.ben.token, 'submit_update', {
			documentId: s.id,
			reason: BEN_WHY,
			text: CHANGED,
			baseVersion: 1
		});
		const change = await world.only(s);
		const before = (await entries(s.id)).length;
		const ask = (evidence: unknown) =>
			call(db(), keys.ana.token, 'respond', {
				documentId: s.id,
				action: 'agree',
				change: change.id,
				revision: change.revision,
				...(evidence === undefined ? {} : { evidence })
			});
		for (const bad of [
			undefined,
			'',
			'yes',
			'         yes   ',
			// What Ben wrote, whole or in part, however it is dressed up.
			BEN_WHY,
			'the till was out by ten pounds',
			`ana said: ${BEN_WHY.toUpperCase()}`,
			// What is in the document, and what a notice says.
			'Count the till',
			'2. Count the till twice',
			'Needs your answer',
			'Shop rules'
		]) {
			const out = await ask(bad);
			expect(out.ok, String(bad)).toBe(false);
			expect(out.isError).toBe(true);
		}
		expect((await entries(s.id)).length).toBe(before);
		// An outsider with perfect words is told what a missing document is told.
		const stranger = await call(db(), keys.stranger.token, 'respond', {
			documentId: s.id,
			action: 'agree',
			change: change.id,
			revision: 1,
			evidence: 'Yes, I looked at it and it is fine to agree.'
		});
		expect(stranger).toMatchObject({ ok: false, problem: NOT_FOUND });
	});

	it('respond records the answer as the person’s, via the key, with their words kept for them alone', async () => {
		const { s, ben, ana, keys } = await team();
		await call(db(), keys.ben.token, 'submit_update', {
			documentId: s.id,
			reason: BEN_WHY,
			text: CHANGED,
			baseVersion: 1
		});
		const change = await world.only(s);
		const words = 'I read it and I am happy with that, go ahead and agree for me.';
		const out = await call(db(), keys.ana.token, 'respond', {
			documentId: s.id,
			action: 'agree',
			change: change.id,
			revision: change.revision,
			evidence: `  ${words}  `
		});
		expect(out).toMatchObject({ ok: true, answered: 'agree' });
		const answered = (await entries(s.id)).filter((e) => e.type === 'change.answered');
		expect(answered).toHaveLength(1);
		expect(answered[0]).toMatchObject({
			viaAgent: true,
			agentName: 'Ana’s helper',
			evidence: words,
			after: 'agree'
		});

		// Nobody else is marked: Ben's own entries are via his key, Kairan's own writes are unmarked.
		for (const e of await entries(s.id)) {
			if (e.id === answered[0]!.id) continue;
			expect(e.evidence, e.type).toBeNull();
			if (e.actorLabel === 'Kairan') expect(e.viaAgent).toBe(false);
		}

		// The words reach no reader: not History, not Pending, not the line's record, not either person's tools.
		const lineId = (await db().select().from(section).where(eq(section.documentId, s.id)))[1]!.id;
		for (const reader of [ben, ana, s.owner]) {
			const seen = JSON.stringify([
				await documentHistory(db(), reader, s.id),
				await documentPending(db(), reader, s.id),
				await lineRecord(db(), reader, s.id, lineId)
			]);
			expect(seen).not.toContain(words);
		}
		for (const key of [keys.ben, keys.ana, keys.owner]) {
			for (const [tool, args] of [
				['read_document', { documentId: s.id }],
				['get_decision_record', { documentId: s.id, line: lineId }],
				['get_pending', {}]
			] as const)
				expect(JSON.stringify(await call(db(), key.token, tool, args))).not.toContain(words);
		}
	});

	it('marks only the acting person’s entries: another person answering the web way is not marked', async () => {
		const { s, ana, keys } = await team();
		await call(db(), keys.ben.token, 'submit_update', {
			documentId: s.id,
			reason: BEN_WHY,
			text: CHANGED,
			baseVersion: 1
		});
		const change = await world.only(s);
		// The owner answers by key; Ana answers the way a web page does, with no key in play.
		const out = await call(db(), keys.owner.token, 'respond', {
			documentId: s.id,
			action: 'agree',
			change: change.id,
			revision: change.revision,
			evidence: 'Agree to it from me, I have read the change.'
		});
		expect(out.ok).toBe(true);
		const web = await answerChange(
			db(),
			ana,
			s.id,
			{ submissionId: change.id, revision: change.revision, answer: 'agree' },
			at(3)
		);
		expect(web.ok).toBe(true);
		const answered = (await entries(s.id)).filter((e) => e.type === 'change.answered');
		expect(answered.map((e) => e.viaAgent).sort()).toEqual([false, true]);
		expect(answered.find((e) => !e.viaAgent)).toMatchObject({ agentName: null, evidence: null });
		// The round ended with the last answer: what Kairan wrote then is Kairan's, not the key's.
		const official = (await entries(s.id)).filter((e) => e.actorLabel === 'Kairan');
		for (const e of official)
			expect(e).toMatchObject({ viaAgent: false, agentName: null, evidence: null });
	});

	it('respond to an objection needs a reason; a missing reason changes nothing', async () => {
		const { s, keys } = await team();
		await call(db(), keys.ben.token, 'submit_update', {
			documentId: s.id,
			reason: BEN_WHY,
			text: CHANGED,
			baseVersion: 1
		});
		const change = await world.only(s);
		const before = (await entries(s.id)).length;
		const bare = await call(db(), keys.ana.token, 'respond', {
			documentId: s.id,
			action: 'object',
			change: change.id,
			revision: change.revision,
			evidence: 'Tell them I do not want this, I think it is too soon.'
		});
		expect(bare).toMatchObject({ ok: false, problem: 'Say why you object.' });
		expect((await entries(s.id)).length).toBe(before);
		const given = await call(db(), keys.ana.token, 'respond', {
			documentId: s.id,
			action: 'object',
			change: change.id,
			revision: change.revision,
			reason: 'Too soon after the last count.',
			evidence: 'Tell them I do not want this, I think it is too soon.'
		});
		expect(given.ok).toBe(true);
		// A revision nobody was shown is refused.
		expect(
			await call(db(), keys.ana.token, 'respond', {
				documentId: s.id,
				action: 'agree',
				change: change.id,
				revision: 99,
				evidence: 'Now I would like to agree after all, please do that.'
			})
		).toMatchObject({ ok: false });
	});

	it('respond refuses a clash action that does not fit what was asked', async () => {
		const { s, keys } = await team();
		const out = await call(db(), keys.ana.token, 'respond', {
			documentId: s.id,
			action: 'keep',
			clash: 'x',
			evidence: 'Keep my version of the line, as I told you before.'
		});
		expect(out.ok).toBe(false);
		expect(out.isError).toBe(true);
	});

	it('get_decision_record gives the reasons for a line, as the person’s page does', async () => {
		const { s, keys } = await team();
		const lines = (await db().select().from(section).where(eq(section.documentId, s.id))).map(
			(l) => l.id
		);
		const rec = await call(db(), keys.ben.token, 'get_decision_record', {
			documentId: s.id,
			line: lines[0]!
		});
		expect(rec).toMatchObject({ ok: true, line: lines[0] });
		expect((rec.entries as unknown[]).length).toBeGreaterThan(0);
	});

	it('keeps drafts private to the key’s person and works on the version the person has open', async () => {
		const { s, ben, keys } = await team();
		await saveDraft(db(), ben, s.id, { text: CHANGED, baseVersion: 1 }, at(1));
		const read = await call(db(), keys.ben.token, 'read_document', { documentId: s.id });
		expect(read.hasDraft).toBe(true);
		const [doc] = await db().select().from(document).where(eq(document.id, s.id));
		expect(doc!.version).toBe(1);
	});
});

describe('TSK-EA9E44 TSK-B935CD TSK-828FA5 reopening, confirming and the owner’s answer, through the tools', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const world = shops(db);
	const SAID = 'Yes, please do exactly that for me now.';

	/** An open team: Ben edits, Vic only reads, and a stranger is in another team. Sign-off on, the owner the team owner. */
	async function signed() {
		const s = await world.shop(['Editor', 'Viewer'], { gated: false });
		const [ben, vic] = s.people as [string, string];
		const stranger = (await world.shop([], { gated: false })).owner;
		expect(await setOwner(db(), s.owner, s.id, { ownerId: s.owner }, T0)).toEqual({ ok: true });
		expect(await setSignOff(db(), s.owner, s.id, { on: true }, T0)).toEqual({ ok: true });
		const keys = {
			ben: (await keyFor(db(), ben, 'Ben’s helper')).token,
			vic: (await keyFor(db(), vic, 'Vic’s helper')).token,
			owner: (await keyFor(db(), s.owner, 'Owner’s helper')).token,
			stranger: (await keyFor(db(), stranger, 'Stranger’s helper')).token
		};
		return { s, ben, vic, stranger, keys };
	}
	const lines = (id: string) =>
		db().select().from(section).where(eq(section.documentId, id)).orderBy(asc(section.position));
	const types = async (id: string) =>
		(await db().select().from(event).where(eq(event.documentId, id)).orderBy(asc(event.id))).map(
			(e) => e.type
		);
	const TWICE = '1. Open the shop\n2. Count the till twice\n3. Lock the door\n';

	it('request_reopen: read first, then ask with the same entries as the page, marked as an assistant’s', async () => {
		const { s, keys } = await signed();
		const line = (await lines(s.id))[1]!.id;
		const read = await call(db(), keys.ben, 'request_reopen', { documentId: s.id, line }, at(1));
		expect(read).toMatchObject({
			ok: true,
			currentWords: '2. Count the till',
			timesReopened: 0,
			seen: expect.stringMatching(/^[1-9]\d*$/) as unknown
		});
		expect(read.record).toMatchObject({
			pageSize: 20,
			entriesInAll: expect.any(Number) as unknown
		});
		const words = '2. Count the till twice';
		const reason = 'The till was miscounted again on Sunday.';
		const evidence = 'Yes, please ask for that line to be looked at again.';
		const ask = (args: Record<string, unknown>, when = at(2)) =>
			call(db(), keys.ben, 'request_reopen', { documentId: s.id, line, ...args }, when);
		// Without all four together it is refused, and nothing is written.
		const before = (await types(s.id)).length;
		for (const part of [
			{ reason },
			{ words, seen: read.seen },
			{ reason, words, evidence },
			{ reason, words, seen: read.seen }
		])
			expect((await ask(part)).ok).toBe(false);
		// A seen that is not a plain number is refused by the schema.
		for (const seen of ['0', '-1', '1e3', '12345678901234567', 'abc'])
			expect((await ask({ reason, words, seen, evidence })).isError).toBe(true);
		// The evidence is checked, the reason is not: a reason may repeat what is in the record.
		const copied = await ask({ reason, words, seen: read.seen, evidence: 'Count the till' });
		expect(copied.ok).toBe(false);
		expect(copied.problem).toMatch(/not the person.s own words|Say what the person told you/);
		expect((await types(s.id)).length).toBe(before);

		const done = await ask({ reason, words, seen: read.seen, evidence });
		expect(done, done.problem).toMatchObject({ ok: true, reopened: true });
		const reopened = (
			await db().select().from(event).where(eq(event.documentId, s.id)).orderBy(asc(event.id))
		).find((e) => e.type === 'line.reopened')!;
		expect(reopened).toMatchObject({
			viaAgent: true,
			agentName: 'Ben’s helper',
			reason,
			evidence
		});
		// The same reason sent again with the record it was shown is refused as moved, not as copied words.
		const again = await ask(
			{
				reason,
				words: '2. Count the till thrice',
				seen: read.seen,
				evidence: 'Go on, ask once more for me.'
			},
			at(3)
		);
		expect(again.ok).toBe(false);
		expect(again.problem).toMatch(/changed while you were looking/);
	});

	it('request_reopen: a refused ask leaves the same reason usable once the line is read again', async () => {
		const { s, keys } = await signed();
		const line = (await lines(s.id))[1]!.id;
		const read = await call(db(), keys.ben, 'request_reopen', { documentId: s.id, line }, at(1));
		const reason = 'The till was miscounted again on Sunday.';
		const args = {
			documentId: s.id,
			line,
			reason,
			words: '2. Count the till twice',
			evidence: 'Yes, ask for that line to be looked at again.'
		};
		// Refused for a stale seen: the reason did not reach the record, so it may be sent again.
		const stale = await call(db(), keys.ben, 'request_reopen', { ...args, seen: '1' }, at(2));
		expect(stale.problem).toMatch(/changed while you were looking/);
		const again = await call(db(), keys.ben, 'request_reopen', { ...args, seen: read.seen }, at(3));
		expect(again, again.problem).toMatchObject({ ok: true, reopened: true });
	});

	it('request_reopen: the evidence must be the person’s own words, and who may reopen is who may edit', async () => {
		const { s, keys } = await signed();
		const line = (await lines(s.id))[1]!.id;
		const read = await call(db(), keys.ben, 'request_reopen', { documentId: s.id, line }, at(1));
		const ask = (token: string, evidence: string, id = s.id) =>
			call(
				db(),
				token,
				'request_reopen',
				{
					documentId: id,
					line,
					reason: 'The till was out on Sunday.',
					words: '2. Count the till twice',
					seen: read.seen,
					evidence
				},
				at(2)
			);
		// Copied from the line's own words: not the person's.
		expect((await ask(keys.ben, 'Count the till')).problem).toMatch(
			/not the person.s own words|Say what the person told you/
		);
		const before = (await types(s.id)).length;
		const said = 'Yes, ask for that line to be looked at again.';
		// Only reading: the same answer as a missing line. A stranger: what a missing document gets.
		const viewer = await call(db(), keys.vic, 'request_reopen', { documentId: s.id, line }, at(1));
		expect(viewer).toMatchObject({ ok: false, problem: NOT_FOUND });
		expect((await ask(keys.vic, said)).ok).toBe(false);
		expect((await ask(keys.stranger, said)).problem).toBe(NOT_FOUND);
		expect(
			(await call(db(), keys.stranger, 'request_reopen', { documentId: s.id, line }, at(1))).problem
		).toBe(NOT_FOUND);
		expect((await types(s.id)).length).toBe(before);
	});

	it('confirm_section: lists what is asked, confirms with the person’s words, and has its own message for none', async () => {
		const { s, ben, keys } = await signed();
		expect(ben).toBeTruthy();
		// Past the window of 90 days: the sections are asked about.
		const later = at(24 * 100);
		expect(await askDue(db(), later)).toBeGreaterThan(0);
		const list = await call(db(), keys.owner, 'confirm_section', { documentId: s.id }, later);
		const shown = list.sections as { section: string; words: string; youMayConfirm: boolean }[];
		expect(shown.length).toBe(3);
		expect(shown.every((x) => x.youMayConfirm)).toBe(true);
		const ids = shown.slice(0, 2).map((x) => x.section);
		const none = await call(
			db(),
			keys.owner,
			'confirm_section',
			{ documentId: s.id, sectionIds: [], evidence: SAID },
			later
		);
		expect(none).toMatchObject({ ok: false });
		expect(none.problem).toMatch(/Say which steps/);
		expect(none.problem).not.toMatch(/Tick/);
		// Words copied from the document are not the person's own; no words, no confirming.
		const copied = await call(
			db(),
			keys.owner,
			'confirm_section',
			{ documentId: s.id, sectionIds: ids, evidence: 'Count the till' },
			later
		);
		expect(copied.ok).toBe(false);
		expect(
			(
				await call(
					db(),
					keys.owner,
					'confirm_section',
					{ documentId: s.id, sectionIds: ids },
					later
				)
			).ok
		).toBe(false);
		const done = await call(
			db(),
			keys.owner,
			'confirm_section',
			{ documentId: s.id, sectionIds: ids, evidence: SAID, note: 'Checked on the shop floor.' },
			later
		);
		expect(done, done.problem).toMatchObject({ ok: true, confirmed: 2 });
		const confirmed = (await db().select().from(event).where(eq(event.documentId, s.id))).filter(
			(e) => e.type === 'section.confirmed'
		);
		expect(confirmed).toHaveLength(2);
		for (const e of confirmed)
			expect(e).toMatchObject({
				viaAgent: true,
				evidence: SAID,
				reason: 'Checked on the shop floor.',
				at: later
			});
		// A reader who may neither edit nor was asked is refused; a stranger is told what a missing document is told.
		const refused = await call(
			db(),
			keys.vic,
			'confirm_section',
			{ documentId: s.id, sectionIds: [shown[2]!.section], evidence: SAID },
			later
		);
		expect(refused).toMatchObject({ ok: false, problem: NOT_FOUND });
		expect(
			(await call(db(), keys.stranger, 'confirm_section', { documentId: s.id }, later)).problem
		).toBe(NOT_FOUND);
		const after = await call(db(), keys.owner, 'confirm_section', { documentId: s.id }, later);
		expect((after.sections as unknown[]).length).toBe(1);
	});

	it('respond: the owner approves or rejects what waits for them, with evidence; override is not offered', async () => {
		const { s, ben, keys } = await signed();
		expect((await world.submit(s, ben, TWICE, 'The till was out on Friday.', at(1))).ok).toBe(true);
		const wait = async (token: string) => {
			const out = await call(db(), token, 'get_pending', {}, at(2));
			return (
				out.documents as {
					documentId: string;
					owner: unknown;
					waitingForTheOwner: {
						change: string;
						revision: number;
						waitingForTheOwner: {
							mayDecide: boolean;
							you: boolean;
							owner: string;
							standingIn: boolean;
						};
					}[];
				}[]
			).find((d) => d.documentId === s.id);
		};
		const seen = await wait(keys.owner);
		expect(seen!.owner).toMatchObject({ you: true, signOff: true, standingIn: false });
		expect(seen!.waitingForTheOwner).toHaveLength(1);
		const change = seen!.waitingForTheOwner[0]!;
		expect(change.waitingForTheOwner).toMatchObject({
			mayDecide: true,
			you: true,
			standingIn: false
		});
		const args = {
			documentId: s.id,
			change: change.change,
			revision: change.revision,
			evidence: SAID
		};
		// Not the owner: refused, nothing written. Overriding is refused by the schema, for anyone.
		const before = (await types(s.id)).length;
		const notOwner = await call(
			db(),
			keys.vic,
			'respond',
			{ ...args, action: 'owner_approve' },
			at(3)
		);
		expect(notOwner.ok).toBe(false);
		for (const token of [keys.owner, keys.ben]) {
			const over = await call(
				db(),
				token,
				'respond',
				{ ...args, action: 'override', reason: 'It must go out today.' },
				at(3)
			);
			expect(over.isError).toBe(true);
		}
		// The owner's own words are required, and a rejection needs its reason.
		expect(
			(
				await call(
					db(),
					keys.owner,
					'respond',
					{ ...args, evidence: undefined, action: 'owner_approve' },
					at(3)
				)
			).ok
		).toBe(false);
		const noReason = await call(
			db(),
			keys.owner,
			'respond',
			{ ...args, action: 'owner_reject' },
			at(3)
		);
		expect(noReason.ok).toBe(false);
		expect((await types(s.id)).length).toBe(before);
		// The document is not changed until the owner answers.
		expect((await lines(s.id))[1]!.text).toContain('Count the till\n');

		const rejected = await call(
			db(),
			keys.owner,
			'respond',
			{ ...args, action: 'owner_reject', reason: 'Not before the audit.' },
			at(3)
		);
		expect(rejected, rejected.problem).toMatchObject({ ok: true, answered: 'owner_reject' });
		const e = (await db().select().from(event).where(eq(event.documentId, s.id))).find(
			(x) => x.type === 'change.owner_rejected'
		)!;
		expect(e).toMatchObject({ viaAgent: true, reason: 'Not before the audit.', evidence: SAID });
		// What was answered no longer waits.
		expect((await wait(keys.owner))?.waitingForTheOwner ?? []).toEqual([]);

		expect((await world.submit(s, ben, TWICE, 'The till was out again on Friday.', at(4))).ok).toBe(
			true
		);
		const next = (await wait(keys.owner))!.waitingForTheOwner[0]!;
		const approved = await call(
			db(),
			keys.owner,
			'respond',
			{
				documentId: s.id,
				action: 'owner_approve',
				change: next.change,
				revision: next.revision,
				evidence: SAID
			},
			at(5)
		);
		expect(approved, approved.problem).toMatchObject({ ok: true, answered: 'owner_approve' });
		expect((await lines(s.id))[1]!.text).toContain('twice');
		expect(await types(s.id)).toContain('change.owner_approved');
	});

	it('get_pending shows the owner what waits for them, to a team owner standing in too, and not to a team owner while the owner is present', async () => {
		const s = await world.shop(['Editor', 'Approver'], { gated: false });
		const [ben, owner] = s.people as [string, string];
		expect(await setOwner(db(), s.owner, s.id, { ownerId: owner }, T0)).toEqual({ ok: true });
		expect(await setSignOff(db(), s.owner, s.id, { on: true }, T0)).toEqual({ ok: true });
		expect((await world.submit(s, ben, TWICE, 'The till was out on Friday.', at(1))).ok).toBe(true);
		const ownersKey = (await keyFor(db(), owner, 'Owner’s helper')).token;
		const teamKey = (await keyFor(db(), s.owner, 'Team owner’s helper')).token;
		type Docs = { documentId: string; waitingForTheOwner: { waitingForTheOwner: unknown }[] }[];
		const docs = async (token: string) =>
			((await call(db(), token, 'get_pending', {}, at(2))).documents as Docs).filter(
				(d) => d.documentId === s.id
			);
		// More than a hundred newer notices of the owner hide nothing: the lookup does not read notices.
		const [first] = await db().select({ id: event.id }).from(event).limit(1);
		await db()
			.insert(notice)
			.values(
				Array.from({ length: 120 }, (_, i) => ({
					accountId: owner,
					documentId: s.id,
					organizationId: s.orgId,
					eventId: first!.id,
					kind: 'submitted',
					needsYou: false,
					at: at(10 + i)
				}))
			);
		expect(await docs(ownersKey)).toHaveLength(1);
		expect(await docs(teamKey)).toEqual([]);
		expect(await removeMember(db(), s.owner, owner, at(3))).toMatchObject({ ok: true });
		const standing = await docs(teamKey);
		expect(standing[0]!.waitingForTheOwner[0]!.waitingForTheOwner).toMatchObject({
			standingIn: true,
			mayDecide: true,
			you: true
		});
	});
});
