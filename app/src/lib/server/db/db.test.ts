import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KINDS } from '#lib/notices.ts';
import { spawnSync } from 'node:child_process';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_DOCUMENT_ID, seedDemo } from '#lib/server/documents/demo.ts';
import { openLocal } from './local.ts';
import { chooseMigrationUrl } from './migrationUrl.ts';
import { postgresConnection } from './postgres.ts';
import { record } from './record.ts';
import { account, agentToken, document, event } from './schema.ts';
import type { Opened } from './types.ts';

const NOW = new Date('2026-12-15T09:00:00Z');

/** The database's own words: Drizzle wraps them in an error that only repeats the query. */
const refusal = (work: PromiseLike<unknown>) =>
	Promise.resolve(work).then(
		() => 'allowed',
		(error: Error) => (error.cause as Error).message
	);

describe('the database', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(opened.db, NOW);
	});
	afterAll(() => opened.close());

	it('TSK-24F813 refuses to change, delete or empty the record, for anyone', async () => {
		const { db } = opened;
		const before = await db.select().from(event);
		const refused = /append-only/;
		expect(await refusal(db.update(event).set({ reason: 'never mind' }))).toMatch(refused);
		expect(await refusal(db.delete(event).where(eq(event.id, 1)))).toMatch(refused);
		expect(await refusal(db.execute(sql`truncate kairan.event`))).toMatch(refused);
		// Cascading from the document is the back door, so it is tried too.
		expect(await refusal(db.execute(sql`truncate kairan.document cascade`))).toMatch(refused);
		expect(await refusal(db.delete(document))).toMatch(/foreign key/);
		expect(await db.select().from(event)).toEqual(before);
	});

	it('TSK-24F813 writes a change and its entry together, or neither', async () => {
		const { db } = opened;
		const entry = { documentId: DEMO_DOCUMENT_ID, type: 'test', actorLabel: 'test', at: NOW };
		const titles = () => db.select({ title: document.title }).from(document);
		const count = () => db.$count(event);
		const [titlesBefore, entriesBefore] = [await titles(), await count()];
		const rename = (title: string) =>
			record(db, [entry], (tx) => tx.update(document).set({ title }));

		// The entry fails, so the change is undone.
		const nowhere = { ...entry, documentId: '00000000-0000-4000-8000-00000000dead' };
		await expect(
			record(db, [nowhere], (tx) => tx.update(document).set({ title: 'Lost' }))
		).rejects.toThrow();
		// The change fails, so there is no entry.
		await expect(record(db, [entry], () => Promise.reject(new Error('no change')))).rejects.toThrow(
			'no change'
		);
		expect(() => record(db, [], () => Promise.resolve())).toThrow(/at least one entry/);
		expect([await titles(), await count()]).toEqual([titlesBefore, entriesBefore]);

		await rename('Renamed');
		expect([await titles(), await count()]).toEqual([[{ title: 'Renamed' }], entriesBefore + 1]);
	});
});

describe('TSK-19C4E2 migrations', () => {
	it('bring an empty database up to date, and opening it again changes nothing', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'kairan-db-'));
		try {
			const path = join(dir, 'data');
			for (const added of [true, false]) {
				const { db, close } = await openLocal(path);
				expect(await seedDemo(db, NOW)).toBe(added);
				expect(await db.$count(document)).toBe(1);
				await close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('stop the deploy when they cannot run, without showing the password', () => {
		const run = spawnSync(process.execPath, ['scripts/migrate.ts'], {
			encoding: 'utf8',
			env: { ...process.env, DATABASE_MIGRATION_URL: 'postgres://kairan:hunter2@127.0.0.1:1/x' }
		});
		expect(run.status).toBe(1);
		expect(run.stderr).toMatch(/Migration failed/);
		expect(run.stdout + run.stderr).not.toContain('hunter2');
		// The command Netlify runs: the build, then the migrations, and a failure of either ends it.
		expect(readFileSync('netlify.toml', 'utf8')).toContain(
			'command = "pnpm build && pnpm db:migrate"'
		);
	});

	it('only ever run on a database somebody named, and only for a production deploy', () => {
		const url = 'postgres://kairan:hunter2@db.example/x';
		expect(chooseMigrationUrl({ DATABASE_URL: url })).toMatchObject({ ok: true, url });
		expect(
			chooseMigrationUrl({ DATABASE_URL: 'postgres://other/x', DATABASE_MIGRATION_URL: url })
		).toMatchObject({ ok: true, url, source: 'DATABASE_MIGRATION_URL' });
		const refused = [
			{},
			{ DATABASE_URL: 'hunter2' },
			{ DATABASE_URL: url, DATABASE_MIGRATION_URL: 'hunter2' },
			{ DATABASE_URL: url, NETLIFY: 'true', CONTEXT: 'deploy-preview' }
		];
		for (const env of refused) {
			const target = chooseMigrationUrl(env);
			expect(target.ok).toBe(false);
			expect(JSON.stringify(target)).not.toContain('hunter2');
		}
	});
});

describe('a connection to a Postgres server', () => {
	const ssl = (url: string) => postgresConnection(url).options.ssl;

	it('checks that Supabase is Supabase, and encrypts to anywhere but this computer', () => {
		const supabase = 'postgres://u:p@aws-0-us-east-2.pooler.supabase.com:6543/postgres';
		expect(ssl(supabase)).toMatchObject({ rejectUnauthorized: true });
		expect(ssl(`${supabase}?sslmode=disable`)).toMatchObject({ rejectUnauthorized: true });
		expect(ssl('postgres://u:p@db.example/x?sslmode=disable')).toBe('require');
		expect(ssl('postgres://u:p@supabase.com.example/x')).toBe('require');
		expect(ssl('postgres://u:p@127.0.0.1:5432/x')).toBe(false);
	});

	it('never repeats a mistyped address, which holds the password', () => {
		expect(() => postgresConnection('postgres://u:hunter2@host:notaport/x')).toThrow(
			/^DATABASE_URL is not a valid address\.$/
		);
	});
});

describe('TSK-5A77BB agents and notices in the schema', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(opened.db, NOW);
	});
	afterAll(() => opened.close());

	it('adds 0015 after 0014, and its tables are all there', async () => {
		const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as {
			entries: { tag: string }[];
		};
		const tags = journal.entries.map((e) => e.tag);
		expect(tags.indexOf('0015_agents_and_notices')).toBe(tags.indexOf('0014_clash_check') + 1);
		const tables = await opened.db
			.select({ name: sql<string>`table_name` })
			.from(sql`information_schema.tables`)
			.where(sql`table_schema = 'kairan'`);
		const names = tables.map((r) => r.name);
		for (const t of ['agent_token', 'notice', 'notice_setting', 'reminder_sent', 'email_outbox'])
			expect(names).toContain(t);
	});

	it('lists in its checks exactly the kinds of notice the code knows', async () => {
		const defs = await opened.db
			.select({ name: sql<string>`conname`, def: sql<string>`pg_get_constraintdef(oid)` })
			.from(sql`pg_constraint`)
			.where(sql`conname in ('notice_kind', 'notice_setting_kind')`);
		expect(defs.map((d) => d.name).sort()).toEqual(['notice_kind', 'notice_setting_kind']);
		for (const { def } of defs) {
			const listed = [...def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]);
			expect(new Set(listed)).toEqual(new Set(KINDS));
		}
	});

	it('refuses a token with no name, a long name, a loose fingerprint, or two live ones of one name', async () => {
		const { db } = opened;
		const [ana] = await db
			.insert(account)
			.values({ email: 'tokens@example.com', passwordHash: 'none', createdAt: NOW })
			.returning({ id: account.id });
		const make = (over: Partial<typeof agentToken.$inferInsert>) =>
			db.insert(agentToken).values({
				accountId: ana!.id,
				name: 'Helper',
				fingerprint: 'a'.repeat(64),
				createdAt: NOW,
				...over
			});
		await expect(make({})).resolves.toBeDefined();
		await expect(make({ fingerprint: 'b'.repeat(64), name: '' })).rejects.toThrow();
		await expect(make({ fingerprint: 'c'.repeat(64), name: 'x'.repeat(61) })).rejects.toThrow();
		await expect(make({ fingerprint: 'not hex' })).rejects.toThrow();
		await expect(make({ fingerprint: 'a'.repeat(64), name: 'Other' })).rejects.toThrow();
		// One name once among the live ones, whatever the case; a withdrawn one frees it.
		await expect(make({ fingerprint: 'd'.repeat(64), name: 'HELPER' })).rejects.toThrow();
		await db.update(agentToken).set({ withdrawnAt: NOW }).where(eq(agentToken.accountId, ana!.id));
		await expect(make({ fingerprint: 'e'.repeat(64), name: 'helper' })).resolves.toBeDefined();
	});
});
