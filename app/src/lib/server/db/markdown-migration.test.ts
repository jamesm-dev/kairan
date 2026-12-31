import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromSections, splitBlocks } from '#lib/documents/markdown/index.ts';
import { openLocal } from './local.ts';
import { document, event, section } from './schema.ts';
import { MIGRATIONS_FOLDER, type Db, type Opened } from './types.ts';

type Legacy = { kind: 'heading' | 'step'; text: string };

const doc = (n: number) => `00000000-0000-4000-8000-0000000009${String(n).padStart(2, '0')}`;
const ORG = '00000000-0000-4000-8000-0000000008aa';
const OWNER = '00000000-0000-4000-8000-0000000007aa';

/** Old documents: headings between step groups, a heading first, steps first, hostile text, nothing at all. */
const LEGACY: Record<string, Legacy[]> = {
	[doc(1)]: [
		{ kind: 'heading', text: 'Before the first day' },
		{ kind: 'step', text: 'Send the welcome email' },
		{ kind: 'step', text: 'Set up accounts' },
		{ kind: 'heading', text: 'First day' },
		{ kind: 'step', text: 'Laptop on day 1' },
		{ kind: 'heading', text: 'Second heading in a row' },
		{ kind: 'heading', text: 'And a third' },
		{ kind: 'step', text: 'Check in after 30 days' },
		{ kind: 'step', text: 'Write down what was confusing' }
	],
	[doc(2)]: [
		{ kind: 'step', text: 'A step before any heading' },
		{ kind: 'heading', text: 'Then a heading' },
		{ kind: 'step', text: 'And a step' }
	],
	[doc(3)]: [
		{ kind: 'heading', text: '# Already a hash' },
		{ kind: 'heading', text: 'Ends in a hash #' },
		{ kind: 'step', text: '# not a heading' },
		{ kind: 'step', text: '- not a bullet' },
		{ kind: 'step', text: '1. not a number' },
		{ kind: 'step', text: '> not a quote' },
		{ kind: 'step', text: '[ ] not a box' },
		{ kind: 'step', text: '---' },
		{ kind: 'step', text: '```not code' },
		{ kind: 'step', text: '  padded   and\nbroken\r\n  over lines  ' }
	],
	[doc(4)]: [{ kind: 'heading', text: 'Only a heading' }],
	[doc(5)]: [],
	// Titles that make the rename collide: one already called "Onboarding (2)", and one more clash in case.
	[doc(6)]: [],
	[doc(7)]: []
};
const TEAM = new Set([doc(1), doc(3), doc(6), doc(7)]);
const TITLES: Record<string, string> = {
	[doc(1)]: 'Onboarding',
	[doc(3)]: 'onboarding',
	[doc(6)]: 'Onboarding (2)',
	[doc(7)]: 'ONBOARDING'
};

describe('migration 0005 turns old sections into Markdown', () => {
	let opened: Opened;
	let folder: string;
	const rows = async (db: Db, id: string) =>
		db
			.select({ id: section.id, kind: section.kind, text: section.text })
			.from(section)
			.where(eq(section.documentId, id))
			.orderBy(asc(section.position));

	beforeAll(async () => {
		// A copy of the migrations that stops at 0004.
		folder = mkdtempSync(join(tmpdir(), 'kairan-migrations-'));
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		const journalFile = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: { idx: number }[] };
		journal.entries = journal.entries.filter((e) => e.idx <= 4);
		writeFileSync(journalFile, JSON.stringify(journal));

		opened = await openLocal('memory://', folder);
		const { db } = opened;
		await db.execute(
			sql`insert into kairan.account (id, email, password_hash, created_at) values (${OWNER}, 'm@example.com', 'x', now())`
		);
		await db.execute(
			sql`insert into kairan.organization (id, name, owner_account_id, created_at) values (${ORG}, 'T', ${OWNER}, now())`
		);
		let at = 0;
		for (const [id, list] of Object.entries(LEGACY)) {
			// Documents 1, 3, 6 and 7 belong to the team, the others to none; their titles clash in case.
			const team = TEAM.has(id) ? ORG : null;
			const title = TITLES[id] ?? `Doc ${id}`;
			await db.execute(
				sql`insert into kairan.document (id, title, organization_id, created_at) values (${id}, ${title}, ${team}, now() + ${`${++at} seconds`}::interval)`
			);
			for (const [position, s] of list.entries()) {
				await db.execute(
					sql`insert into kairan.section (document_id, position, kind, text) values (${id}, ${position}, ${s.kind}, ${s.text})`
				);
			}
		}
		await migrate(db as unknown as Parameters<typeof migrate>[0], {
			migrationsFolder: MIGRATIONS_FOLDER
		});
	});
	afterAll(async () => {
		await opened.close();
		rmSync(folder, { recursive: true, force: true });
	});

	it('joins into exactly what fromSections gives, block for block', async () => {
		const { db } = opened;
		for (const [id, list] of Object.entries(LEGACY)) {
			const now = await rows(db, id);
			const joined = now.map((r) => r.text).join('');
			expect(joined, id).toBe(fromSections(list));
			const blocks = splitBlocks(joined);
			expect(blocks.length, id).toBe(list.length);
			// Same number of blocks, of the same kinds; each row is one block's exact text.
			expect(
				blocks.map((b) => b.kind),
				id
			).toEqual(now.map((r) => r.kind));
			expect(
				blocks.map((b) => b.text),
				id
			).toEqual(now.map((r) => r.text));
			expect(
				now.map((r) => r.kind),
				id
			).toEqual(list.map((s) => s.kind));
		}
	});

	it('writes one document.converted entry for each document, by Kairan, with its team', async () => {
		const { db } = opened;
		const entries = await db.select().from(event).where(eq(event.type, 'document.converted'));
		expect(entries.length).toBe(Object.keys(LEGACY).length);
		for (const e of entries) {
			expect(e.actorLabel).toBe('Kairan');
			expect(e.documentId).not.toBeNull();
			expect(e.organizationId).toBe(TEAM.has(e.documentId!) ? ORG : null);
		}
		expect(new Set(entries.map((e) => e.documentId)).size).toBe(entries.length);
	});

	it('starts every document at version 1 and renames a clashing title in a team', async () => {
		const { db } = opened;
		const all = await db
			.select({ id: document.id, title: document.title, version: document.version })
			.from(document);
		expect(all.every((d) => d.version === 1)).toBe(true);
		expect(all.find((d) => d.id === doc(1))?.title).toBe('Onboarding');
		// "Onboarding (2)" is taken (ignoring case) by document 6, so the clashing ones skip to 3 and 4.
		expect(all.find((d) => d.id === doc(3))?.title).toBe('onboarding (3)');
		expect(all.find((d) => d.id === doc(6))?.title).toBe('Onboarding (2)');
		expect(all.find((d) => d.id === doc(7))?.title).toBe('ONBOARDING (4)');
	});

	it('writes a document.renamed entry for each rename, old title before, new title after', async () => {
		const { db } = opened;
		const entries = await db.select().from(event).where(eq(event.type, 'document.renamed'));
		expect(
			entries
				.map((e) => [e.documentId, e.before, e.after, e.actorLabel, e.organizationId])
				.sort((a, b) => String(a[0]).localeCompare(String(b[0])))
		).toEqual([
			[doc(3), 'onboarding', 'onboarding (3)', 'Kairan', ORG],
			[doc(7), 'ONBOARDING', 'ONBOARDING (4)', 'Kairan', ORG]
		]);
	});

	it('the new rules: more kinds are allowed, a made-up one is not', async () => {
		const { db } = opened;
		const ok = (kind: string) =>
			db.execute(
				sql`insert into kairan.section (document_id, position, kind, text) values (${doc(5)}, 0, ${kind}, 'x')`
			);
		await expect(ok('callout')).resolves.toBeDefined();
		await expect(ok('table')).resolves.toBeDefined();
		await expect(ok('novel')).rejects.toThrow();
		await expect(
			db.execute(
				sql`insert into kairan.document (title, organization_id, created_at) values ('ONBOARDING', ${ORG}, now())`
			)
		).rejects.toThrow();
	});
});
