import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from './local.ts';
import { draft } from './schema.ts';
import { MIGRATIONS_FOLDER, type Opened } from './types.ts';

const id = (n: number) => `00000000-0000-4000-8000-0000000b${String(n).padStart(4, '0')}`;
const [OWNER, ORG, DOC] = [id(1), id(2), id(3)];
const at = (day: number) => new Date(Date.UTC(2026, 0, day, 9));

/** Migration 0018 (Phase 4): where a draft's base starts, and what it kept over newer words. */
describe('migration 0018 draft base', () => {
	it('applies to an empty database, and the columns start empty', async () => {
		const opened = await openLocal('memory://');
		try {
			const cols = (await opened.db.execute(
				sql`select column_name, is_nullable from information_schema.columns where table_schema = 'kairan' and table_name = 'draft' and column_name in ('base_event_id', 'kept') order by column_name`
			)) as unknown as { rows: { column_name: string; is_nullable: string }[] };
			expect(cols.rows).toEqual([
				{ column_name: 'base_event_id', is_nullable: 'YES' },
				{ column_name: 'kept', is_nullable: 'YES' }
			]);
		} finally {
			await opened.close();
		}
	});

	describe('on a database that held drafts at 0017', () => {
		let opened: Opened;
		let folder: string;
		beforeAll(async () => {
			folder = mkdtempSync(join(tmpdir(), 'kairan-migrations-'));
			cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
			const journalFile = join(folder, 'meta', '_journal.json');
			const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as {
				entries: { idx: number }[];
			};
			journal.entries = journal.entries.filter((e) => e.idx <= 17);
			writeFileSync(journalFile, JSON.stringify(journal));
			opened = await openLocal('memory://', folder);
			const run = (query: ReturnType<typeof sql>) => opened.db.execute(query);
			await run(
				sql`insert into kairan.account (id, email, password_hash, created_at) values (${OWNER}, 'o@example.com', 'x', ${at(1)})`
			);
			await run(
				sql`insert into kairan.organization (id, name, owner_account_id, created_at) values (${ORG}, 'T', ${OWNER}, ${at(1)})`
			);
			await run(
				sql`insert into kairan.document (id, title, organization_id, created_at) values (${DOC}, 'Doc', ${ORG}, ${at(2)})`
			);
			await run(
				sql`insert into kairan.draft (document_id, account_id, base_version, text, saved_at, base_text, touched) values (${DOC}, ${OWNER}, 1, 'x', ${at(3)}, 'y', ${id(11)})`
			);
			await migrate(opened.db as unknown as Parameters<typeof migrate>[0], {
				migrationsFolder: MIGRATIONS_FOLDER
			});
		});
		afterAll(async () => {
			await opened.close();
			rmSync(folder, { recursive: true, force: true });
		});

		it('keeps an existing draft as it was, with nothing in the new columns', async () => {
			const [row] = await opened.db.select().from(draft).where(eq(draft.documentId, DOC));
			expect(row).toMatchObject({
				text: 'x',
				baseText: 'y',
				touched: id(11),
				baseEventId: null,
				kept: null
			});
		});

		it('takes a base event and what was kept', async () => {
			await opened.db
				.update(draft)
				.set({ baseEventId: 7, kept: `${id(11)} ${id(12)}` })
				.where(eq(draft.documentId, DOC));
			const [row] = await opened.db.select().from(draft).where(eq(draft.documentId, DOC));
			expect([row!.baseEventId, row!.kept]).toEqual([7, `${id(11)} ${id(12)}`]);
		});
	});
});
