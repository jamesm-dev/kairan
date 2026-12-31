/**
 * Restoring a full copy into a database nobody uses yet (ADR-0039 rules 5 to 7). A command runs it
 * (`pnpm restore`, scripts/restore.ts); nothing in the website imports it. It reads the whole file first and
 * checks the signature, the format, every file's count and SHA-256, that every row belongs to the copy's team,
 * that the database is at the copy's migration, and that neither the team nor any id in the copy is there
 * already. Then one transaction adds every row with its original ids and times. It only adds rows: no
 * refusal of the record is switched off, and no entry is written for what was already recorded.
 *
 * Plain Node runs this: no `$app` import, enum or parameter property. Nothing it says holds a row's content, a
 * password hash, a secret or a database address.
 */
import { eq, sql } from 'drizzle-orm';
import { organization } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { COPIED, ENTRY_WORDS, type TableCopy } from './columns.ts';
import {
	COPY_FILE_MAX,
	COPY_TEXT_MAX,
	migrationClock,
	readCopy,
	Refusal,
	signingKeyFromSecret,
	type Row
} from './format.ts';

export { COPY_FILE_MAX };

/** Words from a file, made safe to print: control and invisible characters (terminal escapes among them) go. */
export const printable = (words: string): string =>
	words.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '');

/** Makes the team owner's one-time link into the restored team and returns it, to be shown once. */
export type MakeLink = (
	db: Db,
	input: { organizationId: string; accountId: string; now: Date }
) => Promise<string>;

export type Restored =
	| {
			ok: true;
			/** True when nothing was written: the file and the database were only checked. */
			checked: boolean;
			team: { id: string; name: string };
			counts: Record<string, number>;
			/** Accounts that were already in the database with the same id and email, and were kept as they are. */
			kept: number;
			/** The owner's link, once; null when only checking, or when it could not be made. */
			link: string | null;
			linkProblem: string | null;
	  }
	| { ok: false; problem: string };

const CHUNK = 400;
const ident = sql.identifier;
const tableRef = (table: string) => sql`${ident('kairan')}.${ident(table)}`;
const chunks = (rows: Row[]): string[] => {
	const out: string[] = [];
	for (let i = 0; i < rows.length; i += CHUNK) out.push(JSON.stringify(rows.slice(i, i + CHUNK)));
	return out;
};
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Thrown inside the transaction to undo it when only checking. */
class Checked extends Error {}

/** The kind of trouble a database reported, without its message: that holds the values it refused. */
function trouble(error: unknown): string {
	const cause = ((error as { cause?: unknown })?.cause ?? error) as {
		code?: string;
		constraint?: string;
		constraint_name?: string;
		table?: string;
		table_name?: string;
	};
	const bits = [
		cause.code,
		cause.table ?? cause.table_name,
		cause.constraint ?? cause.constraint_name
	]
		.filter((b) => typeof b === 'string' && /^[A-Za-z0-9_]{1,80}$/.test(b))
		.join(' ');
	return bits || 'unknown';
}

/** Every row of the file belongs to the copy's team, holds exactly the listed columns, and nothing left out. */
function validate(teamId: string, files: Map<string, Row[]>) {
	const rowsOf = (table: string) => files.get(table) ?? [];
	const orgs = rowsOf('organization');
	if (orgs.length !== 1 || orgs[0]!.id !== teamId)
		throw new Refusal('The copy does not hold exactly the one team the manifest names.');
	const ids = (table: string) => {
		const copy = COPIED.find((c) => c.table === table)!;
		return new Set(rowsOf(table).map((r) => r[copy.key[0]!]));
	};
	for (const copy of COPIED) {
		const mine = rowsOf(copy.table);
		const wrong = (why: string) =>
			new Refusal(`The file ${copy.table}.jsonl ${why}, so the copy is refused.`);
		const parentIds =
			'via' in copy.scope && copy.scope.via ? ids(copy.scope.parent) : new Set<unknown>();
		const documents = copy.table === 'event' ? ids('document') : new Set<unknown>();
		for (const row of mine) {
			if (!same(Object.keys(row), copy.columns))
				throw wrong('has a row with other columns than the list names');
			const scope = copy.scope;
			if ('self' in scope && row[scope.self] !== teamId) throw wrong('has a row of another team');
			if ('org' in scope && row[scope.org] !== teamId) throw wrong('has a row of another team');
			if ('via' in scope && !parentIds.has(row[scope.via]))
				throw wrong('has a row that belongs to no row of this team');
			if ('record' in scope) {
				const entry = row as { organization_id: unknown; document_id: unknown; type: unknown };
				const orgOk = entry.organization_id === null || entry.organization_id === teamId;
				const docOk = entry.document_id === null || documents.has(entry.document_id);
				if (!orgOk || !docOk || (entry.organization_id === null && entry.document_id === null))
					throw wrong('has an entry of another team');
				const words = typeof entry.type === 'string' ? ENTRY_WORDS[entry.type] : undefined;
				if (!words || !Object.hasOwn(ENTRY_WORDS, entry.type as string))
					throw wrong('has a kind of entry this version does not copy');
				// Words that are left out for this kind of entry must be empty, not merely ignored.
				if (
					(!words.before && row.before !== null) ||
					(!words.after && row.after !== null) ||
					(!words.reason && row.reason !== null)
				)
					throw wrong('has an entry with words that are left out of a copy');
			}
			if (copy.only && !copy.only.values.includes(row[copy.only.column] as string))
				throw wrong('has a row that is left out of a copy');
		}
	}
}

/** How many rows of a table, among those in `json`, are already in the database by their key. */
async function present(db: Db, copy: TableCopy, json: string): Promise<number> {
	const on = sql.join(
		copy.key.map((k) => sql`t.${ident(k)} = j.${ident(k)}`),
		sql` and `
	);
	const [row] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(
			sql`${tableRef(copy.table)} t join jsonb_populate_recordset(null::${tableRef(copy.table)}, ${json}::jsonb) j on ${on}`
		);
	return row?.n ?? 0;
}

/** The accounts of the copy that are in the database already: kept when the id and email are the same. */
async function sortAccounts(db: Db, rows: Row[]): Promise<{ fresh: Row[]; kept: number }> {
	const kept = new Set<unknown>();
	for (const json of chunks(rows)) {
		const found = await db
			.select({
				id: sql<string>`t.id`,
				email: sql<string>`t.email`,
				wantId: sql<string>`j.id`,
				wantEmail: sql<string>`j.email`
			})
			.from(
				sql`${tableRef('account')} t join jsonb_populate_recordset(null::${tableRef('account')}, ${json}::jsonb) j on t.id = j.id or t.email = j.email`
			);
		for (const f of found) {
			if (f.id !== f.wantId || f.email !== f.wantEmail)
				throw new Refusal(
					'An account of the copy clashes with a different account already in the database.'
				);
			kept.add(f.id);
		}
	}
	return { fresh: rows.filter((r) => !kept.has(r.id)), kept: kept.size };
}

async function insertRows(db: Db, copy: TableCopy, rows: Row[]) {
	const later = new Set(copy.later ?? []);
	const fixed = Object.entries(copy.restoredAs ?? {});
	const names = [...copy.columns, ...fixed.map(([c]) => c)];
	const wanted = [
		...copy.columns.map((c) => (later.has(c) ? sql`null` : ident(c))),
		...fixed.map(([, v]) => sql.raw(`'${v.replaceAll("'", "''")}'`))
	];
	// The record's ids are an identity column: a restore gives the ids the copy had.
	const overriding = copy.table === 'event' ? sql`overriding system value` : sql``;
	for (const json of chunks(rows))
		await db.execute(
			sql`insert into ${tableRef(copy.table)} (${sql.join(
				names.map((n) => ident(n)),
				sql`, `
			)}) ${overriding} select ${sql.join(wanted, sql`, `)} from jsonb_populate_recordset(null::${tableRef(copy.table)}, ${json}::jsonb)`
		);
	// What points at a later table is set once that table is there.
	for (const column of later) {
		const set = rows.filter((r) => r[column] !== null);
		for (const json of chunks(set))
			await db.execute(
				sql`update ${tableRef(copy.table)} t set ${ident(column)} = j.${ident(column)} from jsonb_populate_recordset(null::${tableRef(copy.table)}, ${json}::jsonb) j where t.id = j.id`
			);
	}
}

/** Counters that run on: the next id the record gives is past the highest one the copy brought. */
async function moveCounters(db: Db) {
	const [name] = await db
		.select({ name: sql<string | null>`pg_get_serial_sequence('kairan.event', 'id')` })
		.from(sql`(select 1) as one`);
	if (!name?.name) return;
	const [top] = await db
		.select({ n: sql<string | null>`max(id)::text` })
		.from(sql`${tableRef('event')}`);
	if (!top?.n) return;
	const [now] = await db
		.select({ last: sql<string>`last_value::text`, called: sql<boolean>`is_called` })
		.from(sql.raw(name.name));
	const current = now?.called ? BigInt(now.last) : 0n;
	const target = BigInt(top.n) > current ? BigInt(top.n) : current;
	await db
		.select({ moved: sql`setval(${name.name}, ${target.toString()}::bigint, true)` })
		.from(sql`(select 1) as one`);
}

/** The last migration the database holds, as drizzle stored its time. */
async function databaseMigration(db: Db): Promise<number | null> {
	try {
		const [row] = await db
			.select({ at: sql<string>`created_at::text` })
			.from(sql`${ident('drizzle')}.${ident('__drizzle_migrations')}`)
			.orderBy(sql`created_at desc`)
			.limit(1);
		return row ? Number(row.at) : null;
	} catch {
		return null;
	}
}

/**
 * Restores `bytes` into `db`. With `check`, everything is checked and run, then undone: nothing is written.
 * `secret` is TEAM_KEY_SECRET, read from the environment by the caller, never printed.
 */
export async function restoreFullCopy(
	db: Db,
	bytes: Uint8Array,
	options: {
		secret: string | undefined;
		check: boolean;
		now: Date;
		makeLink: MakeLink;
		/** For tests: the most the file and its unpacked tables may be. */
		limits?: { file: number; text: number };
	}
): Promise<Restored> {
	try {
		const key = signingKeyFromSecret(options.secret);
		if (!key)
			throw new Refusal(
				'TEAM_KEY_SECRET is not set, or is too short, so the signature cannot be checked.'
			);
		const { manifest, files } = await readCopy(
			bytes,
			key,
			options.limits ?? { file: COPY_FILE_MAX, text: COPY_TEXT_MAX }
		);
		validate(manifest.team.id, files);

		const clock = migrationClock(manifest.migration);
		if (clock === null || (await databaseMigration(db)) !== clock)
			throw new Refusal(
				'The database is not at the migration the copy was made at. Run the migrations first.'
			);

		const counts: Record<string, number> = {};
		for (const copy of COPIED) counts[copy.table] = files.get(copy.table)!.length;
		let kept = 0;
		try {
			await db.transaction(async (tx) => {
				// Nothing of the team may be there already: not the team, not any id of the copy.
				for (const copy of COPIED) {
					if (copy.table === 'account') continue;
					for (const json of chunks(files.get(copy.table)!))
						if ((await present(tx, copy, json)) > 0)
							throw new Refusal(
								'The database already holds this team, or an id of the copy. A copy goes only into a database nobody uses yet.'
							);
				}
				for (const copy of COPIED) {
					let rows = files.get(copy.table)!;
					if (copy.table === 'account') {
						const sorted = await sortAccounts(tx, rows);
						rows = sorted.fresh;
						kept = sorted.kept;
					}
					await insertRows(tx, copy, rows);
				}
				if (options.check) throw new Checked();
				await moveCounters(tx);
			});
		} catch (error) {
			if (!(error instanceof Checked)) throw error;
		}

		if (options.check)
			return {
				ok: true,
				checked: true,
				team: manifest.team,
				counts,
				kept,
				link: null,
				linkProblem: null
			};
		const made = await ownerLink(db, manifest.team.id, options.now, options.makeLink);
		return { ok: true, checked: false, team: manifest.team, counts, kept, ...made };
	} catch (error) {
		if (error instanceof Refusal) return { ok: false, problem: error.words };
		return {
			ok: false,
			problem: `The database refused the copy (${trouble(error)}). Nothing was written.`
		};
	}
}

/** The team owner's one-time link, made after the restore, or why it could not be made. */
export async function ownerLink(
	db: Db,
	teamId: string,
	now: Date,
	makeLink: MakeLink
): Promise<{ link: string | null; linkProblem: string | null }> {
	try {
		const [team] = await db
			.select({ owner: organization.ownerAccountId })
			.from(organization)
			.where(eq(organization.id, teamId));
		if (!team) return { link: null, linkProblem: 'That team is not in this database.' };
		const link = await makeLink(db, { organizationId: teamId, accountId: team.owner, now });
		return { link, linkProblem: null };
	} catch {
		return {
			link: null,
			linkProblem:
				'The access link for the team owner could not be made. Run the command again with --link.'
		};
	}
}
