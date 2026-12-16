import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { localSecret, openLocal } from '#lib/server/db/local.ts';
import { event, teamKey } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { createInvite, createTeam, joinWithInvite, teamOverview } from './index.ts';
import {
	checkKey,
	lockFrom,
	NOT_SET_UP,
	removeTeamKey,
	seal,
	setTeamKey,
	teamKeyStatus,
	unseal
} from './key.ts';

const T0 = new Date('2026-12-17T09:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
/** A key shaped like Anthropic's, made up, and built in parts so that no line looks like a real one. */
const fakeKey = (end: string) => ['sk', 'ant', 'api03', `${'x'.repeat(40)}${end}`].join('-');
const LOCK = lockFrom('a test secret that is long enough to lock with')!;
const ORG = '7f0c3c2e-1b8a-4f62-9d1e-2a5b6c7d8e9f';

describe('TSK-78D964 locking a team key', () => {
	it('opens only with the same secret, for the same team, untouched', () => {
		const key = fakeKey('wxyz');
		const sealed = seal(LOCK, ORG, key);
		expect(sealed).toMatch(/^v1:[A-Za-z0-9_-]+$/);
		expect(sealed).not.toContain(key);
		expect(sealed).not.toContain('wxyz');
		expect(unseal(LOCK, ORG, sealed)).toBe(key);
		// A fresh nonce each time: the same key twice is stored two ways.
		expect(seal(LOCK, ORG, key)).not.toBe(sealed);

		const otherLock = lockFrom('another secret, just as long as the first one')!;
		expect(unseal(otherLock, ORG, sealed)).toBeNull();
		expect(unseal(LOCK, '00000000-0000-4000-8000-000000000000', sealed)).toBeNull();
		const flipped = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'B' : 'A') + sealed.slice(-1);
		expect(unseal(LOCK, ORG, flipped)).toBeNull();
		expect(unseal(LOCK, ORG, 'v2:' + sealed.slice(3))).toBeNull();
		expect(unseal(LOCK, ORG, 'v1:')).toBeNull();
		expect(unseal(LOCK, ORG, 'nonsense')).toBeNull();
	});

	it('needs a secret of at least 32 characters, and draws the same lock from the same secret', () => {
		expect(lockFrom(undefined)).toBeNull();
		expect(lockFrom('')).toBeNull();
		expect(lockFrom('x'.repeat(31))).toBeNull();
		expect(lockFrom('x'.repeat(32))).toHaveLength(32);
		expect(lockFrom('x'.repeat(32))!.equals(lockFrom('x'.repeat(32))!)).toBe(true);
		expect(lockFrom('x'.repeat(32))!.equals(lockFrom('y'.repeat(32))!)).toBe(false);
	});

	it('takes a Claude key and nothing else, and never repeats what was pasted', () => {
		expect(checkKey(`  ${fakeKey('wxyz')}\n`)).toEqual({ key: fakeKey('wxyz') });
		expect(checkKey('')).toEqual({ problem: 'Paste the key first.' });
		expect(checkKey(undefined)).toEqual({ problem: 'Paste the key first.' });
		for (const wrong of [
			'my-password-is-hunter2-hunter2',
			['sk', 'proj', 'x'.repeat(40)].join('-'),
			['sk', 'ant', 'short'].join('-'),
			fakeKey('wx yz'),
			fakeKey('x'.repeat(300))
		]) {
			const checked = checkKey(wrong);
			expect('problem' in checked && checked.problem).toContain(
				'does not look like a Claude API key'
			);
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

	it('is added, replaced and removed by the owner, and the record never says which key', async () => {
		const t = await team();
		const first = fakeKey('AbC1');
		const second = fakeKey('dEf2');
		const before = (await events(t.organizationId)).length;
		expect(await teamKeyStatus(db(), t.owner)).toEqual({ status: null });

		expect(await setTeamKey(db(), t.owner, { key: first }, LOCK, later(1000))).toEqual({
			ok: true
		});
		expect(await teamKeyStatus(db(), t.owner)).toEqual({
			status: { lastFour: 'AbC1', setAt: later(1000) }
		});
		const [stored] = await db()
			.select()
			.from(teamKey)
			.where(eq(teamKey.organizationId, t.organizationId));
		expect(stored!.sealed).not.toContain(first);
		expect(unseal(LOCK, t.organizationId, stored!.sealed)).toBe(first);

		expect(await setTeamKey(db(), t.owner, { key: second }, LOCK, later(2000))).toEqual({
			ok: true
		});
		expect(await teamKeyStatus(db(), t.owner)).toEqual({
			status: { lastFour: 'dEf2', setAt: later(2000) }
		});
		expect(await removeTeamKey(db(), t.owner, later(3000))).toEqual({ ok: true });
		expect(await teamKeyStatus(db(), t.owner)).toEqual({ status: null });
		// A second removal finds nothing, says so, and adds nothing to the record.
		expect(await removeTeamKey(db(), t.owner, later(4000))).toEqual({
			ok: false,
			problem: 'There is no key to remove.'
		});

		const log = (await events(t.organizationId)).slice(before);
		expect(log.map((e) => [e.type, e.actorLabel, e.at, e.before, e.after, e.reason])).toEqual([
			['key.added', 'Member 1', later(1000), null, null, null],
			['key.replaced', 'Member 1', later(2000), null, null, null],
			['key.removed', 'Member 1', later(3000), null, null, null]
		]);
		const written = JSON.stringify(log);
		for (const part of [first, second, 'AbC1', 'dEf2', 'sk-ant'])
			expect(written).not.toContain(part);
	});

	it('refuses a member and someone in no team, a bad key, and a site with no secret', async () => {
		const t = await team();
		const key = fakeKey('wxyz');
		const outsider = await person();
		for (const actor of [t.member, outsider]) {
			expect(await teamKeyStatus(db(), actor)).toBeNull();
			expect(await setTeamKey(db(), actor, { key }, LOCK, T0)).toEqual({
				ok: false,
				problem: 'Only the team owner can do that.'
			});
			expect(await removeTeamKey(db(), actor, T0)).toEqual({
				ok: false,
				problem: 'Only the team owner can do that.'
			});
		}
		expect(await setTeamKey(db(), t.owner, { key }, null, T0)).toEqual({
			ok: false,
			problem: NOT_SET_UP
		});
		expect(await setTeamKey(db(), t.owner, { key: 'not a key at all' }, LOCK, T0)).toMatchObject({
			ok: false
		});
		expect(await teamKeyStatus(db(), t.owner)).toEqual({ status: null });
		expect((await events(t.organizationId)).map((e) => e.type)).not.toContain('key.added');
	});
});
