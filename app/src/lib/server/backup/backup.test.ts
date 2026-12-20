import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, getTableColumns, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_ACCOUNT, DEMO_OTHER_ACCOUNT, seedDemoAccount } from '#lib/server/accounts/demo.ts';
import { actingThrough } from '#lib/server/agents/acting.ts';
import { openDocument } from '#lib/server/access/index.ts';
import { drainAll } from '#lib/server/checks/worker.ts';
import { openLocal } from '#lib/server/db/local.ts';
import {
	account,
	agentToken,
	document,
	event,
	emailOutbox,
	newDraft,
	notice,
	organization,
	section,
	submission,
	suggestion,
	teamKey
} from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { lockFrom, SECRET_MIN_LENGTH } from '#lib/server/team/key.ts';
import { COPY_LIMITS, makeFullCopy, rowsOf, sizeOf, tableOf } from './export.ts';
import { FREE_FAILURES_PER_EMAIL } from '#lib/server/accounts/slowdown.ts';
import { COPIED } from './columns.ts';
import {
	encodeRows,
	canonical,
	decodeRows,
	fileOf,
	lockOf,
	packZip,
	readCopy,
	sha256,
	sign,
	signedBy,
	signingKey,
	signingKeyFromSecret,
	type Manifest,
	type Row
} from './format.ts';
import { printable, restoreFullCopy, type MakeLink } from './restore.ts';

const SECRET = 'a test secret that is long enough to lock with';
const LOCK = lockFrom(SECRET)!;
const KEY = signingKey(LOCK);
const NOW = new Date('2026-12-15T09:00:00Z');
const LATER = new Date('2026-12-15T10:00:00Z');
const PASSWORD = DEMO_ACCOUNT.password;
const CLIENT = '203.0.113.9';
/** A copy is allowed once in ten minutes: later copies in one team are made this many minutes after the first. */
const later = (minutes: number, from = LATER) => new Date(from.getTime() + minutes * 60_000);

const PHRASES = {
	waiting: 'zebra-quartz waiting-change wording idea',
	official: 'marmalade-comet official-line wording idea',
	evidence: 'pelican-lantern what I told my assistant',
	offeredBefore: 'orchid-anvil old words of an offered suggestion',
	offeredAfter: 'tundra-violin new words of an offered suggestion',
	draft: 'saffron-glacier a private draft of a new document',
	sealed: 'v2:walnut-harbor-sealed-key-material'
};

const stubLink: MakeLink = (_db, input) => Promise.resolve(`stub-link-for-${input.accountId}`);
const rowKey = (copy: (typeof COPIED)[number], row: Row) =>
	copy.key.map((k) => String(row[k])).join('|');

/** A copy edited and signed again with the right key, as someone who held the secret could, to test each refusal. */
async function forged(
	bytes: Uint8Array,
	change: (files: Map<string, Row[]>, manifest: Manifest) => void
) {
	const { manifest, files } = await readCopy(bytes, KEY);
	change(files, manifest);
	const texts = new Map<string, string>();
	const entries: Manifest['files'] = {};
	for (const copy of COPIED) {
		const rows = files.get(copy.table)!;
		const text = rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
		texts.set(copy.table, text);
		entries[copy.table] = {
			rows: rows.length,
			bytes: Buffer.byteLength(text),
			sha256: sha256(text)
		};
	}
	return packZip(sign(KEY, { ...manifest, files: entries }), texts, NOW);
}

describe('TSK-0CCC77 the full copy and its restore', () => {
	let source: Opened;
	let ownerId: string;
	let otherOwnerId: string;
	let orgId: string;
	let copyBytes: Uint8Array;
	let counts: Record<string, number>;
	const opened: Opened[] = [];
	const fresh = async () => {
		const o = await openLocal('memory://');
		opened.push(o);
		return o.db;
	};

	const propOf = (table: string, column: string) =>
		Object.entries(getTableColumns(tableOf(table))).find(([, c]) => c.name === column)![0];
	const colOf = (table: string, column: string) =>
		getTableColumns(tableOf(table))[propOf(table, column)]!;
	/** The keys of every copied table's rows, chosen from a database on its own: by team, parent, or document. */
	const keysIn = (copy: (typeof COPIED)[number], rows: Record<string, unknown>[]) =>
		rows.map((r) => copy.key.map((k) => String(r[propOf(copy.table, k)])).join('|')).sort();
	async function teamRowsIn(db: Db, team: string) {
		const all = async (table: string, where: SQL | undefined) =>
			(await db.select().from(tableOf(table)).where(where)) as Record<string, unknown>[];
		const ids = (rows: Record<string, unknown>[], column = 'id') =>
			rows.map((r) => String(r[column]));
		const within = (table: string, column: string, list: string[]) =>
			list.length ? inArray(colOf(table, column), list) : sql`false`;
		const out = new Map<string, Record<string, unknown>[]>();
		out.set('organization', await all('organization', eq(colOf('organization', 'id'), team)));
		for (const t of [
			'role',
			'membership',
			'department',
			'document',
			'submission',
			'check_entry',
			'found_clash',
			'freshness_ask'
		])
			out.set(t, await all(t, eq(colOf(t, 'organization_id'), team)));
		const roles = ids(out.get('role')!);
		const departments = ids(out.get('department')!);
		const documents = ids(out.get('document')!);
		const submissions = ids(out.get('submission')!);
		const clashes = ids(out.get('found_clash')!);
		out.set(
			'role_permission',
			await all('role_permission', within('role_permission', 'role_id', roles))
		);
		out.set(
			'department_member',
			await all('department_member', within('department_member', 'department_id', departments))
		);
		for (const t of ['document_department', 'document_share', 'section', 'finding'])
			out.set(t, await all(t, within(t, 'document_id', documents)));
		out.set(
			'suggestion',
			await all(
				'suggestion',
				and(
					within('suggestion', 'document_id', documents),
					ne(colOf('suggestion', 'kind'), 'wording')
				)
			)
		);
		for (const t of ['submission_step', 'submission_answer'])
			out.set(t, await all(t, within(t, 'submission_id', submissions)));
		out.set(
			'found_clash_side',
			await all('found_clash_side', within('found_clash_side', 'clash_id', clashes))
		);
		out.set(
			'event',
			await all(
				'event',
				and(
					or(
						eq(colOf('event', 'organization_id'), team),
						within('event', 'document_id', documents)
					),
					// The entry a copy writes about itself comes after what it holds: it is in the next copy.
					ne(colOf('event', 'type'), 'team.backup_made')
				)
			)
		);
		// The people: members past and present, and anyone a row of the team points at.
		const people = new Set<string>();
		for (const [t, c] of [
			['membership', 'account_id'],
			['organization', 'owner_account_id'],
			['document', 'owner_account_id'],
			['submission', 'account_id'],
			['submission_answer', 'account_id'],
			['found_clash_side', 'account_id'],
			['document_share', 'account_id'],
			['department_member', 'account_id'],
			['freshness_ask', 'account_id']
		] as const)
			for (const r of out.get(t)!) if (r[propOf(t, c)]) people.add(String(r[propOf(t, c)]));
		out.set('account', await all('account', within('account', 'id', [...people])));
		const keys = new Map<string, string[]>();
		for (const copy of COPIED) keys.set(copy.table, keysIn(copy, out.get(copy.table)!));
		return keys;
	}

	beforeAll(async () => {
		source = await openLocal('memory://');
		const db = source.db;
		await seedDemoAccount(db, NOW);
		await drainAll(db, { hosted: false, lock: null }, () => LATER);
		const idOf = async (email: string) =>
			(await db.select({ id: account.id }).from(account).where(eq(account.email, email)))[0]!.id;
		ownerId = await idOf(DEMO_ACCOUNT.email);
		otherOwnerId = await idOf(DEMO_OTHER_ACCOUNT.email);
		orgId = (
			await db
				.select({ id: organization.id })
				.from(organization)
				.where(eq(organization.ownerAccountId, ownerId))
		)[0]!.id;

		// Words only one person sees, and secrets: every one of them must stay out of the copy.
		const [waiting] = await db
			.select()
			.from(submission)
			.where(and(eq(submission.organizationId, orgId), eq(submission.status, 'waiting')))
			.limit(1);
		const [line] = await db
			.select()
			.from(section)
			.where(eq(section.documentId, waiting!.documentId))
			.limit(1);
		await db.insert(suggestion).values([
			{
				kind: 'wording',
				documentId: waiting!.documentId,
				submissionId: waiting!.id,
				sectionId: line!.id,
				text: PHRASES.waiting,
				state: 'offered',
				at: NOW
			},
			{
				kind: 'wording',
				documentId: waiting!.documentId,
				sectionId: line!.id,
				text: PHRASES.official,
				state: 'offered',
				at: NOW
			}
		]);
		await db.insert(event).values([
			{
				documentId: waiting!.documentId,
				organizationId: orgId,
				sectionId: line!.id,
				type: 'suggestion.offered',
				actorLabel: 'Kairan checker',
				viaAgent: false,
				at: NOW,
				before: PHRASES.offeredBefore,
				after: PHRASES.offeredAfter
			},
			{
				documentId: waiting!.documentId,
				organizationId: orgId,
				type: 'section.edited',
				actorLabel: 'Demo',
				viaAgent: true,
				agentName: 'Helper',
				at: NOW,
				before: 'a',
				after: 'b',
				evidence: PHRASES.evidence
			}
		]);
		await db.insert(newDraft).values({
			accountId: ownerId,
			organizationId: orgId,
			title: 'Draft',
			text: PHRASES.draft,
			createdAt: NOW,
			savedAt: NOW
		});
		await db.insert(teamKey).values({
			organizationId: orgId,
			provider: 'anthropic',
			sealed: PHRASES.sealed,
			lastFour: 'wxyz',
			setAt: NOW
		});
		await db.insert(agentToken).values({
			accountId: ownerId,
			name: 'Key',
			fingerprint: 'a'.repeat(64),
			createdAt: NOW
		});

		const made = await makeFullCopy(db, ownerId, PASSWORD, LATER, { lock: LOCK, client: CLIENT });
		if (!made.ok) throw new Error(made.words);
		copyBytes = made.body;
		counts = made.counts;
	});
	afterAll(async () => {
		await source.close();
		for (const o of opened) await o.close();
	});

	describe('making the copy', () => {
		it('is a signed zip with a manifest and one file for each table, counted and hashed', async () => {
			const { manifest, files } = await readCopy(copyBytes, KEY);
			expect(manifest.format).toBe(1);
			expect(manifest.migration).toMatch(/^\d{4}_/);
			expect(manifest.team.id).toBe(orgId);
			expect(Object.keys(manifest.files)).toEqual(COPIED.map((c) => c.table));
			for (const copy of COPIED) {
				expect(manifest.files[copy.table]!.rows).toBe(files.get(copy.table)!.length);
				expect(manifest.files[copy.table]!.rows).toBe(counts[copy.table]);
			}
			// A lot is in it: documents, record, changes, checks.
			expect(counts.document).toBeGreaterThan(5);
			expect(counts.event).toBeGreaterThan(50);
			expect(counts.submission).toBeGreaterThan(0);
			expect(counts.check_entry).toBeGreaterThan(0);
			const zip = await JSZip.loadAsync(copyBytes);
			expect(Object.keys(zip.files).sort()).toEqual(
				['manifest.json', ...COPIED.map((c) => fileOf(c.table))].sort()
			);
		});

		it('holds exactly the rows of the team, as a second look at the source database finds them', async () => {
			const wanted = await teamRowsIn(source.db, orgId);
			const { files } = await readCopy(copyBytes, KEY);
			for (const copy of COPIED) {
				const held = files
					.get(copy.table)!
					.map((r) => copy.key.map((k) => String(r[k])).join('|'))
					.sort();
				expect(held, copy.table).toEqual(wanted.get(copy.table));
			}
			// And the look is not empty: the other team has rows of its own that it did not take.
			expect(wanted.get('document')!.length).toBe(counts.document);
		});

		it('holds only this team, and none of the other team’s documents or people', async () => {
			const { files } = await readCopy(copyBytes, KEY);
			const people = files.get('account')!.map((r) => r.id);
			expect(people).toContain(ownerId);
			expect(people).not.toContain(otherOwnerId);
			expect(files.get('organization')!.map((r) => r.id)).toEqual([orgId]);
			const mine = (
				await source.db
					.select({ id: document.id })
					.from(document)
					.where(eq(document.organizationId, orgId))
			).map((r) => r.id);
			expect(
				files
					.get('document')!
					.map((r) => r.id)
					.sort()
			).toEqual(mine.sort());
		});

		it('leaves out every secret and every private word: none of them is anywhere in the zip', async () => {
			const zip = await JSZip.loadAsync(copyBytes);
			let all = '';
			for (const f of Object.values(zip.files)) if (!f.dir) all += (await f.async('string')) + '\n';
			for (const [name, phrase] of Object.entries(PHRASES))
				expect(all.includes(phrase), `${name} phrase is in the copy`).toBe(false);
			// Not one password hash, session, recovery code, reset or invite link, or key fingerprint.
			const hashes = await source.db.select({ h: account.passwordHash }).from(account);
			expect(hashes.length).toBeGreaterThan(3);
			for (const { h } of hashes) expect(all.includes(h)).toBe(false);
			expect(all).not.toContain('scrypt$');
			expect(all).not.toContain('a'.repeat(64));
			// What the copy is for is there: the team's own words and the people’s emails.
			expect(all).toContain(DEMO_ACCOUNT.email);
			expect(all).toContain('Holiday requests');
			// The wording suggestions' rows are gone, the combined and pass ones are kept.
			const { files } = await readCopy(copyBytes, KEY);
			expect(files.get('suggestion')!.some((r) => r.kind === 'wording')).toBe(false);
			// The entries of a suggestion stay with their words written empty; no entry holds an assistant's words.
			const entries = files.get('event')!;
			const offered = entries.filter((r) => r.type === 'suggestion.offered');
			expect(offered.length).toBeGreaterThan(0);
			for (const r of offered) expect([r.before, r.after]).toEqual([null, null]);
			expect(entries.some((r) => 'evidence' in r)).toBe(false);
		});

		it('records one entry with counts only, tells nobody, and puts it in the next copy', async () => {
			const entries = await source.db
				.select()
				.from(event)
				.where(and(eq(event.type, 'team.backup_made'), eq(event.organizationId, orgId)));
			expect(entries).toHaveLength(1);
			const entry = entries[0]!;
			expect(entry.documentId).toBeNull();
			expect(entry.at).toEqual(LATER);
			expect(entry.before).toBeNull();
			expect(JSON.parse(entry.after!)).toEqual(counts);
			expect(entry.after).not.toContain(DEMO_ACCOUNT.email);
			const told = await source.db.select().from(notice).where(eq(notice.eventId, entry.id));
			expect(told).toEqual([]);
		});

		it('refuses a wrong password, a team member who is not the owner, an assistant and a site without the secret', async () => {
			const db = source.db;
			const before = await db.$count(event, eq(event.type, 'team.backup_made'));
			const wrong = await makeFullCopy(db, ownerId, 'not the password', LATER, {
				lock: LOCK,
				client: CLIENT
			});
			expect(wrong).toMatchObject({
				ok: false,
				reason: 'password',
				words: 'That is not your password.'
			});
			const none = await makeFullCopy(db, ownerId, '', LATER, { lock: LOCK, client: CLIENT });
			expect(none).toMatchObject({ ok: false, reason: 'password' });
			const [member] = await db
				.select({ id: account.id })
				.from(account)
				.where(eq(account.email, 'editor@kairan.test'));
			const notOwner = await makeFullCopy(db, member!.id, 'demo-password', LATER, {
				lock: LOCK,
				client: CLIENT
			});
			expect(notOwner).toMatchObject({ ok: false, reason: 'not_owner' });
			const stranger = await makeFullCopy(db, randomUUID(), PASSWORD, LATER, {
				lock: LOCK,
				client: CLIENT
			});
			expect(stranger).toMatchObject({ ok: false, reason: 'not_owner' });
			const off = await makeFullCopy(db, ownerId, PASSWORD, LATER, { lock: null, client: CLIENT });
			expect(off).toMatchObject({ ok: false, reason: 'not_on' });
			const acting = await actingThrough(
				{
					accountId: ownerId,
					organizationId: orgId,
					label: 'Demo',
					tokenId: 'k',
					tokenName: 'Helper'
				},
				() => makeFullCopy(db, ownerId, PASSWORD, LATER, { lock: LOCK, client: CLIENT })
			);
			expect(acting).toMatchObject({ ok: false, reason: 'person_only' });
			expect(await db.$count(event, eq(event.type, 'team.backup_made'))).toBe(before);
		});

		it('refuses a copy above the size limit, with nothing recorded and nothing half made', async () => {
			const db = source.db;
			const before = await db.$count(event, eq(event.type, 'team.backup_made'));
			const text = await makeFullCopy(db, ownerId, PASSWORD, later(11), {
				lock: LOCK,
				client: CLIENT,
				limits: { ...COPY_LIMITS, textBytes: 2000 }
			});
			expect(text).toMatchObject({ ok: false, reason: 'too_big' });
			const zipped = await makeFullCopy(db, ownerId, PASSWORD, later(22), {
				lock: LOCK,
				client: CLIENT,
				limits: { ...COPY_LIMITS, zipBytes: 2000 }
			});
			expect(zipped).toMatchObject({ ok: false, reason: 'too_big' });
			expect(await db.$count(event, eq(event.type, 'team.backup_made'))).toBe(before);
		});

		it('is signed with a key of its own, never the team key’s lock', () => {
			expect(signingKey(LOCK).equals(LOCK)).toBe(false);
			expect(signingKeyFromSecret(SECRET)!.equals(KEY)).toBe(true);
			expect(signingKeyFromSecret('short')).toBeNull();
			// The restore command draws the lock as the site does, written out because plain Node cannot read key.ts.
			for (const secret of [
				SECRET,
				'x'.repeat(SECRET_MIN_LENGTH),
				'x'.repeat(SECRET_MIN_LENGTH - 1),
				'',
				undefined
			])
				expect(lockOf(secret)?.toString('hex')).toBe(lockFrom(secret)?.toString('hex'));
			expect(signingKeyFromSecret(undefined)).toBeNull();
			const manifest = sign(KEY, {
				format: 1,
				migration: 'm',
				madeAt: NOW.toISOString(),
				team: { id: 'a', name: 'b' },
				files: {}
			});
			expect(signedBy(KEY, manifest)).toBe(true);
			expect(signedBy(signingKeyFromSecret('another secret that is long enough')!, manifest)).toBe(
				false
			);
			expect(signedBy(KEY, { ...manifest, madeAt: 'x' })).toBe(false);
			expect(signedBy(KEY, { ...manifest, signature: 'zz' })).toBe(false);
			expect(canonical({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
			expect(decodeRows(encodeRows([{ b: 1, a: 'x' }], ['a', 'b']), 't')).toEqual([
				{ a: 'x', b: 1 }
			]);
		});
	});

	describe('restoring it', () => {
		it('puts every row back as it was, except the columns left out, and the pages read the same', async () => {
			const db = await fresh();
			const result = await restoreFullCopy(db, copyBytes, {
				secret: SECRET,
				check: false,
				now: LATER,
				makeLink: stubLink
			});
			expect(result).toMatchObject({
				ok: true,
				checked: false,
				kept: 0,
				link: `stub-link-for-${ownerId}`
			});
			if (!result.ok) return;
			expect(result.counts).toEqual(counts);

			for (const copy of COPIED) {
				const table = tableOf(copy.table);
				const byName = Object.entries(getTableColumns(table)).map(
					([prop, c]) => [c.name, prop] as const
				);
				const project = (row: Record<string, unknown>) =>
					Object.fromEntries(copy.columns.map((c) => [c, row[byName.find(([n]) => n === c)![1]]]));
				const restored = (await db.select().from(table)) as Record<string, unknown>[];
				expect(restored.length, copy.table).toBe(counts[copy.table]);
				const wanted = new Set(restored.map((r) => rowKey(copy, project(r))));
				const original = (
					(await source.db.select().from(table)) as Record<string, unknown>[]
				).filter((r) => wanted.has(rowKey(copy, project(r))));
				expect(original.length, copy.table).toBe(restored.length);
				const order = (rows: Record<string, unknown>[]) =>
					rows.map(project).sort((a, b) => (rowKey(copy, a) < rowKey(copy, b) ? -1 : 1));
				let expected = order(original);
				if (copy.table === 'event')
					expected = expected.map((r) =>
						String(r.type).startsWith('suggestion.') ? { ...r, before: null, after: null } : r
					);
				expect(order(restored), copy.table).toEqual(expected);
			}

			// The restored keys are exactly the ones the source holds for the team, found independently of the copy.
			const wanted = await teamRowsIn(source.db, orgId);
			const back = await teamRowsIn(db, orgId);
			for (const copy of COPIED)
				expect(back.get(copy.table), copy.table).toEqual(wanted.get(copy.table));

			// What is left out is empty, not made up.
			const people = await db.select().from(account);
			expect(people.every((p) => p.passwordHash === '')).toBe(true);
			expect(people.map((p) => p.id)).toContain(ownerId);
			expect(people.map((p) => p.id)).not.toContain(otherOwnerId);
			expect(await db.$count(organization)).toBe(1);
			expect(await db.$count(event, sql`${event.evidence} is not null`)).toBe(0);
			for (const left of [notice, teamKey, agentToken, newDraft, emailOutbox])
				expect(await db.$count(left), 'a left-out table has rows').toBe(0);
			expect(await db.$count(suggestion, eq(suggestion.kind, 'wording'))).toBe(0);
			// Nothing was written by the restore itself: no new entries, no notices.
			expect(await db.$count(event)).toBe(counts.event);

			// The official text and History as their pages show them.
			const docs = await source.db
				.select({ id: document.id })
				.from(document)
				.where(eq(document.organizationId, orgId));
			for (const { id } of docs) {
				const was = await openDocument(source.db, ownerId, id);
				const now = await openDocument(db, ownerId, id);
				expect(now, id).toEqual(was);
				const hist = await documentHistory(db, ownerId, id);
				const histWas = await documentHistory(source.db, ownerId, id);
				// A suggestion's words are left out of the copy, and History never shows them.
				expect(hist, id).toEqual(histWas);
			}

			// The record goes on after the highest id the copy brought.
			const top = await db.select({ n: sql<string>`max(id)::text` }).from(event);
			const [next] = await db
				.insert(event)
				.values({ organizationId: orgId, type: 'team.renamed', actorLabel: 'x', at: LATER })
				.returning({ id: event.id });
			expect(next!.id).toBeGreaterThan(Number(top[0]!.n));
		});

		it('only checks with --check: everything is read and tried, nothing is written', async () => {
			const db = await fresh();
			const result = await restoreFullCopy(db, copyBytes, {
				secret: SECRET,
				check: true,
				now: LATER,
				makeLink: () => Promise.reject(new Error('no link is made when only checking'))
			});
			expect(result).toMatchObject({ ok: true, checked: true, link: null });
			expect(await db.$count(organization)).toBe(0);
			expect(await db.$count(document)).toBe(0);
			expect(await db.$count(account)).toBe(0);
			expect(await db.$count(event)).toBe(0);
		});

		let emptyDb: Db | undefined;
		const refuses = async (bytes: Uint8Array, words: RegExp, secret = SECRET, db?: Db) => {
			// A refusal writes nothing, so one empty database serves them all (each checks it is still empty).
			const target = db ?? (emptyDb ??= await fresh());
			const result = await restoreFullCopy(target, bytes, {
				secret,
				check: false,
				now: LATER,
				makeLink: stubLink
			});
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.problem).toMatch(words);
			// Nothing was written.
			expect(await target.$count(document)).toBe(0);
			expect(await target.$count(event)).toBe(0);
			if (!db) {
				expect(await target.$count(organization)).toBe(0);
				expect(await target.$count(account)).toBe(0);
			}
		};
		/** The same zip with one file changed and nothing else, so only its hash is wrong. */
		const edited = async () => {
			const zip = await JSZip.loadAsync(copyBytes);
			const text = await zip.file('document.jsonl')!.async('string');
			zip.file('document.jsonl', text.replace('Holiday requests', 'Holiday requestz'));
			return zip.generateAsync({ type: 'uint8array' });
		};

		it('refuses an edited file, a wrong signature, a wrong format and a wrong migration', async () => {
			await refuses(await edited(), /not as it was/);
			await refuses(copyBytes, /signature is wrong/, 'another secret that is long enough to lock');
			await refuses(copyBytes, /TEAM_KEY_SECRET is not set/, '');
			await refuses(new Uint8Array([1, 2, 3]), /not a zip/);
			const zip = await JSZip.loadAsync(copyBytes);
			// A manifest changed without signing it again.
			const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as Manifest;
			zip.file('manifest.json', JSON.stringify({ ...manifest, madeAt: 'yesterday' }));
			await refuses(await zip.generateAsync({ type: 'uint8array' }), /signature is wrong/);
			// Signed again by someone who holds the secret: still refused for what it says.
			await refuses(await forged(copyBytes, (_f, m) => void (m.format = 2)), /format 2/);
			await refuses(
				await forged(copyBytes, (_f, m) => void (m.migration = '0018_draft_base')),
				/made at migration 0018_draft_base/
			);
			// A file the manifest does not name.
			const extra = await JSZip.loadAsync(copyBytes);
			extra.file('password.jsonl', '{}\n');
			await refuses(
				await extra.generateAsync({ type: 'uint8array' }),
				/files the manifest does not name/
			);
		});

		it('refuses a database that is not at the migration of the copy', async () => {
			const db = await fresh();
			await db.execute(
				sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', 9999999999999)`
			);
			await refuses(copyBytes, /not at the migration/, SECRET, db);
		});

		it('refuses rows of another team, other columns, an entry of a kind it does not copy and words that are left out', async () => {
			const stranger = randomUUID();
			await refuses(
				await forged(copyBytes, (f) => void (f.get('document')![0]!.organization_id = stranger)),
				/another team/
			);
			await refuses(
				await forged(copyBytes, (f) => void (f.get('organization')![0]!.id = stranger)),
				/exactly the one team/
			);
			await refuses(
				await forged(copyBytes, (f) => void (f.get('event')![0]!.organization_id = stranger)),
				/entry of another team/
			);
			await refuses(
				await forged(copyBytes, (f) => void (f.get('account')![0]!.password_hash = 'scrypt$x')),
				/other columns/
			);
			await refuses(
				await forged(
					copyBytes,
					(f) => void (f.get('event')![0]!.evidence = 'words for my assistant')
				),
				/other columns/
			);
			await refuses(
				await forged(copyBytes, (f) => void (f.get('event')![0]!.type = 'made.up')),
				/kind of entry/
			);
			await refuses(
				await forged(copyBytes, (f) => {
					const offered = f.get('event')!.find((r) => r.type === 'suggestion.offered')!;
					offered.after = 'a wording suggestion';
				}),
				/words that are left out/
			);
			await refuses(
				await forged(copyBytes, (f) => {
					const row = { ...f.get('suggestion')![0]! };
					row.kind = 'wording';
					f.get('suggestion')!.push(row);
				}),
				/left out of a copy/
			);
			await refuses(
				await forged(copyBytes, (f) => void (f.get('section')![0]!.document_id = randomUUID())),
				/belongs to no row of this team/
			);
		});

		it('refuses a database that already holds the team or any id of the copy, and leaves it as it was', async () => {
			const db = await fresh();
			const first = await restoreFullCopy(db, copyBytes, {
				secret: SECRET,
				check: false,
				now: LATER,
				makeLink: stubLink
			});
			expect(first.ok).toBe(true);
			const entries = await db.$count(event);
			const again = await restoreFullCopy(db, copyBytes, {
				secret: SECRET,
				check: false,
				now: LATER,
				makeLink: stubLink
			});
			expect(again).toMatchObject({ ok: false });
			expect(again.ok === false && again.problem).toMatch(/already holds this team/);
			expect(await db.$count(event)).toBe(entries);

			// Another team's document with the id of one of this team's: no team here, one id clashes.
			const other = await fresh();
			const { files } = await readCopy(copyBytes, KEY);
			await other.insert(document).values({
				id: files.get('document')![0]!.id as string,
				title: 'The public example',
				createdAt: NOW
			});
			const result = await restoreFullCopy(other, copyBytes, {
				secret: SECRET,
				check: false,
				now: LATER,
				makeLink: stubLink
			});
			expect(result).toMatchObject({ ok: false });
			expect(await other.$count(organization)).toBe(0);
			expect(await other.$count(event)).toBe(0);
			expect(await other.$count(document)).toBe(1);
		});

		it('keeps an account that is already there with the same id and email, and refuses a different one', async () => {
			const db = await fresh();
			const [owner] = await source.db.select().from(account).where(eq(account.id, ownerId));
			await db.insert(account).values(owner!);
			const result = await restoreFullCopy(db, copyBytes, {
				secret: SECRET,
				check: false,
				now: LATER,
				makeLink: stubLink
			});
			expect(result).toMatchObject({ ok: true, kept: 1 });
			// Kept as it is: the password hash it had stays, the restore did not empty it.
			const [kept] = await db.select().from(account).where(eq(account.id, ownerId));
			expect(kept!.passwordHash).toBe(owner!.passwordHash);
			expect(await db.$count(account, isNull(account.deletedAt))).toBeGreaterThan(3);

			const clash = await fresh();
			await clash.insert(account).values({ ...owner!, id: randomUUID() });
			await refuses(copyBytes, /clashes with a different account/, SECRET, clash);
			expect(await clash.$count(organization)).toBe(0);
			expect(await clash.$count(account)).toBe(1);
		});

		it('says why when the link cannot be made, and makes it again later', async () => {
			const db = await fresh();
			const result = await restoreFullCopy(db, copyBytes, {
				secret: SECRET,
				check: false,
				now: LATER,
				makeLink: () => Promise.reject(new Error('db password is hunter2'))
			});
			expect(result).toMatchObject({ ok: true, link: null });
			expect(JSON.stringify(result)).not.toContain('hunter2');
			expect(result.ok && result.linkProblem).toMatch(/--link/);
			expect(await db.$count(organization)).toBe(1);
		});

		it('never says a row’s content, an email or a database message when it refuses', async () => {
			const db = await fresh();
			await db.insert(document).values({ id: randomUUID(), title: 'x', createdAt: NOW });
			const bad = await forged(
				copyBytes,
				(f) => void (f.get('role')![0]!.name = f.get('role')![1]!.name)
			);
			const result = await restoreFullCopy(db, bad, {
				secret: SECRET,
				check: false,
				now: LATER,
				makeLink: stubLink
			});
			expect(result.ok).toBe(false);
			const said = JSON.stringify(result);
			expect(said).not.toContain(DEMO_ACCOUNT.email);
			expect(said).not.toContain('insert into');
			expect(said).not.toContain(orgId);
		});
	});

	describe('the restore command', () => {
		const script = fileURLToPath(new URL('../../../../scripts/restore.ts', import.meta.url));
		const run = (args: string[], env: Record<string, string>) => {
			try {
				const out = execFileSync(process.execPath, [script, ...args], {
					env: { PATH: process.env.PATH ?? '', ...env },
					encoding: 'utf8',
					stdio: ['ignore', 'pipe', 'pipe']
				});
				return { code: 0, said: out };
			} catch (error) {
				const e = error as { status: number; stdout: string; stderr: string };
				return { code: e.status, said: e.stdout + e.stderr };
			}
		};

		it('checks a copy against a database it opens itself, reading the secret from the environment only', () => {
			const dir = mkdtempSync(join(tmpdir(), 'kairan-restore-'));
			try {
				const file = join(dir, 'copy.zip');
				writeFileSync(file, copyBytes);
				const database = join(dir, 'db');
				const ok = run([file, '--check'], { DATABASE_URL: database, TEAM_KEY_SECRET: SECRET });
				expect(ok.said).toMatch(/^Checked: the copy of .* is whole and would restore/);
				expect(ok.code).toBe(0);
				expect(ok.said).not.toContain(SECRET);
				expect(ok.said).not.toContain(database);
				// The wrong secret is a refusal in words, with no secret in them.
				const wrong = run([file, '--check'], {
					DATABASE_URL: database,
					TEAM_KEY_SECRET: 'another secret that is long enough to lock'
				});
				expect(wrong.code).toBe(1);
				expect(wrong.said).toMatch(/signature is wrong/);
				expect(wrong.said).not.toContain('another secret');
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		}, 120_000);

		it('restores into an empty database, prints the owner’s one-time link once, and makes a new one on request', () => {
			const dir = mkdtempSync(join(tmpdir(), 'kairan-restore-'));
			const link = /\/reset\/[A-Za-z0-9_-]{43}\b/g;
			try {
				const file = join(dir, 'copy.zip');
				writeFileSync(file, copyBytes);
				const env = { DATABASE_URL: join(dir, 'db'), TEAM_KEY_SECRET: SECRET };
				const done = run([file], env);
				expect(done.said).toMatch(/^Restored .*: \d+ rows in \d+ tables\./);
				expect(done.code).toBe(0);
				const first = done.said.match(link) ?? [];
				expect(first).toHaveLength(1);
				expect(done.said).not.toContain(SECRET);
				// The team is there now: a second restore into the same database is refused, and makes no link.
				const again = run([file], env);
				expect(again.code).toBe(1);
				expect(again.said.match(link)).toBeNull();
				// A new link for the owner, which withdraws the first.
				const fresh = run(['--link', orgId], { DATABASE_URL: env.DATABASE_URL });
				expect(fresh.code).toBe(0);
				const second = fresh.said.match(link) ?? [];
				expect(second).toHaveLength(1);
				expect(second[0]).not.toBe(first[0]);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		}, 240_000);

		it('says what is missing without printing a value', () => {
			expect(run([], { DATABASE_URL: 'x', TEAM_KEY_SECRET: SECRET }).said).toMatch(
				/Use: pnpm restore/
			);
			expect(run(['a.zip'], { TEAM_KEY_SECRET: SECRET })).toMatchObject({ code: 1 });
			expect(run(['a.zip'], { TEAM_KEY_SECRET: SECRET }).said).toMatch(/DATABASE_URL is not set/);
			expect(run(['a.zip', '--force'], { DATABASE_URL: 'x' }).said).toMatch(
				/Unknown option --force/
			);
			// A real address typed wrong is refused, not opened as a folder named after it, and never printed.
			for (const typo of [
				'postgress://someone@db.example.com/postgres',
				'someone@db.example.com'
			]) {
				const said = run(['a.zip'], { DATABASE_URL: typo, TEAM_KEY_SECRET: SECRET }).said;
				expect(said).toMatch(/does not start with postgres:\/\//);
				expect(said).not.toContain('db.example.com');
			}
		});
	});

	describe('a file that is too big', () => {
		const withFile = async (name: string, text: string) => {
			const zip = await JSZip.loadAsync(copyBytes);
			zip.file(name, text);
			return zip.generateAsync({
				type: 'uint8array',
				compression: 'DEFLATE',
				compressionOptions: { level: 9 }
			});
		};
		const attempt = (bytes: Uint8Array, limits?: { file: number; text: number }) =>
			restoreFullCopy(emptyBox!, bytes, {
				secret: SECRET,
				check: false,
				now: LATER,
				makeLink: stubLink,
				limits
			});
		let emptyBox: Db | undefined;
		beforeAll(async () => {
			emptyBox = await fresh();
		});

		it('is refused by its size before it is read, and by what it unpacks to while it is read', async () => {
			const small = await attempt(copyBytes, { file: 1000, text: 256 * 1024 * 1024 });
			expect(small).toMatchObject({ ok: false });
			expect(!small.ok && small.problem).toMatch(/too big/);
			const unpacked = await attempt(copyBytes, { file: 512 * 1024 * 1024, text: 10 });
			expect(!unpacked.ok && unpacked.problem).toMatch(/more than this version unpacks/);
			// A manifest that unpacks far past what a manifest is: a few kilobytes of zip, many of text.
			const bigManifest = await withFile('manifest.json', ' '.repeat(5_000_000));
			expect(bigManifest.length).toBeLessThan(100_000);
			const manifest = await attempt(bigManifest);
			expect(!manifest.ok && manifest.problem).toMatch(/manifest is too big/);
			// A table file that unpacks past the size the signed manifest gives it.
			const bigFile = await withFile('document.jsonl', ' '.repeat(40_000_000));
			expect(bigFile.length).toBeLessThan(200_000);
			const table = await attempt(bigFile);
			expect(!table.ok && table.problem).toMatch(/not as it was/);
			expect(await emptyBox!.$count(organization)).toBe(0);
		}, 60_000);

		/** The zip with the size one central-directory record claims for an entry changed: a lie the unpacking must not trust. */
		const claiming = (bytes: Uint8Array, name: string, size: number) => {
			const copy = Buffer.from(bytes);
			let found = false;
			for (
				let at = copy.indexOf('PK\x01\x02', 0, 'latin1');
				at >= 0;
				at = copy.indexOf('PK\x01\x02', at + 4, 'latin1')
			) {
				const length = copy.readUInt16LE(at + 28);
				if (copy.toString('utf8', at + 46, at + 46 + length) !== name) continue;
				copy.writeUInt32LE(size, at + 24);
				found = true;
			}
			expect(found, name).toBe(true);
			return copy;
		};

		it('is stopped by the count of what comes out, when the zip claims a small size', async () => {
			const manifest = claiming(
				await withFile('manifest.json', ' '.repeat(5_000_000)),
				'manifest.json',
				100
			);
			const a = await attempt(manifest);
			expect(!a.ok && a.problem).toMatch(/manifest is too big/);
			const table = claiming(
				await withFile('document.jsonl', ' '.repeat(40_000_000)),
				'document.jsonl',
				10
			);
			const b = await attempt(table);
			expect(!b.ok && b.problem).toMatch(/not as it was/);
			expect(await emptyBox!.$count(organization)).toBe(0);
		}, 60_000);
	});

	describe('what comes from a file is printed safely', () => {
		it('drops control and invisible characters, escape sequences among them', () => {
			expect(printable('Shop\u001b[2J\u001b]0;pwned\u0007 team\u202e\u200b\u2028x\r\n')).toBe(
				'Shop[2J]0;pwned teamx'
			);
			expect(printable('Ünïcode team ✓')).toBe('Ünïcode team ✓');
		});
	});

	describe('TSK-78C2C6 how many copies a team may make', () => {
		/** The database as it is, counting how often a snapshot of the whole team is opened (the first table is read inside it). */
		const watched = (db: Db) => {
			const seen = { reads: 0 };
			const proxy = new Proxy(db, {
				get(target, key) {
					const value = (target as unknown as Record<string | symbol, unknown>)[key];
					if (typeof value !== 'function') return value;
					return (...args: unknown[]) => {
						if (key === 'transaction') seen.reads += 1;
						return (value as (...a: unknown[]) => unknown).apply(target, args);
					};
				}
			});
			return { db: proxy, seen };
		};
		const tryCopy = (db: Db, at: Date, limits?: typeof COPY_LIMITS) =>
			makeFullCopy(db, ownerId, PASSWORD, at, {
				lock: LOCK,
				client: CLIENT,
				...(limits ? { limits } : {})
			});
		const tiny = { ...COPY_LIMITS, textBytes: 1 };

		it('makes two copies in a row only once: the second waits and reads no table', async () => {
			const start = later(60 * 24 * 3);
			const w = watched(source.db);
			const first = await tryCopy(w.db, start);
			expect(first.ok).toBe(true);
			const reads = w.seen.reads;
			expect(reads).toBeGreaterThan(0);
			const second = await tryCopy(w.db, later(1, start));
			expect(second).toMatchObject({ ok: false, reason: 'wait', limit: 'soon' });
			expect(second.ok ? '' : second.words).toContain('Too many tries');
			expect(w.seen.reads).toBe(reads);
			// Ten minutes on, it may be made again.
			expect((await tryCopy(w.db, later(10, start))).ok).toBe(true);
		}, 60_000);

		it('counts attempts, and allows ten in a day', async () => {
			const start = later(60 * 24 * 10);
			const seen: string[] = [];
			for (let i = 0; i < 12; i++) {
				const r = await tryCopy(source.db, later(i * 11, start), tiny);
				seen.push(r.ok ? 'ok' : r.reason);
			}
			// A copy too big for the limit used its attempt all the same.
			expect(seen.slice(0, 10)).toEqual(Array<string>(10).fill('too_big'));
			expect(seen.slice(10)).toEqual(['wait', 'wait']);
			expect(await tryCopy(source.db, later(12 * 11, start), tiny)).toMatchObject({
				reason: 'wait',
				limit: 'day'
			});
			// The next day it is allowed again.
			expect((await tryCopy(source.db, later(60 * 25, start), tiny)).ok).toBe(false);
			expect(await tryCopy(source.db, later(60 * 25 + 11, start), tiny)).toMatchObject({
				reason: 'too_big'
			});
		}, 60_000);
	});

	describe('TSK-78C2C6 the size read before a table is', () => {
		it('is never under what the table is once written, whatever its text holds', async () => {
			for (const copy of COPIED) {
				const rows = await rowsOf(source.db, copy, orgId);
				const written = Buffer.byteLength(encodeRows(rows, copy.columns));
				expect(await sizeOf(source.db, copy, orgId), copy.table).toBeGreaterThanOrEqual(written);
			}
		});

		it('counts what many narrow rows and a run of control characters take once written', async () => {
			const db = source.db;
			const [doc] = await db.select().from(document).where(eq(document.organizationId, orgId));
			const lines = [
				{ id: randomUUID(), text: '\u0001'.repeat(5_000) },
				{ id: randomUUID(), text: '"\\'.repeat(2_000) }
			];
			const copy = COPIED.find((c) => c.table === 'section')!;
			const before = await rowsOf(db, copy, orgId);
			await db.insert(section).values(
				lines.map((l, i) => ({
					id: l.id,
					documentId: doc!.id,
					position: 90_000 + i,
					kind: 'paragraph' as const,
					text: l.text
				}))
			);
			const rows = await rowsOf(db, copy, orgId);
			const written = Buffer.byteLength(encodeRows(rows, copy.columns));
			// What the old estimate was: the bytes of the values alone.
			const old = rows.reduce(
				(sum, r) =>
					sum +
					copy.columns.reduce(
						(n, c) =>
							n + Buffer.byteLength(typeof r[c] === 'string' ? r[c] : JSON.stringify(r[c] ?? '')),
						0
					),
				0
			);
			expect(rows.length).toBe(before.length + 2);
			expect(old).toBeLessThan(written);
			const size = await sizeOf(db, copy, orgId);
			expect(size).toBeGreaterThanOrEqual(written);
			// A limit between the two: the old estimate would have let the table be read, this one refuses it first.
			const limit = Math.floor((old + written) / 2);
			expect(old).toBeLessThan(limit);
			expect(size).toBeGreaterThan(limit);
			await db.delete(section).where(
				inArray(
					section.id,
					lines.map((l) => l.id)
				)
			);
		});
	});

	describe('wrong passwords on the download', () => {
		it('are counted with the sign-in counters, and wait once the free tries are spent', async () => {
			const before = await source.db.$count(event, eq(event.type, 'team.backup_made'));
			const seen: string[] = [];
			for (let i = 0; i < FREE_FAILURES_PER_EMAIL + 3; i++) {
				const r = await makeFullCopy(source.db, ownerId, 'a wrong password', NOW, {
					lock: LOCK,
					client: '198.51.100.7'
				});
				seen.push(r.ok ? 'ok' : r.reason);
			}
			expect(seen.slice(0, FREE_FAILURES_PER_EMAIL)).toEqual(
				Array<string>(FREE_FAILURES_PER_EMAIL).fill('password')
			);
			expect(seen).toContain('wait');
			// Even the right password waits now, before any scrypt work, and nothing is recorded.
			const right = await makeFullCopy(source.db, ownerId, PASSWORD, NOW, {
				lock: LOCK,
				client: '198.51.100.7'
			});
			expect(right).toMatchObject({ ok: false, reason: 'wait' });
			expect(await source.db.$count(event, eq(event.type, 'team.backup_made'))).toBe(before);
		}, 60_000);
	});
});
