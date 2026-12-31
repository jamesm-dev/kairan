import { createCipheriv, randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROVIDERS, type ProviderId } from '#lib/ai-providers.ts';
import { createAccount } from '#lib/server/accounts/index.ts';
import { localSecret, openLocal } from '#lib/server/db/local.ts';
import { event, teamKey } from '#lib/server/db/schema.ts';
import { MIGRATIONS_FOLDER, type Opened } from '#lib/server/db/types.ts';
import { createInvite, createTeam, joinWithInvite, teamOverview } from './index.ts';
import {
	checkKey,
	lockFrom,
	NOT_SET_UP,
	removeTeamKey,
	seal,
	setTeamKey,
	teamKeyFor,
	teamKeyStatus,
	unseal
} from './key.ts';

const T0 = new Date('2026-12-17T09:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
/** A key shaped like Anthropic's, made up, and built in parts so that no line looks like a real one. */
const fakeKey = (end: string) => ['sk', 'ant', 'api03', `${'x'.repeat(40)}${end}`].join('-');
/** Made-up keys shaped like each company's, in parts too. */
const FAKE: Record<ProviderId, (end: string) => string> = {
	anthropic: fakeKey,
	openai: (end) => ['sk', 'proj', `${'y'.repeat(40)}${end}`].join('-'),
	google: (end) => ['AI', 'za', 'z'.repeat(31), end].join(''),
	mistral: (end) => ['m'.repeat(28), end].join(''),
	xai: (end) => ['xai', `${'q'.repeat(60)}${end}`].join('-'),
	deepseek: (end) => ['sk', `${'d'.repeat(28)}${end}`].join('-')
};
const LOCK = lockFrom('a test secret that is long enough to lock with')!;
const ORG = '7f0c3c2e-1b8a-4f62-9d1e-2a5b6c7d8e9f';

/** A key locked the way it was before there was a choice of company: `v1:`, the team alone bound in. */
function sealV1(lock: Buffer, organizationId: string, key: string): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', lock, iv);
	cipher.setAAD(Buffer.from(organizationId, 'utf8'));
	const body = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
	return `v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}

describe('TSK-78D964 locking a team key', () => {
	it('opens only with the same secret, for the same team and company, untouched', () => {
		const key = fakeKey('wxyz');
		const sealed = seal(LOCK, ORG, 'anthropic', key);
		expect(sealed).toMatch(/^v2:[A-Za-z0-9_-]+$/);
		expect(sealed).not.toContain(key);
		expect(sealed).not.toContain('wxyz');
		expect(unseal(LOCK, ORG, 'anthropic', sealed)).toBe(key);
		// A fresh nonce each time: the same key twice is stored two ways.
		expect(seal(LOCK, ORG, 'anthropic', key)).not.toBe(sealed);

		const otherLock = lockFrom('another secret, just as long as the first one')!;
		expect(unseal(otherLock, ORG, 'anthropic', sealed)).toBeNull();
		expect(unseal(LOCK, '00000000-0000-4000-8000-000000000000', 'anthropic', sealed)).toBeNull();
		// Marked as another company's, it does not open: a key is never sent where it was not meant to go.
		expect(unseal(LOCK, ORG, 'openai', sealed)).toBeNull();
		// One character in the middle, swapped for a different one: the last character can carry spare bits.
		const at = Math.floor(sealed.length / 2);
		const flipped = sealed.slice(0, at) + (sealed[at] === 'A' ? 'B' : 'A') + sealed.slice(at + 1);
		expect(flipped).not.toBe(sealed);
		expect(unseal(LOCK, ORG, 'anthropic', flipped)).toBeNull();
		expect(unseal(LOCK, ORG, 'anthropic', 'v1:' + sealed.slice(3))).toBeNull();
		expect(unseal(LOCK, ORG, 'anthropic', 'v3:' + sealed.slice(3))).toBeNull();
		expect(unseal(LOCK, ORG, 'anthropic', 'v2:')).toBeNull();
		expect(unseal(LOCK, ORG, 'anthropic', 'nonsense')).toBeNull();
	});

	it('still opens a key saved before there was a choice, as Anthropic’s only', () => {
		const key = fakeKey('old1');
		const sealed = sealV1(LOCK, ORG, key);
		expect(unseal(LOCK, ORG, 'anthropic', sealed)).toBe(key);
		for (const other of PROVIDERS.filter((p) => p.id !== 'anthropic'))
			expect(unseal(LOCK, ORG, other.id, sealed)).toBeNull();
		expect(unseal(LOCK, '00000000-0000-4000-8000-000000000000', 'anthropic', sealed)).toBeNull();
	});

	it('needs a secret of at least 32 characters, and draws the same lock from the same secret', () => {
		expect(lockFrom(undefined)).toBeNull();
		expect(lockFrom('')).toBeNull();
		expect(lockFrom('x'.repeat(31))).toBeNull();
		expect(lockFrom('x'.repeat(32))).toHaveLength(32);
		expect(lockFrom('x'.repeat(32))!.equals(lockFrom('x'.repeat(32))!)).toBe(true);
		expect(lockFrom('x'.repeat(32))!.equals(lockFrom('y'.repeat(32))!)).toBe(false);
	});

	it('takes each company’s key, trimmed, and asks which company first', () => {
		for (const p of PROVIDERS)
			expect(checkKey(p.id, `  ${FAKE[p.id]('wxyz')}\n`), p.id).toEqual({
				provider: p.id,
				key: FAKE[p.id]('wxyz')
			});
		expect(checkKey('anthropic', '')).toEqual({ problem: 'Paste the key first.' });
		expect(checkKey('anthropic', undefined)).toEqual({ problem: 'Paste the key first.' });
		for (const none of [undefined, '', 'acme', 'Anthropic', 'toString', '__proto__'])
			expect(checkKey(none, fakeKey('wxyz'))).toEqual({
				problem: 'Choose the company the key is from.'
			});
	});

	it('refuses what is not the chosen company’s key, and never repeats what was pasted', () => {
		const refused: [ProviderId, string, string][] = [
			['anthropic', 'my-password-is-hunter2-hunter2', 'does not look like an Anthropic key'],
			['anthropic', ['sk', 'ant', 'short'].join('-'), 'does not look like an Anthropic key'],
			['anthropic', fakeKey('wx yz'), 'does not look like an Anthropic key'],
			['anthropic', fakeKey('x'.repeat(300)), 'does not look like an Anthropic key'],
			[
				'anthropic',
				FAKE.deepseek('wxyz'),
				'Copy it again from console.anthropic.com: it starts with sk-ant-.'
			],
			['openai', 'no-prefix-but-long-enough-here', 'does not look like an OpenAI key'],
			[
				'google',
				FAKE.mistral('wxyz'),
				'Copy it again from aistudio.google.com: it starts with AIza.'
			],
			[
				'mistral',
				'short',
				'does not look like a Mistral key. Copy it again from console.mistral.ai.'
			],
			['deepseek', 'has spaces in it and is long enough', 'does not look like a DeepSeek key'],
			// Another company's key, recognised by how it starts: the owner is told which to choose.
			[
				'openai',
				FAKE.anthropic('wxyz'),
				'That looks like an Anthropic key. Choose Anthropic (Claude), or paste your OpenAI key.'
			],
			[
				'deepseek',
				FAKE.openai('wxyz'),
				'That looks like an OpenAI key. Choose OpenAI, or paste your DeepSeek key.'
			],
			[
				'mistral',
				FAKE.google('wxyz'),
				'That looks like a Google key. Choose Google (Gemini), or paste your Mistral key.'
			],
			[
				'anthropic',
				FAKE.xai('wxyz'),
				'That looks like an xAI key. Choose xAI (Grok), or paste your Anthropic key.'
			]
		];
		for (const [provider, wrong, says] of refused) {
			const checked = checkKey(provider, wrong);
			expect('problem' in checked && checked.problem, `${provider}: ${says}`).toContain(says);
			expect(JSON.stringify(checked)).not.toContain(wrong);
		}
	});
});

describe('TSK-78D964 the secret that stands in where the data is local', () => {
	it('is made once and kept: in the process for memory://, beside the data for a directory', () => {
		expect(localSecret('memory://')).toBe(localSecret('memory://'));
		expect(lockFrom(localSecret('memory://'))).not.toBeNull();
		const folder = mkdtempSync(join(tmpdir(), 'kairan-secret-'));
		try {
			const data = join(folder, 'data');
			const made = localSecret(data);
			expect(readFileSync(`${data}.secret`, 'utf8')).toBe(made);
			expect(localSecret(data)).toBe(made);
			expect(made).not.toBe(localSecret('memory://'));
			expect(lockFrom(made)).not.toBeNull();
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
});

describe('TSK-78D964 the team owner’s key', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const person = async () => {
		const email = `key${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: 'correct horse battery', confirm: 'correct horse battery' },
			T0,
			`c-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	const team = async () => {
		const owner = await person();
		const made = await createTeam(db(), owner, 'Keyed', T0);
		if (!made.ok) throw new Error(made.problem);
		const roles = (await teamOverview(db(), owner, T0))!.roles;
		const link = await createInvite(db(), owner, roles[0]!.id, T0);
		if (!link.ok) throw new Error(link.problem);
		const member = await person();
		const joined = await joinWithInvite(db(), member, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return { owner, member, organizationId: made.member.organizationId };
	};
	const events = (organizationId: string) =>
		db().select().from(event).where(eq(event.organizationId, organizationId)).orderBy(event.id);

	it('is added, replaced and removed by the owner, and the record says whose, never which key', async () => {
		const t = await team();
		const first = fakeKey('AbC1');
		const second = FAKE.openai('dEf2');
		const before = (await events(t.organizationId)).length;
		expect(await teamKeyStatus(db(), t.owner)).toEqual({ status: null });

		expect(
			await setTeamKey(db(), t.owner, { provider: 'anthropic', key: first }, LOCK, later(1000))
		).toEqual({ ok: true });
		expect(await teamKeyStatus(db(), t.owner)).toEqual({
			status: {
				provider: 'anthropic',
				lastFour: 'AbC1',
				setAt: later(1000),
				failedAt: null,
				failure: null
			}
		});
		const stored = async () =>
			(await db().select().from(teamKey).where(eq(teamKey.organizationId, t.organizationId)))[0]!;
		expect((await stored()).sealed).not.toContain(first);
		expect(unseal(LOCK, t.organizationId, 'anthropic', (await stored()).sealed)).toBe(first);

		// Replaced by another company's key: the company changes with it.
		expect(
			await setTeamKey(db(), t.owner, { provider: 'openai', key: second }, LOCK, later(2000))
		).toEqual({ ok: true });
		expect(await teamKeyStatus(db(), t.owner)).toEqual({
			status: {
				provider: 'openai',
				lastFour: 'dEf2',
				setAt: later(2000),
				failedAt: null,
				failure: null
			}
		});
		expect(unseal(LOCK, t.organizationId, 'openai', (await stored()).sealed)).toBe(second);
		expect(unseal(LOCK, t.organizationId, 'anthropic', (await stored()).sealed)).toBeNull();
		expect(await removeTeamKey(db(), t.owner, later(3000))).toEqual({ ok: true });
		expect(await teamKeyStatus(db(), t.owner)).toEqual({ status: null });
		// A second removal finds nothing, says so, and adds nothing to the record.
		expect(await removeTeamKey(db(), t.owner, later(4000))).toEqual({
			ok: false,
			problem: 'There is no key to remove.'
		});

		const log = (await events(t.organizationId)).slice(before);
		expect(log.map((e) => [e.type, e.actorLabel, e.at, e.before, e.after, e.reason])).toEqual([
			['key.added', 'Member 1', later(1000), null, 'anthropic', null],
			['key.replaced', 'Member 1', later(2000), 'anthropic', 'openai', null],
			['key.removed', 'Member 1', later(3000), 'openai', null, null]
		]);
		const written = JSON.stringify(log);
		for (const part of [first, second, 'AbC1', 'dEf2', 'sk-ant', 'sk-proj'])
			expect(written).not.toContain(part);
	});

	it('refuses a member and someone in no team, a bad key, and a site with no secret', async () => {
		const t = await team();
		const key = fakeKey('wxyz');
		const outsider = await person();
		for (const actor of [t.member, outsider]) {
			expect(await teamKeyStatus(db(), actor)).toBeNull();
			expect(await setTeamKey(db(), actor, { provider: 'anthropic', key }, LOCK, T0)).toEqual({
				ok: false,
				problem: 'Only the team owner can do that.'
			});
			expect(await removeTeamKey(db(), actor, T0)).toEqual({
				ok: false,
				problem: 'Only the team owner can do that.'
			});
		}
		expect(await setTeamKey(db(), t.owner, { provider: 'anthropic', key }, null, T0)).toEqual({
			ok: false,
			problem: NOT_SET_UP
		});
		for (const input of [
			{ provider: 'anthropic', key: 'not a key at all' },
			{ provider: 'acme', key },
			{ provider: 'openai', key }
		])
			expect(await setTeamKey(db(), t.owner, input, LOCK, T0)).toMatchObject({ ok: false });
		expect(await teamKeyStatus(db(), t.owner)).toEqual({ status: null });
		expect((await events(t.organizationId)).map((e) => e.type)).not.toContain('key.added');
	});
});

describe('TSK-F61FD0 the key the clash checker opens', () => {
	it('is the team’s own, opened with the secret, and nothing without it', async () => {
		const opened = await openLocal('memory://');
		try {
			const made = await createAccount(
				opened.db,
				{
					email: 'checker-key@example.com',
					password: 'correct horse battery',
					confirm: 'correct horse battery'
				},
				T0,
				'c-checker'
			);
			if (!made.ok) throw new Error('account not made');
			const team = await createTeam(opened.db, made.account.id, 'Checked', T0);
			if (!team.ok) throw new Error(team.problem);
			const { organizationId } = team.member;
			expect(await teamKeyFor(opened.db, LOCK, organizationId)).toBeNull();
			const key = fakeKey('Chk1');
			await setTeamKey(opened.db, made.account.id, { provider: 'anthropic', key }, LOCK, T0);
			expect(await teamKeyFor(opened.db, LOCK, organizationId)).toMatchObject({
				provider: 'anthropic',
				key
			});
			// No secret, another secret, or another team: nothing opens.
			expect(await teamKeyFor(opened.db, null, organizationId)).toBeNull();
			const other = lockFrom('another secret, just as long as the first one');
			expect(await teamKeyFor(opened.db, other, organizationId)).toBeNull();
			expect(await teamKeyFor(opened.db, LOCK, ORG)).toBeNull();
		} finally {
			await opened.close();
		}
	});
});

describe('migration 0011 names the company of a key saved before', () => {
	const OWNER = '00000000-0000-4000-8000-0000000007bb';
	const TEAM = '00000000-0000-4000-8000-0000000008bb';
	let opened: Opened;
	let folder: string;
	const key = fakeKey('Old9');

	beforeAll(async () => {
		// A copy of the migrations that stops at 0010, when every key was a Claude key.
		folder = mkdtempSync(join(tmpdir(), 'kairan-migrations-'));
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		const journalFile = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: { idx: number }[] };
		journal.entries = journal.entries.filter((e) => e.idx <= 10);
		writeFileSync(journalFile, JSON.stringify(journal));

		opened = await openLocal('memory://', folder);
		const { db } = opened;
		await db.execute(
			sql`insert into kairan.account (id, email, password_hash, created_at) values (${OWNER}, 'k@example.com', 'x', now())`
		);
		await db.execute(
			sql`insert into kairan.organization (id, name, owner_account_id, created_at) values (${TEAM}, 'T', ${OWNER}, now())`
		);
		await db.execute(
			sql`insert into kairan.team_key (organization_id, sealed, last_four, set_at) values (${TEAM}, ${sealV1(LOCK, TEAM, key)}, 'Old9', now())`
		);
		await migrate(db as unknown as Parameters<typeof migrate>[0], {
			migrationsFolder: MIGRATIONS_FOLDER
		});
	});
	afterAll(async () => {
		await opened.close();
		rmSync(folder, { recursive: true, force: true });
	});

	it('marks it as Anthropic’s, and it still opens', async () => {
		const [row] = await opened.db.select().from(teamKey).where(eq(teamKey.organizationId, TEAM));
		expect(row).toMatchObject({ provider: 'anthropic', lastFour: 'Old9' });
		expect(unseal(LOCK, TEAM, 'anthropic', row!.sealed)).toBe(key);
	});

	it('then takes no key without its company, and no company it does not know', async () => {
		const { db } = opened;
		await db.delete(teamKey).where(eq(teamKey.organizationId, TEAM));
		await expect(
			db.execute(
				sql`insert into kairan.team_key (organization_id, sealed, last_four, set_at) values (${TEAM}, 'v2:x', 'abcd', now())`
			)
		).rejects.toThrow();
		await expect(
			db.execute(
				sql`insert into kairan.team_key (organization_id, provider, sealed, last_four, set_at) values (${TEAM}, 'acme', 'v2:x', 'abcd', now())`
			)
		).rejects.toThrow();
		await db.execute(
			sql`insert into kairan.team_key (organization_id, provider, sealed, last_four, set_at) values (${TEAM}, 'deepseek', 'v2:x', 'abcd', now())`
		);
		expect(await db.$count(teamKey, eq(teamKey.organizationId, TEAM))).toBe(1);
	});
});
