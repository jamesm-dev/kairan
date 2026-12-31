import { scryptSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { account, attemptCounter, recoveryCode, session } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { DEMO_ACCOUNT, seedDemoAccount } from './demo.ts';
import {
	changePassword,
	createAccount,
	lookupEmail,
	readSession,
	recoverWithCode,
	recoveryCodesLeft,
	signIn,
	signOut
} from './index.ts';
import { DUMMY_HASH, hashPassword, verifyPassword } from './password.ts';
import { claimFailureTries, clientNetwork, counterKey } from './slowdown.ts';

const T0 = new Date('2026-12-15T09:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;
const PASSWORD = 'correct horse battery';
const TOO_MANY: string = expect.stringContaining('Too many tries') as string;
const MISMATCH = "That email and password don't match.";

describe('accounts', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	const fresh = () => `person${++n}@example.com`;
	const create = (email: string, client = 'c-create', password = PASSWORD) =>
		createAccount(db(), { email, password, confirm: password }, T0, client);
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	it('TSK-186C54 hashes, verifies and carries its parameters', async () => {
		const stored = await hashPassword('hunter2 hunter2');
		expect(stored).toMatch(/^scrypt\$15\$8\$3\$[^$]+\$[^$]+$/);
		expect(await verifyPassword('hunter2 hunter2', stored)).toBe(true);
		expect(await verifyPassword('hunter3 hunter3', stored)).toBe(false);
		expect(stored).not.toContain('hunter2');
		// The parameters are read from the stored string: a hash made at 2^14 verifies with 2^14,
		// and is not read as a 2^15 one.
		const salt = Buffer.from('0123456789abcdef');
		const key = scryptSync('hunter2 hunter2', salt, 64, {
			N: 2 ** 14,
			r: 8,
			p: 3,
			maxmem: 64 << 20
		});
		const cheap = ['scrypt', 14, 8, 3, salt.toString('base64'), key.toString('base64')].join('$');
		expect(await verifyPassword('hunter2 hunter2', cheap)).toBe(true);
		expect(await verifyPassword('hunter3 hunter3', cheap)).toBe(false);
		expect(await verifyPassword('hunter2 hunter2', cheap.replace('$14$', '$15$'))).toBe(false);
		expect(await verifyPassword('x', 'garbage')).toBe(false);
	});

	it('TSK-186C54 keeps the unknown-email hash as costly as a real one', async () => {
		// If the cost is raised and the dummy is not, an unknown email answers faster, which tells
		// anyone timing it that the email has no account.
		const real = (await hashPassword('hunter2 hunter2')).split('$');
		const dummy = DUMMY_HASH.split('$');
		expect(dummy.slice(0, 4)).toEqual(real.slice(0, 4));
		expect(Buffer.from(dummy[4]!, 'base64')).toHaveLength(Buffer.from(real[4]!, 'base64').length);
		expect(Buffer.from(dummy[5]!, 'base64')).toHaveLength(Buffer.from(real[5]!, 'base64').length);
	});

	it('TSK-186C54 walks from a new email to a signed-in account and back', async () => {
		const email = fresh();
		const found = await lookupEmail(db(), { email }, T0, 'c1');
		expect(found).toEqual({ ok: true, email, exists: false });
		const made = await create(email);
		if (!made.ok) throw new Error('expected an account');
		expect(made.recoveryCodes).toHaveLength(10);
		expect(new Set(made.recoveryCodes).size).toBe(10);
		for (const code of made.recoveryCodes) expect(code).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
		expect(made.recoveryCodes.join('')).not.toMatch(/[01oli]/);
		expect(await recoveryCodesLeft(db(), made.account.id)).toBe(10);
		const read = await readSession(db(), made.session.token, later(DAY));
		// A session also says whether the account is a site admin (ADR-0044): not by default.
		expect(read?.account).toEqual({ id: made.account.id, email, siteAdmin: false });
		await signOut(db(), made.session.token);
		expect(await readSession(db(), made.session.token, later(DAY))).toBeNull();
		await signOut(db(), 'never-issued');
		expect(await lookupEmail(db(), { email }, T0, 'c1')).toMatchObject({ ok: true, exists: true });
		const back = await signIn(db(), { email, password: PASSWORD }, T0, 'c1');
		expect(back.ok && back.account.email).toBe(email);
	});

	it('TSK-186C54 explains what to fix and normalises the email', async () => {
		const bad = await lookupEmail(db(), { email: 'not-an-email' }, T0, 'c2');
		expect(bad).toEqual({
			ok: false,
			problems: { email: 'Enter an email address, like name@example.com.' }
		});
		await expect(lookupEmail(db(), { email: 'a@b@c' }, T0, 'c2')).resolves.toMatchObject({
			ok: false
		});
		await expect(lookupEmail(db(), {} as never, T0, 'c2')).resolves.toMatchObject({ ok: false });
		const short = await createAccount(
			db(),
			{ email: fresh(), password: 'short', confirm: 'short' },
			T0,
			'c2'
		);
		expect(short).toMatchObject({
			ok: false,
			problems: { password: 'Use at least 12 characters.' }
		});
		const apart = await createAccount(
			db(),
			{ email: fresh(), password: PASSWORD, confirm: 'other password!' },
			T0,
			'c2'
		);
		expect(apart).toMatchObject({
			ok: false,
			problems: { confirm: 'The two passwords are different.' }
		});

		const made = await create('  Ana@Example.COM ');
		expect(made.ok && made.account.email).toBe('ana@example.com');
		const again = await create('ana@example.com');
		expect(again).toEqual({
			ok: false,
			exists: true,
			problems: { form: 'There is already an account with this email. Enter its password.' }
		});
		const into = await signIn(db(), { email: '  Ana@Example.COM ', password: PASSWORD }, T0, 'c2');
		expect(into.ok && into.account.email).toBe('ana@example.com');
	});

	it('TSK-186C54 treats a creation race as an existing account', async () => {
		const email = fresh();
		const [a, b] = await Promise.all([create(email, 'r1'), create(email, 'r2')]);
		expect([a.ok, b.ok].sort()).toEqual([false, true]);
		expect(await db().$count(account, eq(account.email, email))).toBe(1);
	});

	it('TSK-186C54 gives an unknown email and a wrong password the same answer', async () => {
		const email = fresh();
		await create(email);
		const wrong = await signIn(db(), { email, password: 'not the password' }, T0, 'c4');
		const unknown = await signIn(db(), { email: fresh(), password: 'not the password' }, T0, 'c4');
		expect(wrong).toEqual({ ok: false, problems: { form: MISMATCH } });
		expect(unknown).toEqual(wrong);
	});

	it('TSK-186C54 expires a session after 30 days and renews it under 15', async () => {
		const made = await create(fresh());
		if (!made.ok) throw new Error('expected an account');
		const { token } = made.session;
		const early = await readSession(db(), token, later(10 * DAY));
		expect(early?.renewed).toBe(false);
		expect(early?.expiresAt).toEqual(later(30 * DAY));
		const late = await readSession(db(), token, later(16 * DAY));
		expect(late?.renewed).toBe(true);
		expect(late?.expiresAt).toEqual(later(46 * DAY));
		expect(await readSession(db(), token, later(46 * DAY))).toBeNull();
		expect(await readSession(db(), 'unknown', T0)).toBeNull();
	});

	it('TSK-186C54 lets a recovery code set a new password, once', async () => {
		const email = fresh();
		const made = await create(email);
		if (!made.ok) throw new Error('expected an account');
		const other = await signIn(db(), { email, password: PASSWORD }, T0, 'c6');
		if (!other.ok) throw new Error('expected a session');
		const code = made.recoveryCodes[0] ?? '';
		const odd = `  ${code.toUpperCase().replace(/-/g, ' ')} `;
		const next = 'a brand new password';
		const input = { email, code: odd, password: next, confirm: next };
		const done = await recoverWithCode(db(), input, T0, 'c6');
		expect(done.ok).toBe(true);
		expect(await recoveryCodesLeft(db(), made.account.id)).toBe(9);
		expect(await recoverWithCode(db(), input, T0, 'c6')).toEqual({
			ok: false,
			problems: { form: "That email and recovery code don't match." }
		});
		expect((await signIn(db(), { email, password: PASSWORD }, T0, 'c6')).ok).toBe(false);
		expect((await signIn(db(), { email, password: next }, T0, 'c6')).ok).toBe(true);
		expect(await readSession(db(), other.session.token, T0)).toBeNull();
		expect(await readSession(db(), made.session.token, T0)).toBeNull();
		if (done.ok) expect(await readSession(db(), done.session.token, T0)).not.toBeNull();
		const weak = await recoverWithCode(
			db(),
			{ ...input, code: made.recoveryCodes[1] ?? '', password: 'short', confirm: 'short' },
			T0,
			'c6'
		);
		expect(weak).toMatchObject({
			ok: false,
			problems: { password: 'Use at least 12 characters.' }
		});
		expect(await recoveryCodesLeft(db(), made.account.id)).toBe(9);
	});

	it('TSK-E14BC4 changes the password with the current one, and signs out every other browser', async () => {
		const email = fresh();
		const made = await create(email);
		if (!made.ok) throw new Error('expected an account');
		const elsewhere = await signIn(db(), { email, password: PASSWORD }, T0, 'c-change');
		if (!elsewhere.ok) throw new Error('expected a session');
		const next = 'a different long password';
		const change = (input: Partial<{ current: string; password: string; confirm: string }>) =>
			changePassword(
				db(),
				made.account.id,
				made.session.token,
				{ current: PASSWORD, password: next, confirm: next, ...input },
				T0,
				'c-change'
			);

		// Each refusal says what to fix, and changes nothing.
		expect(await change({ current: '' })).toEqual({
			ok: false,
			problems: { current: 'Enter your current password.' }
		});
		expect(await change({ password: 'short', confirm: 'short' })).toEqual({
			ok: false,
			problems: { password: 'Use at least 12 characters.' }
		});
		expect(await change({ confirm: 'something else entirely' })).toEqual({
			ok: false,
			problems: { confirm: 'The two passwords are different.' }
		});
		expect(await change({ current: 'not the password at all' })).toEqual({
			ok: false,
			problems: { current: 'That is not your current password.' }
		});
		expect(await readSession(db(), elsewhere.session.token, T0)).not.toBeNull();
		expect((await signIn(db(), { email, password: PASSWORD }, T0, 'c-change')).ok).toBe(true);

		expect(await change({})).toEqual({ ok: true });
		expect((await signIn(db(), { email, password: PASSWORD }, T0, 'c-change')).ok).toBe(false);
		const again = await signIn(db(), { email, password: next }, T0, 'c-change');
		expect(again.ok).toBe(true);
		// This browser stays; the other one, signed in before the change, is out.
		expect(await readSession(db(), made.session.token, T0)).not.toBeNull();
		expect(await readSession(db(), elsewhere.session.token, T0)).toBeNull();
		// Recovery codes are untouched, and the stored hash is never the password.
		expect(await recoveryCodesLeft(db(), made.account.id)).toBe(10);
		const [row] = await db().select().from(account).where(eq(account.id, made.account.id));
		expect(row!.passwordHash).not.toContain(next);
	});

	it('TSK-E14BC4 slows wrong current passwords as it slows wrong sign-ins, for the same email', async () => {
		const email = fresh();
		const made = await create(email);
		if (!made.ok) throw new Error('expected an account');
		const wrong = (at: Date, current = 'wrong wrong wrong') =>
			changePassword(
				db(),
				made.account.id,
				made.session.token,
				{ current, password: 'never set this one', confirm: 'never set this one' },
				at,
				'c-guess'
			);
		for (let i = 0; i < 5; i++)
			expect(await wrong(T0)).toEqual({
				ok: false,
				problems: { current: 'That is not your current password.' }
			});
		// The sixth waits, even with the right password, and so does signing in to the same email.
		expect(await wrong(T0)).toMatchObject({ ok: false, problems: { form: TOO_MANY } });
		expect(await wrong(T0, PASSWORD)).toMatchObject({ ok: false, problems: { form: TOO_MANY } });
		expect(await signIn(db(), { email, password: PASSWORD }, T0, 'c-other')).toMatchObject({
			problems: { form: TOO_MANY }
		});
		expect((await signIn(db(), { email, password: PASSWORD }, later(10 * SEC), 'c-other')).ok).toBe(
			true
		);
	}, 120_000);

	it('TSK-77818B slows the sixth wrong password for one email, and forgives', async () => {
		const email = fresh();
		await create(email);
		const guess = (at: Date, password = 'wrong wrong wrong', client = 'slow-a') =>
			signIn(db(), { email, password }, at, client);
		for (let i = 0; i < 5; i++)
			expect(await guess(T0)).toMatchObject({ problems: { form: MISMATCH } });
		const slowed = await guess(T0);
		expect(slowed).toEqual({
			ok: false,
			problems: { form: 'Too many tries. Please wait 1 second and try again.' }
		});
		// Even the right password waits, and a slowed try is not counted again.
		expect(await guess(T0, PASSWORD)).toMatchObject({ ok: false });
		expect(await guess(later(1100), 'wrong wrong wrong')).toMatchObject({
			problems: { form: MISMATCH }
		});
		expect(await guess(later(1200))).toMatchObject({
			problems: { form: TOO_MANY }
		});
		expect((await guess(later(10 * SEC), PASSWORD)).ok).toBe(true);
		// Success cleared the email: five more are free.
		for (let i = 0; i < 5; i++)
			expect(await guess(later(11 * SEC), 'wrong wrong wrong', 'slow-b')).toMatchObject({
				problems: { form: MISMATCH }
			});
		expect(await guess(later(11 * SEC), 'wrong wrong wrong', 'slow-b')).toMatchObject({
			problems: { form: TOO_MANY }
		});
		// Fifteen quiet minutes start again.
		expect(await guess(later(30 * MIN), 'wrong wrong wrong', 'slow-c')).toMatchObject({
			problems: { form: MISMATCH }
		});
	}, 120_000);

	it('TSK-77818B an address that is itself refused cannot keep an account waiting', async () => {
		const email = fresh();
		await create(email);
		const emailKey = counterKey('fail-email', email);
		// Five wrong passwords: the email now waits a second.
		for (let i = 0; i < 5; i++)
			expect(await claimFailureTries(db(), emailKey, counterKey('fail-client', 'x'), T0)).toBe(0);
		// An address far past its own limit (it has to wait 15 minutes) knocks once a second for a minute.
		const refused = counterKey('fail-client', 'refused');
		await db()
			.insert(attemptCounter)
			.values({ key: refused, count: 70, windowStart: T0, lastAt: T0 });
		for (let s = 1; s <= 60; s++)
			expect(await claimFailureTries(db(), emailKey, refused, later(s * SEC))).toBeGreaterThan(0);
		// None of that touched the email, so its one-second wait is long over for everyone else: the
		// owner gets in half a second after the last knock. (Had the email been claimed first, every
		// knock would have restarted its wait, and this would say "Too many tries".)
		const [row] = await db().select().from(attemptCounter).where(eq(attemptCounter.key, emailKey));
		expect(row).toMatchObject({ count: 5, lastAt: T0 });
		const owner = await signIn(db(), { email, password: PASSWORD }, later(60 * SEC + 500), 'owner');
		expect(owner.ok).toBe(true);
	}, 120_000);

	it('TSK-77818B slows the 51st failure from one client across emails, and the 101st lookup', async () => {
		// The thresholds are tried on the counters directly: every sign-in would spend scrypt time.
		const client = counterKey('fail-client', 'busy');
		for (let i = 0; i < 50; i++) {
			const wait = await claimFailureTries(
				db(),
				counterKey('fail-email', `nobody${i}@example.com`),
				client,
				T0
			);
			expect(wait).toBe(0);
		}
		expect(
			await claimFailureTries(db(), counterKey('fail-email', 'nobody99@example.com'), client, T0)
		).toBeGreaterThan(0);
		expect(
			await signIn(db(), { email: 'nobody99@example.com', password: 'x'.repeat(12) }, T0, 'busy')
		).toMatchObject({ problems: { form: TOO_MANY } });
		for (let i = 0; i < 100; i++)
			expect((await lookupEmail(db(), { email: 'a@b.co' }, T0, 'looker')).ok).toBe(true);
		const slowed = await lookupEmail(db(), { email: 'a@b.co' }, T0, 'looker');
		expect(slowed).toMatchObject({
			ok: false,
			problems: { form: TOO_MANY }
		});
		expect((await lookupEmail(db(), { email: 'a@b.co' }, later(15 * MIN), 'looker')).ok).toBe(true);
		const keys = (await db().select().from(attemptCounter)).map((r) => r.key).join(' ');
		expect(keys).not.toMatch(/busy|looker|nobody|example\.com|@/);
	});

	it('TSK-77818B lets only five of a burst of wrong passwords reach a password check', async () => {
		const email = fresh();
		await create(email);
		const burst = await Promise.all(
			Array.from({ length: 10 }, () =>
				signIn(db(), { email, password: 'wrong wrong wrong' }, T0, 'burst')
			)
		);
		const slowed = burst.filter(
			(r) => !r.ok && r.problems.form?.startsWith('Too many tries')
		).length;
		const checked = burst.filter((r) => !r.ok && r.problems.form === MISMATCH).length;
		expect(checked).toBeLessThanOrEqual(5);
		expect(slowed + checked).toBe(10);
		expect(slowed).toBeGreaterThanOrEqual(5);
	}, 120_000);

	it('TSK-77818B counts an IPv6 client by its /64 and an IPv4-mapped one as IPv4', () => {
		expect(clientNetwork('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(
			clientNetwork('2001:0db8:0001:0002::1')
		);
		expect(clientNetwork('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
		expect(clientNetwork('2001:db8:1:3::1')).not.toBe(clientNetwork('2001:db8:1:2::1'));
		expect(clientNetwork('::1')).toBe('0:0:0:0::/64');
		expect(clientNetwork('::ffff:203.0.113.7')).toBe('203.0.113.7');
		expect(clientNetwork('::ffff:cb00:7107')).toBe('203.0.113.7');
		expect(clientNetwork('203.0.113.7')).toBe('203.0.113.7');
		expect(counterKey('fail-client', '::ffff:203.0.113.7')).toBe(
			counterKey('fail-client', '203.0.113.7')
		);
		expect(counterKey('lookup-client', '2001:db8::1')).toBe(
			counterKey('lookup-client', '2001:db8::ffff')
		);
	});

	it('TSK-186C54 lets one of two simultaneous recoveries with the same code win', async () => {
		const email = fresh();
		const made = await create(email);
		if (!made.ok) throw new Error('expected an account');
		const code = made.recoveryCodes[0] ?? '';
		const [a, b] = await Promise.all(
			['first new password', 'second new password'].map((password) =>
				recoverWithCode(db(), { email, code, password, confirm: password }, T0, 'twin')
			)
		);
		expect([a?.ok, b?.ok].sort()).toEqual([false, true]);
		expect(await recoveryCodesLeft(db(), made.account.id)).toBe(9);
	}, 120_000);

	it('TSK-186C54 refuses an email with a control character', async () => {
		for (const email of ['a\u0000@b.co', 'a@b\u0007.co', 'a\u007f@b.co']) {
			expect(await lookupEmail(db(), { email }, T0, 'ctl')).toEqual({
				ok: false,
				problems: { email: 'Enter an email address, like name@example.com.' }
			});
		}
		expect(
			await signIn(db(), { email: 'a\u0000@b.co', password: PASSWORD }, T0, 'ctl')
		).toMatchObject({ ok: false, problems: { email: expect.any(String) as string } });
	});

	it('TSK-186C54 seeds the demo account once, and it signs in', async () => {
		expect(await seedDemoAccount(db(), T0)).toBe(true);
		expect(await seedDemoAccount(db(), T0)).toBe(false);
		const r = await signIn(db(), DEMO_ACCOUNT, T0, 'demo');
		expect(r.ok && r.account.email).toBe('demo@kairan.test');
		expect(await db().$count(account, eq(account.email, DEMO_ACCOUNT.email))).toBe(1);
	});

	it('TSK-186C54 stores no raw token or recovery code', async () => {
		const made = await create(fresh());
		if (!made.ok) throw new Error('expected an account');
		const everything = JSON.stringify([
			await db().select().from(session),
			await db().select().from(recoveryCode)
		]);
		expect(everything).not.toContain(made.session.token);
		for (const code of made.recoveryCodes) {
			expect(everything).not.toContain(code);
			expect(everything).not.toContain(code.replace(/-/g, ''));
		}
	});
});
