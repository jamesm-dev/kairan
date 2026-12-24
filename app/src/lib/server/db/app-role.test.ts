import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from './local.ts';
import type { Opened } from './types.ts';

const T0 = new Date('2026-12-24T09:00:00Z');

/**
 * Migration 0024 (ADR-0050): the role the published app runs as. It reads and changes the app's tables, and may
 * only add to the record. It owns nothing, so it cannot turn the record's trigger off, nor change or drop a table.
 */
describe('migration 0024 the app role', () => {
	let opened: Opened;
	const run = (query: ReturnType<typeof sql>) => opened.db.execute(query);
	/** The database's error code for a statement run as the app role, or 'ok'. */
	const asApp = async (query: ReturnType<typeof sql>): Promise<string> => {
		await run(sql`set role kairan_app`);
		try {
			await run(query);
			return 'ok';
		} catch (error) {
			const cause = (error as { cause?: { code?: string } }).cause ?? (error as { code?: string });
			return cause?.code ?? 'unknown';
		} finally {
			await run(sql`reset role`);
		}
	};

	beforeAll(async () => {
		opened = await openLocal('memory://');
		await run(
			sql`insert into kairan.account (id, email, password_hash, created_at) values ('00000000-0000-4000-8000-00000000f001', 'role@example.com', '', ${T0})`
		);
		await run(
			sql`insert into kairan.organization (id, name, owner_account_id, created_at) values ('00000000-0000-4000-8000-00000000f002', 'Role', '00000000-0000-4000-8000-00000000f001', ${T0})`
		);
	});
	afterAll(() => opened.close());

	const entry = sql`insert into kairan.event (organization_id, type, actor_label, at) values ('00000000-0000-4000-8000-00000000f002', 'team.renamed', 'Owner', ${T0})`;

	it('adds to the record and reads it', async () => {
		expect(await asApp(entry)).toBe('ok');
		expect(await asApp(sql`select count(*) from kairan.event`)).toBe('ok');
	});

	it('cannot change, delete or empty the record, nor turn its trigger off or drop it', async () => {
		await run(entry);
		const denied = '42501';
		expect(await asApp(sql`update kairan.event set reason = 'changed'`)).toBe(denied);
		expect(await asApp(sql`delete from kairan.event`)).toBe(denied);
		expect(await asApp(sql`truncate kairan.event`)).toBe(denied);
		expect(await asApp(sql`alter table kairan.event disable trigger event_append_only`)).toBe(
			denied
		);
		expect(await asApp(sql`drop trigger event_append_only on kairan.event`)).toBe(denied);
		expect(await asApp(sql`drop table kairan.event`)).toBe(denied);
		expect(await asApp(sql`create table kairan.other (id int)`)).toBe(denied);
		// Still there, unchanged, whatever the app role tried.
		const rows = (await run(
			sql`select count(*)::int as n from kairan.event where reason = 'changed'`
		)) as unknown as { rows: { n: number }[] };
		expect(rows.rows[0]?.n).toBe(0);
	});

	it('reads and changes every other table of the app, a table added by a later migration included', async () => {
		expect(
			await asApp(
				sql`update kairan.account set site_admin = false where email = 'role@example.com'`
			)
		).toBe('ok');
		const tables = (await run(
			sql`select table_name from information_schema.tables where table_schema = 'kairan' and table_type = 'BASE TABLE' order by table_name`
		)) as unknown as { rows: { table_name: string }[] };
		expect(tables.rows.length).toBeGreaterThan(30);
		for (const { table_name } of tables.rows) {
			const can = (await run(
				sql`select has_table_privilege('kairan_app', ${`kairan.${table_name}`}, 'SELECT') as s,
					has_table_privilege('kairan_app', ${`kairan.${table_name}`}, 'INSERT') as i,
					has_table_privilege('kairan_app', ${`kairan.${table_name}`}, 'UPDATE') as u,
					has_table_privilege('kairan_app', ${`kairan.${table_name}`}, 'DELETE') as d`
			)) as unknown as { rows: { s: boolean; i: boolean; u: boolean; d: boolean }[] };
			const event = table_name === 'event';
			expect({ table_name, ...can.rows[0] }).toEqual({
				table_name,
				s: true,
				i: true,
				u: !event,
				d: !event
			});
		}
		// What a later migration makes, as the role that runs the migrations, the app role may use.
		await run(sql`create table kairan.added_later (id int)`);
		expect(await asApp(sql`insert into kairan.added_later values (1)`)).toBe('ok');
		await run(sql`drop table kairan.added_later`);
	});
});
