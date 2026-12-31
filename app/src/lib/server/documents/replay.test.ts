import { asc, eq, gt, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { document, event, section } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { seedDemoAccount } from '#lib/server/accounts/demo.ts';
import { createDocument, openEditor } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { advanceDocument, setRounds } from '#lib/server/rounds/index.ts';
import { keepVersion, takeVersion } from '#lib/server/rounds/settling.ts';
import { at, shops, T0, TEXT, type Shop } from '#lib/server/rounds/shop.fixture.ts';
import { record } from '#lib/server/db/record.ts';
import { seedDemo } from './demo.ts';
import { replay } from './replay.ts';

/** What the official document is: read from `document` and `section`, which replay never touches. */
async function official(db: Db, id: string) {
	const [doc] = await db
		.select({ title: document.title })
		.from(document)
		.where(eq(document.id, id));
	const steps = await db
		.select({ id: section.id, text: section.text })
		.from(section)
		.where(eq(section.documentId, id))
		.orderBy(asc(section.position), asc(section.id));
	return { title: doc!.title, steps };
}

describe('TSK-5FC7F7 replaying the record gives the official document', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let teams: { gated: Shop; open: Shop };
	beforeAll(async () => {
		opened = await openLocal('memory://');
		// One gated and one open team for every sequence; each sequence writes only its own document.
		teams = {
			gated: await shop(['Editor', 'Editor', 'Editor'], { gated: true }),
			open: await shop(['Editor', 'Editor', 'Editor'], { gated: false })
		};
	});
	afterAll(() => opened.close());
	const { shop, submit, changes, say } = shops(db);
	let documents = 0;

	const sequences = async (from: number, to: number) => {
		const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'];
		for (let n = from; n <= to; n++) {
			const seed0 = n * 7919;
			let seed = seed0;
			const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
			const int = (m: number) => Math.floor(rand() * m);
			const line = () => `- ${words[int(words.length)]} ${words[int(words.length)]} ${int(1000)}\n`;
			const fail = (what: string) => `seed ${seed0}: ${what}`;
			const gated = n % 2 === 0;

			const team = gated ? teams.gated : teams.open;
			const made = await createDocument(
				db(),
				team.owner,
				{ title: `Sequence ${++documents}`, text: TEXT, departmentIds: [] },
				at(-100)
			);
			if (!made.ok) throw new Error(fail(made.problem));
			const s: Shop = { ...team, id: made.id };
			const [one, two] = s.people as [string, string];
			if (gated) await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);

			let hours = 0;
			const check = async (what: string) => {
				expect(await replay(db(), s.id), fail(what)).toEqual(await official(db(), s.id));
			};
			const current = async () => {
				const view = await openEditor(db(), s.owner, s.id);
				return view!.official
					.split('\n')
					.filter((l) => l !== '')
					.map((l) => `${l}\n`);
			};
			const mutate = (lines: string[]) => {
				const out = [...lines];
				for (let k = 1 + int(3); k > 0; k--) {
					const op = int(5);
					if (op === 0 && out.length > 0) out[int(out.length)] = line();
					else if (op === 1) out.splice(int(out.length + 1), 0, line());
					else if (op === 2 && out.length > 1) out.splice(int(out.length), 1);
					else if (op === 3 && out.length > 1) {
						const [moved] = out.splice(int(out.length), 1);
						out.splice(int(out.length + 1), 0, moved!);
					} else if (out.length > 0) {
						const i = int(out.length);
						out[i] = out[i]!.replace('\n', ' more\n');
					}
				}
				return out.join('');
			};
			const submitting = async (who: string) => {
				hours += 1;
				const text = mutate(await current());
				const sent = await submit(s, who, text, 'Because it changed.', at(hours));
				expect(sent, fail('submit')).toBeDefined();
			};
			const ownerEditing = async () => {
				hours += 1;
				const done = await ownerEdit(
					db(),
					s.owner,
					s.id,
					{
						text: mutate(await current()),
						baseVersion: (
							await db().select({ v: document.version }).from(document).where(eq(document.id, s.id))
						)[0]!.v,
						title: rand() < 0.5 ? `Renamed ${n} ${hours}` : undefined,
						reason: 'Owner fix'
					},
					at(hours)
				);
				expect(done, fail('owner edit')).toBeDefined();
			};
			const settling = async () => {
				hours += 1;
				const now = at(hours);
				const view = await documentPending(db(), s.owner, s.id, { now });
				const c = view?.clashes[0];
				if (c) {
					const input = { sectionId: c.id, seen: c.seen };
					const version = c.versions[int(c.versions.length)]!;
					let done;
					if (rand() < 0.5)
						done = await takeVersion(db(), s.owner, s.id, { ...input, take: version.change }, now);
					else {
						const author = (await changes(s)).find((x) => x.id === version.change)!.accountId;
						done = await keepVersion(db(), author, s.id, input, now);
					}
					expect(done.ok, fail('settle clash')).toBe(true);
				}
			};
			const passing = async () => {
				hours += 60;
				await advanceDocument(db(), s.id, at(hours));
			};
			const agreeing = async () => {
				hours += 1;
				if ((await changes(s)).some((x) => x.status === 'waiting'))
					await say(s, s.owner, rand() < 0.7 ? 'agree' : 'object', at(hours));
			};

			await check('created');
			for (let step = 0; step < 5; step++) {
				const pick = int(gated ? 6 : 3);
				if (pick === 0) await submitting(one);
				else if (pick === 1) await submitting(two);
				else if (pick === 2) await ownerEditing();
				else if (pick === 3) await passing();
				else if (pick === 4) await agreeing();
				else {
					// Two people change the same step, then it is settled.
					const lines = await current();
					if (lines.length > 0) {
						const i = int(lines.length);
						for (const [who, word] of [
							[one, 'first'],
							[two, 'second']
						] as const) {
							hours += 1;
							const text = lines
								.map((l, k) => (k === i ? l.replace('\n', ` ${word}\n`) : l))
								.join('');
							await submit(s, who, text, 'Same step.', at(hours));
						}
						await check('clash raised');
						await settling();
					}
				}
				await check(`action ${step} (pick ${pick})`);
			}
			await passing();
			await check('end');
		}
	};
	for (let k = 0; k < 10; k++)
		it(`holds after every action of seeds ${k * 10 + 1} to ${k * 10 + 10}`, () =>
			sequences(k * 10 + 1, k * 10 + 10));

	it('the sequences did every kind of change', async () => {
		const seen = await db()
			.select({ type: event.type, n: sql<number>`count(*)::int` })
			.from(event)
			.where(gt(event.at, T0))
			.groupBy(event.type);
		const count = (t: string) => seen.find((r) => r.type === t)?.n ?? 0;
		for (const t of [
			'section.added',
			'section.edited',
			'section.removed',
			'section.moved',
			'document.renamed'
		])
			expect(count(t), t).toBeGreaterThan(20);
		for (const t of [
			'clash.settled',
			'clash.kept',
			'change.agreed',
			'change.back',
			'document.owner_edited'
		])
			expect(count(t), t).toBeGreaterThan(0);
	});

	it('a record from before places replays in order, and what it cannot place is refused', async () => {
		const id = '00000000-0000-4000-8000-0000000009a1';
		const base = { documentId: id, actorLabel: 'Old', at: T0 };
		const ids = ['a', 'b', 'c'].map((_, i) => `00000000-0000-4000-8000-00000000091${i}`);
		await record(
			db(),
			[
				{ ...base, type: 'document.created', after: 'Old one' },
				...ids.map((sectionId, i) => ({
					...base,
					type: 'section.added',
					sectionId,
					after: `step ${i}\n`
				}))
			],
			(tx) => tx.insert(document).values({ id, title: 'Old one', createdAt: T0 })
		);
		expect(await replay(db(), id)).toEqual({
			title: 'Old one',
			steps: ids.map((x, i) => ({ id: x, text: `step ${i}\n` }))
		});
		const moved = { ...base, type: 'section.moved', sectionId: ids[0], before: '0', after: '2' };
		await record(db(), [moved], async () => {});
		await expect(replay(db(), id)).rejects.toThrow(/without a place/);
		const lost = { ...moved, type: 'section.added', place: 'nowhere' };
		const other = '00000000-0000-4000-8000-0000000009a2';
		await record(
			db(),
			[
				{ ...base, documentId: other, type: 'document.created', after: 'X' },
				{ ...lost, documentId: other }
			],
			(tx) => tx.insert(document).values({ id: other, title: 'X', createdAt: T0 })
		);
		await expect(replay(db(), other)).rejects.toThrow(/not found/);
		const conv = '00000000-0000-4000-8000-0000000009a3';
		await record(db(), [{ ...base, documentId: conv, type: 'document.converted' }], (tx) =>
			tx.insert(document).values({ id: conv, title: 'C', createdAt: T0 })
		);
		await expect(replay(db(), conv)).rejects.toThrow(/converted/);
	});

	it('every demo document replays to its official text', async () => {
		const demo = await openLocal('memory://');
		try {
			const now = new Date('2026-12-15T09:00:00Z');
			await seedDemo(demo.db, now);
			await seedDemoAccount(demo.db, now);
			const ids = await demo.db.select({ id: document.id }).from(document);
			expect(ids.length).toBeGreaterThan(5);
			for (const { id } of ids)
				expect(await replay(demo.db, id), id).toEqual(await official(demo.db, id));
		} finally {
			await demo.close();
		}
	});
});
