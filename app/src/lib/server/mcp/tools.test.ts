/**
 * TSK-933A6D, TSK-AC91E3, TSK-6DD243, TSK-7162F8, TSK-6A5C61, TSK-AD356A: what an assistant can do through
 * /mcp, and what the record says about it afterwards.
 */
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { document, event, section } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { discardIfUnchanged } from '#lib/server/agents/drafts.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { lineRecord } from '#lib/server/documents/line.ts';
import { openEditor, saveDraft } from '#lib/server/editor/index.ts';
import { answerChange } from '#lib/server/rounds/index.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { at, shops } from '#lib/server/rounds/shop.fixture.ts';
import { NOT_FOUND } from '#lib/server/team/index.ts';
import { call, keyFor } from './call.fixture.ts';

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
