import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import type { NewEvent } from '#lib/server/db/record.ts';
import { draft, event, section, submission } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { saveDraft, submitText } from '#lib/server/editor/index.ts';
import { lockDocument } from '#lib/server/editor/rewrite.ts';
import { memberOf } from '#lib/server/team/index.ts';
import { at, shops, TEXT } from './shop.fixture.ts';

/** `also` entries of `submitText` and `submitForAgreement` go into the very `record()` call of the change. */
describe('extra entries written with a submission', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const { shop } = shops(db);
	const WORDS = TEXT.replace('Count the till', 'Count the till twice');

	const call = async (
		s: Awaited<ReturnType<typeof shop>>,
		who: string,
		also: (organizationId: string, label: string) => NewEvent[],
		fromDraft?: boolean
	) => {
		const member = (await memberOf(db(), who))!;
		return submitText(
			db(),
			{
				member,
				actorId: who,
				doc: { id: s.id, title: 'Shop rules', version: 1 },
				text: WORDS,
				reason: 'It was wrong on Friday.',
				fromDraft
			},
			async (tx) => {
				await lockDocument(tx, s.id);
			},
			at(1),
			also(member.organizationId, member.label)
		);
	};
	const reopened = (s: { id: string }, organizationId: string, label: string): NewEvent => ({
		documentId: s.id,
		organizationId,
		type: 'line.reopened',
		actorLabel: label,
		viaAgent: false,
		at: at(1),
		reason: 'It was wrong on Friday.'
	});
	const types = async (id: string) =>
		(
			await db()
				.select({ type: event.type })
				.from(event)
				.where(eq(event.documentId, id))
				.orderBy(event.id)
		)
			.map((e) => e.type)
			.filter((t) => t.startsWith('change.') || t.startsWith('line.') || t.startsWith('section.'));

	it('a waiting change carries them, naming the change when they leave submissionId out', async () => {
		const s = await shop(['Editor']);
		const done = await call(s, s.people[0]!, (o, l) => [reopened(s, o, l)]);
		expect(done).toEqual({ ok: true, version: 1, waiting: true });
		const [made] = await db().select().from(submission).where(eq(submission.documentId, s.id));
		const [extra] = await db()
			.select()
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.type, 'line.reopened')));
		expect(extra!.submissionId).toBe(made!.id);
		expect(await types(s.id)).toContain('change.submitted');
	});

	it('an entry that cannot be written stops the whole submission, so it is one record() call', async () => {
		const s = await shop(['Editor']);
		const done = await call(s, s.people[0]!, (o, l) => [
			{ ...reopened(s, o, l), submissionId: '00000000-0000-4000-8000-000000000000' }
		]);
		expect(done).toEqual({ ok: false, problem: 'Try again.' });
		expect(
			await db().select().from(submission).where(eq(submission.documentId, s.id))
		).toHaveLength(0);
		expect(await types(s.id)).not.toContain('change.submitted');
	});

	it('an official change carries them too, and they fail with it', async () => {
		const s = await shop(['Editor'], { gated: false });
		const done = await call(s, s.people[0]!, (o, l) => [
			{ ...reopened(s, o, l), submissionId: null }
		]);
		expect(done).toEqual({ ok: true, version: 2 });
		expect(await types(s.id)).toEqual(expect.arrayContaining(['section.edited', 'line.reopened']));

		const t = await shop(['Editor'], { gated: false });
		const refused = await call(t, t.people[0]!, (o, l) => [
			{ ...reopened(t, o, l), submissionId: '00000000-0000-4000-8000-000000000000' }
		]);
		expect(refused).toEqual({ ok: false, problem: 'Try again.' });
		const rows = await db()
			.select()
			.from(section)
			.where(eq(section.documentId, t.id))
			.orderBy(section.position);
		expect(rows.map((r) => r.text).join('')).toBe(TEXT);
		expect((await types(t.id)).filter((x) => x === 'section.edited')).toHaveLength(0);
	});

	it('leaves the actor’s own draft alone unless the text came from it', async () => {
		for (const gated of [true, false]) {
			const s = await shop(['Editor'], { gated });
			const who = s.people[0]!;
			const mine = async () =>
				(await db().select().from(draft).where(eq(draft.documentId, s.id))).length;
			const mineText = TEXT + 'Mine\n';
			const saved = await saveDraft(db(), who, s.id, { text: mineText, baseVersion: 1 }, at(0));
			expect(saved.ok).toBe(true);
			// A reopen-style call: new words given directly, the private draft untouched.
			expect((await call(s, who, (o, l) => [reopened(s, o, l)])).ok).toBe(true);
			expect(await mine()).toBe(1);
		}
		// The same call with the flag takes the draft with it, as submitDraft does.
		for (const gated of [true, false]) {
			const s = await shop(['Editor'], { gated });
			const who = s.people[0]!;
			await saveDraft(db(), who, s.id, { text: WORDS, baseVersion: 1 }, at(0));
			expect((await call(s, who, () => [], true)).ok).toBe(true);
			expect(await db().select().from(draft).where(eq(draft.documentId, s.id))).toHaveLength(0);
		}
	});
});
