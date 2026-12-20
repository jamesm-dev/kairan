/**
 * The full copy of a team, built for its owner (ADR-0039). Owner only, the password asked again, never through an
 * assistant's key; built from the written list in `columns.ts`, signed, and recorded as one entry that holds
 * counts only. The copy is built in memory and has a size limit.
 */
import { and, asc, eq, getTableColumns, inArray, is, or, type SQL, sql } from 'drizzle-orm';
import { getTableConfig, PgTable, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { currentActing } from '#lib/server/agents/acting.ts';
import {
	claimFailureTries,
	clearFailures,
	counterKey,
	tooManyTries
} from '#lib/server/accounts/slowdown.ts';
import { verifyPassword } from '#lib/server/accounts/password.ts';
import { recordForTeam } from '#lib/server/db/record.ts';
import * as schema from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ownerOf } from '#lib/server/team/index.ts';
import { TEAM_BACKUP_MADE } from '#lib/server/team/events.ts';
import { COPIED, copiedWords, type TableCopy } from './columns.ts';
import {
	encodeRows,
	lastMigration,
	packZip,
	sha256,
	sign,
	signingKey,
	type Manifest,
	type Row
} from './format.ts';

/** What one copy may hold: the most one published request can return, as the vault's limit is. */
export type CopyLimits = { textBytes: number; zipBytes: number };
export const COPY_LIMITS: CopyLimits = { textBytes: 24 * 1024 * 1024, zipBytes: 4 * 1024 * 1024 };

export const NOT_ON =
	'A full copy is not switched on yet: this site has no TEAM_KEY_SECRET to sign it with.';
export const TOO_BIG =
	'This team’s record is too big to download at once on this site. Ask whoever runs Kairan for a copy.';
export const NOT_YOUR_PASSWORD = 'That is not your password.';
const PERSON_ONLY = 'Only you, signed in with your password, can make a full copy.';
const NOT_OWNER = 'Only the team owner can do that.';
const GONE = 'Sign in again to make a full copy.';

export type Refused = {
	ok: false;
	/** `not_owner` is the route's 404. */
	reason: 'not_owner' | 'not_on' | 'password' | 'wait' | 'too_big' | 'person_only';
	words: string;
};
export type MadeCopy = {
	ok: true;
	body: Uint8Array;
	name: string;
	counts: Record<string, number>;
};
const refused = (reason: Refused['reason'], words: string): Refused => ({
	ok: false,
	reason,
	words
});

/** The database tables by their names. */
const TABLES = new Map<string, PgTable>(
	(Object.values(schema) as unknown[])
		.filter((value): value is PgTable => is(value, PgTable))
		.map((table) => [getTableConfig(table).name, table])
);
export const tableOf = (name: string): PgTable => {
	const table = TABLES.get(name);
	if (!table) throw new Error(`There is no table ${name}.`);
	return table;
};
const columnsOf = (name: string) => {
	const byName = new Map<string, AnyPgColumn>();
	for (const column of Object.values(getTableColumns(tableOf(name))))
		byName.set(column.name, column);
	return byName;
};

/** A column as the file holds it: times in ISO form to the microsecond, large numbers as text. */
function valueOf(column: AnyPgColumn): SQL {
	if (column.columnType === 'PgTimestamp')
		return sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
	if (column.columnType === 'PgBigInt53' || column.columnType === 'PgBigInt64')
		return sql`${column}::text`;
	return sql`${column}`;
}

/** The accounts a copied row points at, besides the team's members: where each is held. */
const PEOPLE_FROM: [string, string][] = [
	['membership', 'account_id'],
	['organization', 'owner_account_id'],
	['document', 'owner_account_id'],
	['submission', 'account_id'],
	['submission_answer', 'account_id'],
	['found_clash_side', 'account_id'],
	['document_share', 'account_id'],
	['department_member', 'account_id'],
	['freshness_ask', 'account_id']
];

/** Which rows of a table are the team's. */
function belongsTo(db: Db, copy: TableCopy, organizationId: string): SQL {
	const scope = copy.scope;
	const columns = columnsOf(copy.table);
	if ('self' in scope) return eq(columns.get(scope.self)!, organizationId);
	if ('org' in scope) return eq(columns.get(scope.org)!, organizationId);
	if ('via' in scope) {
		const parent = COPIED.find((c) => c.table === scope.parent)!;
		const parentKey = columnsOf(parent.table).get(parent.key[0]!)!;
		return inArray(
			columns.get(scope.via)!,
			db
				.select({ id: parentKey })
				.from(tableOf(parent.table))
				.where(belongsTo(db, parent, organizationId))
		);
	}
	if ('people' in scope) {
		const id = columns.get('id')!;
		const held = PEOPLE_FROM.map(([table, column]) => {
			const from = COPIED.find((c) => c.table === table)!;
			const col = columnsOf(table).get(column)!;
			return inArray(
				id,
				db
					.select({ id: col })
					.from(tableOf(table))
					.where(belongsTo(db, from, organizationId))
			);
		});
		return or(...held)!;
	}
	// The record: entries about the team, and about its documents.
	const documents = COPIED.find((c) => c.table === 'document')!;
	return or(
		eq(columns.get('organization_id')!, organizationId),
		inArray(
			columns.get('document_id')!,
			db
				.select({ id: columnsOf('document').get('id')! })
				.from(tableOf('document'))
				.where(belongsTo(db, documents, organizationId))
		)
	)!;
}

/** The rows of one table the copy holds: the team's own, and only the values it names where it filters. */
function whereOf(db: Db, copy: TableCopy, organizationId: string): SQL {
	const where = belongsTo(db, copy, organizationId);
	if (!copy.only) return where;
	return and(where, inArray(columnsOf(copy.table).get(copy.only.column)!, copy.only.values))!;
}

/**
 * About how many bytes the copied columns of a table's rows hold, read before the rows themselves, so that a
 * team too large for a copy is refused before its rows fill the server's memory.
 */
export async function sizeOf(db: Db, copy: TableCopy, organizationId: string): Promise<number> {
	const columns = columnsOf(copy.table);
	const parts = copy.columns.map(
		(name) => sql`coalesce(octet_length(${columns.get(name)!}::text), 0)`
	);
	const [row] = await db
		.select({
			bytes: sql<number>`coalesce(sum(${sql.join(parts, sql` + `)}), 0)::bigint`.mapWith(Number)
		})
		.from(tableOf(copy.table))
		.where(whereOf(db, copy, organizationId));
	return row?.bytes ?? 0;
}

/** The rows of one table, as the file holds them, in key order. */
export async function rowsOf(db: Db, copy: TableCopy, organizationId: string): Promise<Row[]> {
	const columns = columnsOf(copy.table);
	const selection: Record<string, SQL> = {};
	for (const name of copy.columns) selection[name] = valueOf(columns.get(name)!);
	const where = whereOf(db, copy, organizationId);
	const rows = (await db
		.select(selection)
		.from(tableOf(copy.table))
		.where(where)
		.orderBy(...copy.key.map((k) => asc(columns.get(k)!)))) as Row[];
	// The record keeps only the words its kind of entry is allowed to carry, and never `evidence`.
	if (copy.table === 'event')
		return rows.map((row) =>
			copiedWords(
				row as Row & {
					type: string;
					before: string | null;
					after: string | null;
					reason: string | null;
				}
			)
		);
	return rows;
}

/** The name the copy downloads as: ASCII only, with the team's id so that two teams' copies differ. */
const nameOf = (teamId: string, now: Date) =>
	`kairan-full-copy-${teamId.slice(0, 8)}-${now.toISOString().slice(0, 10)}.zip`;

/**
 * The owner's full copy. The password is asked again and counted as a sign-in is; `lock` is the team-key lock
 * (null: not switched on). Nothing is recorded when the copy is refused.
 */
export async function makeFullCopy(
	db: Db,
	actorId: string,
	password: string,
	now: Date,
	options: { lock: Buffer | null; client: string; limits?: CopyLimits }
): Promise<MadeCopy | Refused> {
	// An assistant's key reaches nothing that copies a team (ADR-0039 rule 1): this is the person's own act.
	if (currentActing()) return refused('person_only', PERSON_ONLY);
	const owner = await ownerOf(db, actorId);
	if (!owner) return refused('not_owner', NOT_OWNER);
	if (!options.lock) return refused('not_on', NOT_ON);
	const key = signingKey(options.lock);
	const limits = options.limits ?? COPY_LIMITS;

	const typed = typeof password === 'string' ? password : '';
	if (typed === '') return refused('password', NOT_YOUR_PASSWORD);
	const [row] = await db
		.select({ email: schema.account.email, hash: schema.account.passwordHash })
		.from(schema.account)
		.where(eq(schema.account.id, actorId));
	if (!row) return refused('password', GONE);
	const emailKey = counterKey('fail-email', row.email);
	const clientKey = counterKey('fail-client', options.client);
	// Claimed before any scrypt work: a burst of guesses cannot all get through.
	const wait = await claimFailureTries(db, emailKey, clientKey, now);
	if (wait > 0) return refused('wait', tooManyTries(wait));
	if (!(await verifyPassword(typed, row.hash))) return refused('password', NOT_YOUR_PASSWORD);
	await clearFailures(db, emailKey, clientKey);

	// One look at the whole team: every table is read at the same moment.
	const built = await db.transaction(
		async (tx) => {
			const files = new Map<string, string>();
			const entries: Manifest['files'] = {};
			const counts: Record<string, number> = {};
			let total = 0;
			for (const copy of COPIED) {
				// Measured first: a table that cannot fit is never read whole into memory.
				if (total + (await sizeOf(tx, copy, owner.organizationId)) > limits.textBytes) return null;
				const rows = await rowsOf(tx, copy, owner.organizationId);
				const text = encodeRows(rows, copy.columns);
				const bytes = Buffer.byteLength(text);
				total += bytes;
				if (total > limits.textBytes) return null;
				files.set(copy.table, text);
				entries[copy.table] = { rows: rows.length, bytes, sha256: sha256(text) };
				counts[copy.table] = rows.length;
			}
			const [team] = await tx
				.select({ id: schema.organization.id, name: schema.organization.name })
				.from(schema.organization)
				.where(eq(schema.organization.id, owner.organizationId));
			return { files, entries, counts, team: team! };
		},
		{ isolationLevel: 'repeatable read', accessMode: 'read only' }
	);
	if (!built) return refused('too_big', TOO_BIG);

	const manifest = sign(key, {
		format: 1,
		migration: lastMigration(),
		madeAt: now.toISOString(),
		team: built.team,
		files: built.entries
	});
	const body = await packZip(manifest, built.files, now);
	if (body.length > limits.zipBytes) return refused('too_big', TOO_BIG);

	// The record says that a copy was made and how much it held, never what.
	await recordForTeam(
		db,
		owner.organizationId,
		[
			{
				type: TEAM_BACKUP_MADE,
				actorLabel: owner.label,
				viaAgent: false,
				at: now,
				before: null,
				after: JSON.stringify(built.counts),
				reason: null
			}
		],
		async () => {}
	);
	return { ok: true, body, name: nameOf(built.team.id, now), counts: built.counts };
}
