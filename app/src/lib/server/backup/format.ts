/**
 * The file a full copy is (ADR-0039 rules 2 and 5): one zip holding `manifest.json` and one `<table>.jsonl` per
 * table, a row a line, each value as the database holds it. The manifest names the format, the last migration, the
 * team, the moment and every file's count and SHA-256, and is signed with a key only the site holds.
 *
 * Plain Node runs the restore command, so this file has no `$app` import, enum or parameter property.
 */
import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import JSZip from 'jszip';
import journal from '../../../../drizzle/meta/_journal.json' with { type: 'json' };
import { COPIED } from './columns.ts';

/** A value from the file, shown in a refusal: no hidden or control characters, and not long. */
const shown = (value: unknown): string =>
	String(value)
		.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '')
		.slice(0, 80);

export const FORMAT = 1;
export const MANIFEST = 'manifest.json';

/** What a person is told when the file or the database is not right: fixed words, never a row's content. */
export class Refusal extends Error {
	words: string;
	constructor(words: string) {
		super(words);
		this.words = words;
	}
}

export type FileEntry = { rows: number; bytes: number; sha256: string };
export type Manifest = {
	format: number;
	migration: string;
	madeAt: string;
	team: { id: string; name: string };
	files: Record<string, FileEntry>;
	signature?: string;
};
export type Row = Record<string, unknown>;

/** The tag of the last migration in this version of Kairan. */
export const lastMigration = (): string => journal.entries[journal.entries.length - 1]!.tag;
/** When the migration with this tag was made, as drizzle stores it in the database, or null if there is none. */
export const migrationClock = (tag: string): number | null =>
	journal.entries.find((e) => e.tag === tag)?.when ?? null;

/** The file name of a table. */
export const fileOf = (table: string) => `${table}.jsonl`;

export const sha256 = (bytes: Uint8Array | string) =>
	createHash('sha256').update(bytes).digest('hex');

/**
 * The key that signs a copy: drawn from the team-key lock under a label of its own, so that the key that
 * locks team keys is never used for anything else and a signature never says anything about it.
 */
export function signingKey(lock: Buffer): Buffer {
	return Buffer.from(hkdfSync('sha256', lock, '', 'kairan full copy signature v1', 32));
}
/**
 * The team-key lock for a TEAM_KEY_SECRET value, drawn as `team/key.ts` draws it (a test holds the two equal). It
 * is written out here because that file cannot be read by the restore command, which plain Node runs.
 */
export function lockOf(secret: string | undefined | null): Buffer | null {
	if (!secret || secret.length < 32) return null;
	return Buffer.from(hkdfSync('sha256', secret, '', 'kairan team key v1', 32));
}
/** The signing key for a TEAM_KEY_SECRET value, or null when it is unset or too short. */
export function signingKeyFromSecret(secret: string | undefined | null): Buffer | null {
	const lock = lockOf(secret);
	return lock ? signingKey(lock) : null;
}

/** JSON with every object's keys in order, so the same manifest is the same bytes anywhere. */
export function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
	if (value && typeof value === 'object') {
		const entries = Object.entries(value as Row)
			.filter(([, v]) => v !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
	}
	return JSON.stringify(value);
}

const mac = (key: Buffer, manifest: Manifest) => {
	const rest: Manifest = { ...manifest };
	delete rest.signature;
	return createHmac('sha256', key).update(canonical(rest)).digest();
};

export const sign = (key: Buffer, manifest: Manifest): Manifest => ({
	...manifest,
	signature: mac(key, manifest).toString('hex')
});

/** True only for a manifest signed with this key, compared in constant time. */
export function signedBy(key: Buffer, manifest: Manifest): boolean {
	if (typeof manifest.signature !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.signature))
		return false;
	return timingSafeEqual(mac(key, manifest), Buffer.from(manifest.signature, 'hex'));
}

/** One row a line, the columns in the order of the list. */
export function encodeRows(rows: Row[], columns: string[]): string {
	let out = '';
	for (const row of rows) {
		const ordered: Row = {};
		for (const c of columns) ordered[c] = row[c] === undefined ? null : row[c];
		out += JSON.stringify(ordered) + '\n';
	}
	return out;
}

/** The rows of a file, or a refusal when a line is not one JSON object. */
export function decodeRows(text: string, table: string): Row[] {
	const rows: Row[] = [];
	for (const line of text.split('\n')) {
		if (line === '') continue;
		let value: unknown;
		try {
			value = JSON.parse(line);
		} catch {
			throw new Refusal(`The file ${fileOf(table)} holds a line that is not a row.`);
		}
		if (!value || typeof value !== 'object' || Array.isArray(value))
			throw new Refusal(`The file ${fileOf(table)} holds a line that is not a row.`);
		rows.push(value as Row);
	}
	return rows;
}

/** The zip of a copy: the signed manifest and each table's file. Dates are fixed so the same copy is the same bytes. */
export async function packZip(
	manifest: Manifest,
	files: Map<string, string>,
	date: Date
): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', { date, createFolders: false });
	for (const [table, text] of files) zip.file(fileOf(table), text, { date, createFolders: false });
	return zip.generateAsync({
		type: 'uint8array',
		compression: 'DEFLATE',
		compressionOptions: { level: 6 }
	});
}

/** The most a manifest may be: a few lines for each table. */
const MANIFEST_MAX = 64 * 1024;
/** The most a copy file may be on disk, and the most its tables may hold once unpacked. */
export const COPY_FILE_MAX = 512 * 1024 * 1024;
export const COPY_TEXT_MAX = 256 * 1024 * 1024;

/** The parts of a zip entry used here: JSZip's own types leave out its streaming reader. */
type Piece = {
	on(event: 'data', fn: (chunk: Uint8Array) => void): Piece;
	on(event: 'error', fn: () => void): Piece;
	on(event: 'end', fn: () => void): Piece;
	pause(): Piece;
	resume(): Piece;
};
type Entry = {
	_data?: { uncompressedSize?: number };
	internalStream(type: 'uint8array'): Piece;
};

/**
 * One zip entry, read in pieces and counted as it comes out: more than `limit` bytes stops the reading at once,
 * so a small crafted zip cannot expand to gigabytes before it is refused. The size the zip's directory
 * declares is checked first, but it is only a claim: the count is what is trusted.
 */
function readLimited(entry: Entry, limit: number, tooBig: string): Promise<Uint8Array> {
	const declared = entry._data?.uncompressedSize;
	if (typeof declared === 'number' && declared > limit) return Promise.reject(new Refusal(tooBig));
	return new Promise((resolve, reject) => {
		const parts: Uint8Array[] = [];
		let size = 0;
		const stream: Piece = entry.internalStream('uint8array');
		stream
			.on('data', (chunk: Uint8Array) => {
				size += chunk.length;
				if (size > limit) {
					stream.pause();
					reject(new Refusal(tooBig));
					return;
				}
				parts.push(chunk);
			})
			.on('error', () => reject(new Refusal('The zip cannot be read.')))
			.on('end', () => resolve(Buffer.concat(parts)))
			.resume();
	});
}

/**
 * A copy read and checked as a file, before any database is asked: the manifest's signature, format and
 * migration, and every file's count and SHA-256. A refusal says which kind of thing is wrong, never a row.
 */
export async function readCopy(
	bytes: Uint8Array,
	key: Buffer,
	limits: { file: number; text: number } = { file: COPY_FILE_MAX, text: COPY_TEXT_MAX }
): Promise<{ manifest: Manifest; files: Map<string, Row[]> }> {
	if (bytes.length > limits.file) throw new Refusal('That file is too big to be a full copy.');
	let zip: JSZip;
	try {
		zip = await JSZip.loadAsync(bytes);
	} catch {
		throw new Refusal('That is not a full copy of a team: it is not a zip file.');
	}
	const manifestEntry = zip.file(MANIFEST);
	if (!manifestEntry) throw new Refusal('That is not a full copy of a team: it has no manifest.');
	const raw = await readLimited(
		manifestEntry as unknown as Entry,
		MANIFEST_MAX,
		'That is not a full copy of a team: its manifest is too big.'
	);
	let manifest: Manifest;
	try {
		manifest = JSON.parse(new TextDecoder().decode(raw)) as Manifest;
	} catch {
		throw new Refusal('That is not a full copy of a team: its manifest cannot be read.');
	}
	if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
		throw new Refusal('That is not a full copy of a team: its manifest cannot be read.');
	// First of all, before anything in it is believed.
	if (!signedBy(key, manifest))
		throw new Refusal(
			'The signature is wrong: this file was changed, or was made where TEAM_KEY_SECRET is not the same.'
		);
	if (manifest.format !== FORMAT)
		throw new Refusal(
			`This file is in format ${shown(manifest.format)}; this version reads format ${FORMAT}.`
		);
	if (manifest.migration !== lastMigration())
		throw new Refusal(
			`This copy was made at migration ${shown(manifest.migration)}, and this version of Kairan is at ${lastMigration()}. Restore it with the version that made it.`
		);
	const tables = COPIED.map((c) => c.table);
	const named = Object.keys(manifest.files ?? {});
	if (named.length !== tables.length || !tables.every((t) => named.includes(t)))
		throw new Refusal('The manifest does not list the tables this version copies.');
	const present = Object.keys(zip.files).filter((n) => !zip.files[n]!.dir);
	const expected = new Set([MANIFEST, ...tables.map(fileOf)]);
	if (present.length !== expected.size || !present.every((n) => expected.has(n)))
		throw new Refusal('The zip holds files the manifest does not name, or lacks some it names.');

	// What the signed manifest says each file is, before any of them is unpacked.
	let total = 0;
	for (const table of tables) {
		const claimed = manifest.files[table]!.bytes;
		if (!Number.isSafeInteger(claimed) || claimed < 0)
			throw new Refusal('The manifest holds a size that cannot be right.');
		total += claimed;
	}
	if (total > limits.text) throw new Refusal('The copy holds more than this version unpacks.');

	const files = new Map<string, Row[]>();
	for (const table of tables) {
		const entry = manifest.files[table]!;
		const file = await readLimited(
			zip.file(fileOf(table)) as unknown as Entry,
			entry.bytes,
			`The file ${fileOf(table)} is not as it was when the copy was made.`
		);
		if (sha256(file) !== entry.sha256 || file.length !== entry.bytes)
			throw new Refusal(`The file ${fileOf(table)} is not as it was when the copy was made.`);
		const rows = decodeRows(new TextDecoder().decode(file), table);
		if (rows.length !== entry.rows)
			throw new Refusal(`The file ${fileOf(table)} does not hold the rows the manifest counts.`);
		files.set(table, rows);
	}
	return { manifest, files };
}
