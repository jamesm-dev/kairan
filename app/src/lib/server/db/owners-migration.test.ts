import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KINDS } from '#lib/notices.ts';
import { PERMISSIONS } from '#lib/permissions.ts';
import { openLocal } from './local.ts';
import { document, section } from './schema.ts';
import { MIGRATIONS_FOLDER, type Opened } from './types.ts';

const id = (n: number) => `00000000-0000-4000-8000-0000000a${String(n).padStart(4, '0')}`;
const OWNER = id(1);
const ORG = id(2);
const DOC = id(3);
const [S_EDITED, S_ADDED, S_QUIET, S_MOVED] = [id(11), id(12), id(13), id(14)];
const at = (day: number) => new Date(Date.UTC(2026, 0, day, 9));

/** The real reason of a database refusal: Drizzle wraps it, and the words are in `cause`. */
const refusal = async (work: Promise<unknown>) => {
	try {
		await work;
	} catch (error) {
		const cause = (error as { cause?: { message?: string } }).cause;
		return cause?.message ?? (error as Error).message;
	}
	return null;
};

/** Migration 0017 (Phase 4): what it does to a database that already holds documents. */
describe('migration 0017 owners and upkeep', () => {
	let opened: Opened;
	let folder: string;
	const run = (query: ReturnType<typeof sql>) => opened.db.execute(query);

	beforeAll(async () => {
		// A copy of the migrations that stops at 0016, which is where the demo was before this phase.
		folder = mkdtempSync(join(tmpdir(), 'kairan-migrations-'));
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		const journalFile = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: { idx: number }[] };
		journal.entries = journal.entries.filter((e) => e.idx <= 16);
		writeFileSync(journalFile, JSON.stringify(journal));

		opened = await openLocal('memory://', folder);
		await run(
			sql`insert into kairan.account (id, email, password_hash, created_at) values (${OWNER}, 'o@example.com', 'x', ${at(1)})`
		);
		await run(
			sql`insert into kairan.organization (id, name, owner_account_id, created_at) values (${ORG}, 'T', ${OWNER}, ${at(1)})`
		);
		await run(
			sql`insert into kairan.document (id, title, organization_id, created_at) values (${DOC}, 'Doc', ${ORG}, ${at(2)})`
		);
		for (const [n, sid] of [S_EDITED, S_ADDED, S_QUIET, S_MOVED].entries())
			await run(
				sql`insert into kairan.section (id, document_id, position, kind, text) values (${sid}, ${DOC}, ${n}, 'paragraph', ${`Line ${n}\n`})`
			);
		const entry = (sid: string, type: string, day: number) =>
			run(
				sql`insert into kairan.event (document_id, organization_id, section_id, type, actor_label, at) values (${DOC}, ${ORG}, ${sid}, ${type}, 'Member 1', ${at(day)})`
			);
		// The newest add or edit counts; a later move does not; no entry at all falls back to the document.
		await entry(S_EDITED, 'section.added', 3);
		await entry(S_ADDED, 'section.added', 4);
		await entry(S_MOVED, 'section.added', 6);
		await entry(S_MOVED, 'section.moved', 20);
		// A step moved to the top gives the others number-only edits, and a trailing blank is not a review
		// either: neither counts. One that changes words does.
		const edit = (sid: string, before: string, after: string, day: number) =>
			run(
				sql`insert into kairan.event (document_id, organization_id, section_id, type, actor_label, at, before, after) values (${DOC}, ${ORG}, ${sid}, 'section.edited', 'Member 1', ${at(day)}, ${before}, ${after})`
			);
		await edit(S_EDITED, 'Line one\n', 'Line 1\n', 9);
		await edit(S_EDITED, 'Line zero\n', 'Line one\n', 5);
		await edit(S_ADDED, '2. Count the till\n', '3. Count the till\n', 25);
		await edit(S_ADDED, '3. Count the till\n', '3. Count the till  \n', 26);
		await edit(S_MOVED, '4. Lock up\n', '4. Lock the door\n', 12);
		await migrate(opened.db as unknown as Parameters<typeof migrate>[0], {
			migrationsFolder: MIGRATIONS_FOLDER
		});
	});
	afterAll(async () => {
		await opened.close();
		rmSync(folder, { recursive: true, force: true });
	});

	it('starts every section from its newest official add or edit, else from the document', async () => {
		const rows = await opened.db
			.select({ id: section.id, reviewedAt: section.reviewedAt })
			.from(section)
			.where(eq(section.documentId, DOC))
			.orderBy(asc(section.position));
		expect(rows.map((r) => [r.id, r.reviewedAt])).toEqual([
			[S_EDITED, at(9)],
			[S_ADDED, at(4)],
			[S_QUIET, at(2)],
			[S_MOVED, at(12)]
		]);
	});

	it('gives a document no owner, no sign-off and a 90-day window', async () => {
		const [d] = await opened.db.select().from(document).where(eq(document.id, DOC));
		expect([d!.ownerAccountId, d!.signOff, d!.freshDays]).toEqual([null, false, 90]);
		expect(
			await refusal(run(sql`update kairan.document set sign_off = true where id = ${DOC}`))
		).toMatch(/document_sign_off/);
		expect(
			await refusal(run(sql`update kairan.document set fresh_days = 0 where id = ${DOC}`))
		).toMatch(/document_fresh_days/);
		await run(
			sql`update kairan.document set owner_account_id = ${OWNER}, sign_off = true where id = ${DOC}`
		);
	});

	it('adds doc:override to the permissions and to no role', async () => {
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
		const names = (await run(sql`select name from kairan.permission order by name`)) as unknown as {
			rows: { name: string }[];
		};
		expect(names.rows.map((r) => r.name)).toEqual([...PERMISSIONS].sort());
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
		const held = (await run(
			sql`select count(*)::int as n from kairan.role_permission where permission = 'doc:override'`
		)) as unknown as { rows: { n: number }[] };
		expect(held.rows[0]!.n).toBe(0);
	});

	it('accepts the four new kinds of notice and setting, and keeps the owner’s decision live and emailed', async () => {
		const setting = (kind: string, daily: boolean, email: boolean) =>
			run(
				sql`insert into kairan.notice_setting (account_id, kind, daily, email) values (${OWNER}, ${kind}, ${daily}, ${email}) on conflict (account_id, kind) do update set daily = ${daily}, email = ${email}`
			);
		for (const kind of KINDS) await setting(kind, false, true);
		for (const kind of ['owner_decision', 'fresh_check', 'overridden', 'draft_overtaken'])
			await run(
				sql`insert into kairan.notice (account_id, document_id, organization_id, event_id, kind, needs_you, at) values (${OWNER}, ${DOC}, ${ORG}, 1, ${kind}, false, ${at(1)})`
			);
		expect(await refusal(setting('owner_decision', true, true))).toMatch(/notice_setting_live/);
		expect(await refusal(setting('owner_decision', false, false))).toMatch(/notice_setting_email/);
		expect(await refusal(setting('needs_answer', false, false))).toMatch(/notice_setting_email/);
		expect(await refusal(setting('fresh_check', true, false))).toBeNull();
		expect(await refusal(setting('not_a_kind', false, true))).toMatch(/notice_setting_kind/);
	});

	it('holds an ask, a draft’s start and the owner’s wait', async () => {
		await run(
			sql`insert into kairan.freshness_ask (document_id, organization_id, section_id, account_id, asked_at) values (${DOC}, ${ORG}, ${S_QUIET}, ${OWNER}, ${at(30)})`
		);
		await run(
			sql`insert into kairan.draft (document_id, account_id, base_version, text, saved_at, base_text, touched) values (${DOC}, ${OWNER}, 1, 'x', ${at(1)}, 'y', ${S_EDITED})`
		);
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
		const cols = (await run(
			sql`select column_name from information_schema.columns where table_schema = 'kairan' and table_name = 'submission' and column_name = 'owner_due_at'`
		)) as unknown as { rows: unknown[] };
		expect(cols.rows).toHaveLength(1);
	});
});
