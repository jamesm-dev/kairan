import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from './local.ts';
import { account } from './schema.ts';
import { MIGRATIONS_FOLDER, type Opened } from './types.ts';

const id = (n: number) => `00000000-0000-4000-8000-0000000e${String(n).padStart(4, '0')}`;
const at = (day: number) => new Date(Date.UTC(2026, 11, day, 9));

/**
 * Migration 0023 (ADR-0049 rule 4): an account a provider had already shown to own its email starts with that
 * email shown, from its earliest such link; every other account starts not shown.
 */
describe('migration 0023 email verified', () => {
	let opened: Opened;
	let folder: string;
	beforeAll(async () => {
		folder = mkdtempSync(join(tmpdir(), 'kairan-migrations-'));
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		const journalFile = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as {
			entries: { idx: number }[];
		};
		journal.entries = journal.entries.filter((e) => e.idx <= 22);
		writeFileSync(journalFile, JSON.stringify(journal));
		opened = await openLocal('memory://', folder);
		const run = (query: ReturnType<typeof sql>) => opened.db.execute(query);
		// 1: made through Google, its own email. 2: a password, then GitHub and Google with its email, Google first.
		// 3: a password, and a GitHub account of another email. 4: a password and nothing else.
		for (const [n, email, hash] of [
			[1, 'one@example.com', ''],
			[2, 'two@example.com', 'scrypt$x'],
			[3, 'three@example.com', 'scrypt$x'],
			[4, 'four@example.com', 'scrypt$x']
		] as const)
			await run(
				sql`insert into kairan.account (id, email, password_hash, created_at) values (${id(n)}, ${email}, ${hash}, ${at(1)})`
			);
		for (const [n, provider, subject, email, day] of [
			[1, 'google', 'g-1', 'one@example.com', 2],
			[2, 'github', 'gh-2', 'two@example.com', 5],
			[2, 'google', 'g-2', 'two@example.com', 3],
			[3, 'github', 'gh-3', 'elsewhere@example.com', 4]
		] as const)
			await run(
				sql`insert into kairan.sign_in_link (provider, subject, account_id, email, linked_at) values (${provider}, ${subject}, ${id(n)}, ${email}, ${at(day)})`
			);
		await migrate(opened.db as unknown as Parameters<typeof migrate>[0], {
			migrationsFolder: MIGRATIONS_FOLDER
		});
	});
	afterAll(async () => {
		await opened.close();
		rmSync(folder, { recursive: true, force: true });
	});

	it('marks shown only the accounts a provider of the same email was linked to, from the earliest link', async () => {
		const rows = await opened.db
			.select({ id: account.id, emailVerifiedAt: account.emailVerifiedAt })
			.from(account)
			.orderBy(account.id);
		expect(rows).toEqual([
			{ id: id(1), emailVerifiedAt: at(2) },
			{ id: id(2), emailVerifiedAt: at(3) },
			{ id: id(3), emailVerifiedAt: null },
			{ id: id(4), emailVerifiedAt: null }
		]);
	});
});
