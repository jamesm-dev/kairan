/** TSK-78C2C6: the security audit's findings in accounts and sign-in (A1, A2, A5, and a used invite's address). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { authenticate, createToken } from '#lib/server/agents/tokens.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { accessReset, account, event, invite, session } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { ACCESS_RESET_WITHDRAWN } from '#lib/server/team/events.ts';
import { createTeam, joinWithInvite, teamOverview, createInvite } from '#lib/server/team/index.ts';
import { createHash } from 'node:crypto';
import { deleteAccount, deletedEmail } from './delete.ts';
import { changePassword, createAccount, recoverWithCode, signIn } from './index.ts';
import { makeResetLink, previewReset, useResetLink } from './reset.ts';

/** Holds a sign-in between its password check and its insert, for as long as a test wants. */
const gate = vi.hoisted(() => ({
	armed: false,
	reached: null as null | (() => void),
	hold: null as null | Promise<void>
}));
vi.mock('./password.ts', async (original) => {
	const real = await original<typeof import('./password.ts')>();
	return {
		...real,
		verifyPassword: async (password: string, stored: string) => {
			const ok = await real.verifyPassword(password, stored);
			if (gate.armed) {
				gate.armed = false;
				gate.reached?.();
				await gate.hold;
			}
			return ok;
		}
	};
});

const T0 = new Date('2026-12-18T09:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
const HOUR = 3_600_000;
const OLD = 'correct horse battery';
const NEW = 'a brand new passphrase';
const MISMATCH = "That email and password don't match.";
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

describe('TSK-78C2C6 accounts and sign-in', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const person = async () => {
		const email = `audit${++n}@example.com`;
		const made = await createAccount(db(), { email, password: OLD, confirm: OLD }, T0, `c-${n}`);
		if (!made.ok) throw new Error('account not made');
		return { id: made.account.id, email, token: made.session.token, codes: made.recoveryCodes };
	};
	const team = async () => {
		const owner = await person();
		const made = await createTeam(db(), owner.id, `Audit ${n}`, T0);
		if (!made.ok) throw new Error(made.problem);
		const roles = (await teamOverview(db(), owner.id, T0))!.roles;
		const link = await createInvite(db(), owner.id, roles[0]!.id, T0);
		if (!link.ok) throw new Error(link.problem);
		const member = await person();
		const joined = await joinWithInvite(db(), member.id, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return { owner, member, organizationId: made.member.organizationId, roleId: roles[0]!.id };
	};
	const makeKey = async (accountId: string, name: string) => {
		const made = await createToken(db(), accountId, { name }, T0);
		if (!made.ok) throw new Error(made.problem);
		return made;
	};
	const sessions = (id: string) => db().$count(session, eq(session.accountId, id));

	/** A sign-in with the old password that has checked it and not yet made its session; `change` runs meanwhile. */
	const signInDuring = async (email: string, change: () => Promise<unknown>) => {
		let release!: () => void;
		let reached!: () => void;
		const arrived = new Promise<void>((resolve) => (reached = resolve));
		gate.hold = new Promise<void>((resolve) => (release = resolve));
		gate.reached = reached;
		gate.armed = true;
		const pending = signIn(db(), { email, password: OLD }, later(HOUR), 'c-race');
		await arrived;
		await change();
		release();
		return pending;
	};

	it('A1 a sign-in that read the old password gets no session after a password change', async () => {
		const p = await person();
		const result = await signInDuring(p.email, async () => {
			const changed = await changePassword(
				db(),
				p.id,
				p.token,
				{ current: OLD, password: NEW, confirm: NEW },
				later(HOUR),
				'c-1'
			);
			expect(changed.ok).toBe(true);
		});
		expect(result).toEqual({ ok: false, problems: { form: MISMATCH } });
		expect(await sessions(p.id)).toBe(1);
		expect((await signIn(db(), { email: p.email, password: NEW }, later(HOUR), 'c-ok')).ok).toBe(
			true
		);
	});

	it('A1 nor after a recovery code is used', async () => {
		const p = await person();
		const result = await signInDuring(p.email, async () => {
			const done = await recoverWithCode(
				db(),
				{ email: p.email, code: p.codes[0]!, password: NEW, confirm: NEW },
				later(HOUR),
				'c-2'
			);
			expect(done.ok).toBe(true);
		});
		expect(result).toEqual({ ok: false, problems: { form: MISMATCH } });
		// Only the recovery's own session.
		expect(await sessions(p.id)).toBe(1);
	});

	it('A1 nor after an access reset', async () => {
		const t = await team();
		const made = await makeResetLink(db(), t.owner.id, t.member.id, later(HOUR));
		if (!made.ok) throw new Error(made.problem);
		const result = await signInDuring(t.member.email, async () => {
			const done = await useResetLink(
				db(),
				made.token,
				{ password: NEW, again: NEW },
				later(2 * HOUR),
				'c-3'
			);
			expect(done.ok).toBe(true);
		});
		expect(result).toEqual({ ok: false, problems: { form: MISMATCH } });
		expect(await sessions(t.member.id)).toBe(0);
	});

	it('A1 nor after the account is deleted, and the usual sign-in still works', async () => {
		const p = await person();
		const result = await signInDuring(p.email, async () => {
			const gone = await deleteAccount(db(), p.id, { password: OLD }, later(HOUR), 'c-4');
			expect(gone.ok).toBe(true);
		});
		expect(result).toEqual({ ok: false, problems: { form: MISMATCH } });
		expect(await sessions(p.id)).toBe(0);
		const q = await person();
		expect((await signIn(db(), { email: q.email, password: OLD }, later(HOUR), 'c-5')).ok).toBe(
			true
		);
	});

	it('a password change that was checking its current password when an access reset committed is refused', async () => {
		const t = await team();
		const made = await makeResetLink(db(), t.owner.id, t.member.id, later(HOUR));
		if (!made.ok) throw new Error(made.problem);
		let release!: () => void;
		let reached!: () => void;
		const arrived = new Promise<void>((resolve) => (reached = resolve));
		gate.hold = new Promise<void>((resolve) => (release = resolve));
		gate.reached = reached;
		gate.armed = true;
		const pending = changePassword(
			db(),
			t.member.id,
			t.member.token,
			{ current: OLD, password: 'overwriting passphrase', confirm: 'overwriting passphrase' },
			later(2 * HOUR),
			'c-12'
		);
		await arrived;
		const reset = await useResetLink(
			db(),
			made.token,
			{ password: NEW, again: NEW },
			later(2 * HOUR),
			'c-12'
		);
		expect(reset.ok).toBe(true);
		release();
		expect(await pending).toEqual({
			ok: false,
			problems: { form: 'Sign in again to change your password.' }
		});
		expect(
			(await signIn(db(), { email: t.member.email, password: NEW }, later(3 * HOUR), 'c-13')).ok
		).toBe(true);
	});

	it('nor is an account deleted on a password that an access reset has just replaced', async () => {
		const t = await team();
		const made = await makeResetLink(db(), t.owner.id, t.member.id, later(HOUR));
		if (!made.ok) throw new Error(made.problem);
		let release!: () => void;
		let reached!: () => void;
		const arrived = new Promise<void>((resolve) => (reached = resolve));
		gate.hold = new Promise<void>((resolve) => (release = resolve));
		gate.reached = reached;
		gate.armed = true;
		const pending = deleteAccount(db(), t.member.id, { password: OLD }, later(2 * HOUR), 'c-14');
		await arrived;
		await useResetLink(db(), made.token, { password: NEW, again: NEW }, later(2 * HOUR), 'c-14');
		release();
		expect((await pending).ok).toBe(false);
		const [row] = await db().select().from(account).where(eq(account.id, t.member.id));
		expect(row!.deletedAt).toBeNull();
	});

	it('A2 a password change withdraws the assistants’ keys unless told not to', async () => {
		const p = (await team()).member;
		const key = await makeKey(p.id, 'Helper');
		const kept = await makeKey(p.id, 'Other');
		expect((await authenticate(db(), `Bearer ${key.token}`, 'c-k', T0)).ok).toBe(true);
		await changePassword(
			db(),
			p.id,
			p.token,
			{ current: OLD, password: NEW, confirm: NEW, withdrawKeys: false },
			later(HOUR),
			'c-6'
		);
		expect((await authenticate(db(), `Bearer ${key.token}`, 'c-k', later(HOUR))).ok).toBe(true);
		await changePassword(
			db(),
			p.id,
			p.token,
			{ current: NEW, password: OLD, confirm: OLD },
			later(2 * HOUR),
			'c-6'
		);
		expect((await authenticate(db(), `Bearer ${key.token}`, 'c-k', later(2 * HOUR))).ok).toBe(
			false
		);
		expect((await authenticate(db(), `Bearer ${kept.token}`, 'c-k', later(2 * HOUR))).ok).toBe(
			false
		);
	});

	it('A2 a recovery code withdraws the assistants’ keys unless told not to', async () => {
		const p = (await team()).member;
		const key = await makeKey(p.id, 'Helper');
		await recoverWithCode(
			db(),
			{ email: p.email, code: p.codes[0]!, password: NEW, confirm: NEW, withdrawKeys: false },
			later(HOUR),
			'c-7'
		);
		expect((await authenticate(db(), `Bearer ${key.token}`, 'c-k', later(HOUR))).ok).toBe(true);
		await recoverWithCode(
			db(),
			{ email: p.email, code: p.codes[1]!, password: OLD, confirm: OLD },
			later(2 * HOUR),
			'c-7'
		);
		expect((await authenticate(db(), `Bearer ${key.token}`, 'c-k', later(2 * HOUR))).ok).toBe(
			false
		);
	});

	it('A5 a password change withdraws the open reset link, with an entry that says why', async () => {
		const t = await team();
		const made = await makeResetLink(db(), t.owner.id, t.member.id, later(HOUR));
		if (!made.ok) throw new Error(made.problem);
		expect((await previewReset(db(), made.token, later(HOUR))).ok).toBe(true);
		const changed = await changePassword(
			db(),
			t.member.id,
			t.member.token,
			{ current: OLD, password: NEW, confirm: NEW },
			later(2 * HOUR),
			'c-8'
		);
		expect(changed.ok).toBe(true);
		expect((await previewReset(db(), made.token, later(3 * HOUR))).ok).toBe(false);
		const [row] = await db()
			.select()
			.from(accessReset)
			.where(eq(accessReset.tokenHash, sha(made.token)));
		expect(row!.withdrawnAt).toEqual(later(2 * HOUR));
		const entries = await db()
			.select()
			.from(event)
			.where(
				and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_WITHDRAWN))
			);
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ reason: 'Changed their password.', after: null });
	});

	it('A5 a recovery code withdraws it too', async () => {
		const t = await team();
		const made = await makeResetLink(db(), t.owner.id, t.member.id, later(HOUR));
		if (!made.ok) throw new Error(made.problem);
		const done = await recoverWithCode(
			db(),
			{ email: t.member.email, code: t.member.codes[0]!, password: NEW, confirm: NEW },
			later(2 * HOUR),
			'c-9'
		);
		expect(done.ok).toBe(true);
		expect((await previewReset(db(), made.token, later(3 * HOUR))).ok).toBe(false);
		const entries = await db()
			.select()
			.from(event)
			.where(
				and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_WITHDRAWN))
			);
		expect(entries.map((e) => e.reason)).toEqual(['Used a recovery code.']);
		// A wrong code changes nothing, and withdraws nothing.
		const t2 = await team();
		const open = await makeResetLink(db(), t2.owner.id, t2.member.id, later(HOUR));
		if (!open.ok) throw new Error(open.problem);
		const wrong = await recoverWithCode(
			db(),
			{ email: t2.member.email, code: 'aaaa-aaaa-aaaa-aaaa', password: NEW, confirm: NEW },
			later(2 * HOUR),
			'c-10'
		);
		expect(wrong.ok).toBe(false);
		expect((await previewReset(db(), open.token, later(3 * HOUR))).ok).toBe(true);
	});

	it('carried: a personal invite that was used loses its address when the account is deleted', async () => {
		const owner = await person();
		const made = await createTeam(db(), owner.id, 'Invite team', T0);
		if (!made.ok) throw new Error(made.problem);
		const roleId = (await teamOverview(db(), owner.id, T0))!.roles[0]!.id;
		const guest = await person();
		const other = `other${n}@example.com`;
		const put = (token: string, email: string) =>
			db()
				.insert(invite)
				.values({
					organizationId: made.member.organizationId,
					roleId,
					tokenHash: sha(token),
					createdAt: T0,
					expiresAt: later(24 * HOUR),
					email
				});
		await put('used personal link', guest.email);
		await put('unused personal link', guest.email);
		await put('someone else personal link', other);
		const joined = await joinWithInvite(db(), guest.id, 'used personal link', later(HOUR));
		expect(joined.ok).toBe(true);
		const shown = async () =>
			(await teamOverview(db(), owner.id, later(2 * HOUR)))!.invites.map((i) => i.email);
		expect(await shown()).toContain(guest.email);

		const gone = await deleteAccount(db(), guest.id, { password: OLD }, later(2 * HOUR), 'c-11');
		expect(gone.ok).toBe(true);
		const emails = await shown();
		// The used one carries a marker, never null; the unused one and the other person's stay.
		expect(emails.filter((e) => e === guest.email)).toHaveLength(1);
		expect(emails).toContain(deletedEmail(guest.id));
		expect(emails).toContain(other);
		expect(emails).not.toContain(null);
		const [row] = await db().select().from(account).where(eq(account.id, guest.id));
		expect(row!.deletedAt).not.toBeNull();
		// The link stays refused, to anyone.
		const stranger = await person();
		expect(
			await joinWithInvite(db(), stranger.id, 'used personal link', later(3 * HOUR))
		).toMatchObject({ ok: false });
	});
});
