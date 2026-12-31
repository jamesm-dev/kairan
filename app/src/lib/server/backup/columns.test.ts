import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { is } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from '#lib/server/db/schema.ts';
import { COPIED, copiedWords, ENTRY_WORDS, NOT_COPIED, NOT_ENTRY_TYPES } from './columns.ts';

/** TSK-0CCC77: the written list is checked against the live schema, so nothing private is copied by default. */
const tables = (Object.values(schema) as unknown[])
	.filter((value): value is PgTable => is(value, PgTable))
	.map((table) => getTableConfig(table));

describe('TSK-0CCC77 every table and column is in the written list of the full copy', () => {
	it('puts every table of the schema in exactly one of the copied and not-copied lists', () => {
		const names = tables.map((t) => t.name).sort();
		const copied = COPIED.map((c) => c.table);
		expect(new Set(copied).size).toBe(copied.length);
		const twice = copied.filter((t) => t in NOT_COPIED);
		expect(twice).toEqual([]);
		expect([...copied, ...Object.keys(NOT_COPIED)].sort()).toEqual(names);
		for (const [table, why] of Object.entries(NOT_COPIED))
			expect(why.length, table).toBeGreaterThan(10);
	});

	it('puts every column of every copied table in the copied or the left-out list, never both', () => {
		for (const copy of COPIED) {
			const real = tables.find((t) => t.name === copy.table)!.columns.map((c) => c.name);
			const left = Object.keys(copy.leftOut);
			expect(
				copy.columns.filter((c) => left.includes(c)),
				copy.table
			).toEqual([]);
			expect([...copy.columns, ...left].sort(), copy.table).toEqual([...real].sort());
			for (const why of Object.values(copy.leftOut)) expect(why.length).toBeGreaterThan(10);
			expect(
				copy.key.every((k) => copy.columns.includes(k)),
				copy.table
			).toBe(true);
			expect(
				(copy.later ?? []).every((k) => copy.columns.includes(k)),
				copy.table
			).toBe(true);
			// What a restore writes in place of a column is a column the copy leaves out.
			expect(
				Object.keys(copy.restoredAs ?? {}).every((k) => left.includes(k)),
				copy.table
			).toBe(true);
			if (copy.only) expect(copy.columns).toContain(copy.only.column);
			const scope = copy.scope;
			if ('org' in scope) expect(copy.columns).toContain(scope.org);
			if ('via' in scope) expect(copy.columns).toContain(scope.via);
		}
	});

	it('copies only the values it names of a column it filters on, and gives a reason for every other value', () => {
		for (const copy of COPIED) {
			if (!copy.only) continue;
			const column = tables
				.find((t) => t.name === copy.table)!
				.columns.find((c) => c.name === copy.only!.column)!;
			// Every value the database allows is either copied or left out with a reason, never neither.
			expect(column.enumValues, copy.table).toBeDefined();
			expect([...copy.only.values, ...Object.keys(copy.only.leftOut)].sort(), copy.table).toEqual(
				[...column.enumValues!].sort()
			);
			expect(copy.only.values.filter((v) => v in copy.only!.leftOut)).toEqual([]);
			for (const [value, why] of Object.entries(copy.only.leftOut))
				expect(why.length, value).toBeGreaterThan(10);
		}
	});

	it('lists every table after the tables it points at, except the columns written later', () => {
		const at = new Map(COPIED.map((c, i) => [c.table, i]));
		for (const copy of COPIED) {
			const config = tables.find((t) => t.name === copy.table)!;
			for (const fk of config.foreignKeys) {
				const ref = fk.reference();
				const target = getTableConfig(ref.foreignTable).name;
				const columns = ref.columns.map((c) => c.name);
				const mine = at.get(copy.table)!;
				const theirs = at.get(target);
				// A table that is not copied (a permission) is in every database already.
				if (theirs === undefined) {
					expect(
						target in NOT_COPIED || target === 'permission',
						`${copy.table} -> ${target}`
					).toBe(true);
					continue;
				}
				const later = columns.every((c) => (copy.later ?? []).includes(c));
				if (theirs >= mine) expect(later, `${copy.table} -> ${target}`).toBe(true);
			}
		}
	});

	it('copies no column that holds a secret, and writes what the restore cannot leave empty as empty', () => {
		const copied = COPIED.flatMap((c) => c.columns.map((col) => `${c.table}.${col}`));
		for (const secret of [
			'account.password_hash',
			'team_key.sealed',
			'event.evidence',
			'session.id',
			'invite.token_hash',
			'access_reset.token_hash',
			'agent_token.fingerprint',
			'recovery_code.code_hash'
		])
			expect(copied).not.toContain(secret);
		const account = COPIED.find((c) => c.table === 'account')!;
		expect(account.columns).toEqual(['id', 'email', 'created_at', 'deleted_at']);
		expect(account.restoredAs).toEqual({ password_hash: '' });
	});
});

describe('TSK-0CCC77 every kind of entry in the record is in the written list', () => {
	const sources = import.meta.glob<string>(
		['/src/lib/**/*.ts', '!/src/lib/**/*.test.ts', '!/src/lib/**/*.fixture.ts'],
		{
			query: '?raw',
			import: 'default',
			eager: true
		}
	);

	it('knows every quoted word.word the code could write as an entry, or says why it is not one', () => {
		const found = new Set<string>();
		for (const [path, source] of Object.entries(sources)) {
			// The copy's own files name them all, and file and table names besides.
			if (path.includes('/server/backup/')) continue;
			for (const m of source.matchAll(/['"`]([a-z_]+\.[a-z_]+)['"`]/g)) found.add(m[1]!);
		}
		expect(found.size).toBeGreaterThan(50);
		const unknown = [...found].filter((t) => !(t in ENTRY_WORDS) && !(t in NOT_ENTRY_TYPES)).sort();
		expect(unknown).toEqual([]);
		// And nothing listed is a typo: every listed kind is written somewhere.
		const missing = Object.keys(ENTRY_WORDS).filter((t) => !found.has(t));
		expect(missing).toEqual([]);
		for (const [name, why] of Object.entries(NOT_ENTRY_TYPES)) {
			expect(why.length, name).toBeGreaterThan(5);
			expect(ENTRY_WORDS[name], name).toBeUndefined();
		}
	});

	it('copies no words of a suggestion entry and never the words given to an assistant', () => {
		for (const type of ['suggestion.offered', 'suggestion.taken', 'suggestion.ignored'])
			expect(ENTRY_WORDS[type], type).toEqual({ before: false, after: false, reason: true });
		const row = copiedWords({
			type: 'suggestion.offered',
			before: 'a unique old wording',
			after: 'a unique new wording',
			reason: null,
			evidence: 'what I said to my assistant'
		} as { type: string; before: string | null; after: string | null; reason: string | null });
		expect(row).toMatchObject({ before: null, after: null, evidence: null });
		const edited = copiedWords({ type: 'section.edited', before: 'a', after: 'b', reason: 'c' });
		expect(edited).toEqual({
			type: 'section.edited',
			before: 'a',
			after: 'b',
			reason: 'c',
			evidence: null
		});
		// A kind of entry nobody listed is refused, not copied.
		expect(() =>
			copiedWords({ type: 'made.up', before: null, after: null, reason: null })
		).toThrow();
	});
});
