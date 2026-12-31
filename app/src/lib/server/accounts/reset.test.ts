/** TSK-B58243: access reset links (ADR-0041). */
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createToken } from '#lib/server/agents/tokens.ts';
import { openLocal } from '#lib/server/db/local.ts';
import {
	accessReset,
	account,
	attemptCounter,
	event,
	membership,
	recoveryCode,
	session,
	signInLink
} from '#lib/server/db/schema.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { findByToken, turnOn } from '#lib/server/links/index.ts';
import { connectProvider } from '#lib/server/sign-in/links.ts';
import type { Opened } from '#lib/server/db/types.ts';
import {
	ACCESS_RESET_MADE,
	ACCESS_RESET_USED,
	ACCESS_RESET_WITHDRAWN
} from '#lib/server/team/events.ts';
import {
	createInvite,
	createTeam,
	joinWithInvite,
	removeMember,
	teamOverview
} from '#lib/server/team/index.ts';
import { createAccount, recoveryCodesLeft, signIn } from './index.ts';
import { claimTry, counterKey, FREE_FAILURES_PER_CLIENT, LOOKUPS_PER_WINDOW } from './slowdown.ts';
import {
	lastReset,
	makeResetLink,
	makeRestoreLink,
	previewReset,
	resetLinkFor,
	useResetLink,
	withdrawResetLink
} from './reset.ts';

const T0 = new Date('2026-12-17T09:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
const HOUR = 3_600_000;
const OLD = 'correct horse battery';
const NEW = 'a brand new passphrase';
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

describe('TSK-B58243 access reset links', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const person = async () => {
		const email = `reset${++n}@example.com`;
		const made = await createAccount(db(), { email, password: OLD, confirm: OLD }, T0, `c-${n}`);
		if (!made.ok) throw new Error('account not made');
		return { id: made.account.id, email };
	};
	const team = async () => {
		const owner = await person();
		const made = await createTeam(db(), owner.id, `Reset ${n}`, T0);
		if (!made.ok) throw new Error(made.problem);
		const roles = (await teamOverview(db(), owner.id, T0))!.roles;
		const invite = await createInvite(db(), owner.id, roles[0]!.id, T0);
		if (!invite.ok) throw new Error(invite.problem);
		const member = await person();
		const joined = await joinWithInvite(db(), member.id, invite.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return { owner, member, organizationId: made.member.organizationId, roleId: roles[0]!.id };
	};
	const link = async (t: { owner: { id: string }; member: { id: string } }, at = later(HOUR)) => {
		const made = await makeResetLink(db(), t.owner.id, t.member.id, at);
		if (!made.ok) throw new Error(made.problem);
		return made.token;
	};
	const mistakes = (value: unknown) => JSON.stringify(value);

	it('makes a link for a member: 32 random bytes, only the SHA-256 kept, 24 hours, one entry naming a label', async () => {
		const t = await team();
		const made = await makeResetLink(db(), t.owner.id, t.member.id, later(HOUR));
		if (!made.ok) throw new Error(made.problem);
		expect(Buffer.from(made.token, 'base64url')).toHaveLength(32);
		expect(made.expiresAt).toEqual(later(25 * HOUR));
		const rows = await db()
			.select()
			.from(accessReset)
			.where(eq(accessReset.accountId, t.member.id));
		expect(rows).toHaveLength(1);
		expect(rows[0]!.tokenHash).toBe(sha(made.token));
		expect(rows[0]!.tokenHash).not.toBe(made.token);
		expect(rows[0]!.madeBy).toBe(t.owner.id);
		expect(rows[0]!.expiresAt).toEqual(later(25 * HOUR));
		const entries = await db()
			.select()
			.from(event)
			.where(and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_MADE)));
		expect(entries).toHaveLength(1);
		expect(entries[0]!.documentId).toBeNull();
		expect(entries[0]!.actorLabel).toBe('Member 1');
		expect(entries[0]!.after).toBe('Member 2');
		// Never the link, the person's email or the hash, anywhere in the record.
		const all = mistakes(
			await db().select().from(event).where(eq(event.organizationId, t.organizationId))
		);
		expect(all).not.toContain(made.token);
		expect(all).not.toContain(sha(made.token));
		expect(all).not.toContain(t.member.email);
	});

	it('refuses everyone but the team owner, the owner for themselves, and people who are not members', async () => {
		const t = await team();
		const other = await team();
		expect(await makeResetLink(db(), t.member.id, t.owner.id, later(HOUR))).toMatchObject({
			ok: false
		});
		expect(await makeResetLink(db(), t.member.id, t.member.id, later(HOUR))).toMatchObject({
			ok: false
		});
		const self = await makeResetLink(db(), t.owner.id, t.owner.id, later(HOUR));
		expect(self).toMatchObject({ ok: false });
		expect(await makeResetLink(db(), t.owner.id, other.member.id, later(HOUR))).toMatchObject({
			ok: false,
			problem: 'That person is not in your team.'
		});
		expect(await makeResetLink(db(), t.owner.id, 'not an id', later(HOUR))).toMatchObject({
			ok: false
		});
		const nobody = await person();
		expect(await makeResetLink(db(), nobody.id, t.member.id, later(HOUR))).toMatchObject({
			ok: false
		});
		expect(await makeResetLink(db(), t.owner.id, nobody.id, later(HOUR))).toMatchObject({
			ok: false
		});
		expect(await db().$count(accessReset, eq(accessReset.organizationId, t.organizationId))).toBe(
			0
		);
		expect(await resetLinkFor(db(), t.member.id, later(HOUR))).toBeNull();
	});

	it('a new link withdraws the older one in the same write', async () => {
		const t = await team();
		const first = await link(t);
		const second = await link(t, later(2 * HOUR));
		expect((await previewReset(db(), first, later(3 * HOUR))).ok).toBe(false);
		expect((await previewReset(db(), second, later(3 * HOUR))).ok).toBe(true);
		const open = (await resetLinkFor(db(), t.owner.id, later(3 * HOUR)))!;
		expect(open.map((l) => l.accountId)).toEqual([t.member.id]);
		expect(JSON.stringify(open)).not.toContain(second);
		const entries = await db()
			.select()
			.from(event)
			.where(and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_MADE)));
		expect(entries.at(-1)!.reason).toBe('Replaced an earlier link.');
	});

	it('the owner withdraws a link; with none open it says so', async () => {
		const t = await team();
		const token = await link(t);
		expect(await withdrawResetLink(db(), t.member.id, t.member.id, later(2 * HOUR))).toMatchObject({
			ok: false
		});
		expect(await withdrawResetLink(db(), t.owner.id, t.member.id, later(2 * HOUR))).toEqual({
			ok: true
		});
		expect((await previewReset(db(), token, later(3 * HOUR))).ok).toBe(false);
		expect(await withdrawResetLink(db(), t.owner.id, t.member.id, later(2 * HOUR))).toMatchObject({
			ok: false,
			problem: 'There is no open link for that person.'
		});
		const gone = await db()
			.select()
			.from(event)
			.where(
				and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_WITHDRAWN))
			);
		expect(gone.map((e) => e.before)).toEqual(['Member 2']);
	});

	it('shows whose access a link resets', async () => {
		const t = await team();
		const token = await link(t);
		const shown = await previewReset(db(), token, later(2 * HOUR));
		expect(shown).toMatchObject({ ok: true, email: t.member.email, keys: [] });
		expect(shown.ok && shown.teamName).toBeTruthy();
	});

	it('every link that does not work gets one identical answer, to the preview and to the use', async () => {
		const bad = 'This link is not valid. Ask the team owner for a new one.';
		const open = await team();
		const expiredOpen = await link(open, later(HOUR));
		const spent = await team();
		const usedLink = await link(spent);
		expect(
			(await useResetLink(db(), usedLink, { password: NEW, again: NEW }, later(2 * HOUR))).ok
		).toBe(true);
		const gone = await team();
		const withdrawnLink = await link(gone);
		await withdrawResetLink(db(), gone.owner.id, gone.member.id, later(2 * HOUR));
		const moved = await team();
		const other = await team();
		const movedLink = await link(moved);
		await db()
			.update(membership)
			.set({ removedAt: later(2 * HOUR) })
			.where(eq(membership.accountId, moved.member.id));
		const invite = await createInvite(db(), other.owner.id, other.roleId, T0);
		if (!invite.ok) throw new Error(invite.problem);
		expect(
			await joinWithInvite(db(), moved.member.id, invite.token, later(2 * HOUR))
		).toMatchObject({
			ok: true
		});

		const cases: [string, string, Date][] = [
			['unknown', 'nothing like a token', later(3 * HOUR)],
			['empty', '', later(3 * HOUR)],
			['too long', 'x'.repeat(5000), later(3 * HOUR)],
			['expired but still open', expiredOpen, later(HOUR + 24 * HOUR)],
			['used', usedLink, later(3 * HOUR)],
			['withdrawn', withdrawnLink, later(3 * HOUR)],
			['its person moved to another team', movedLink, later(3 * HOUR)]
		];
		// The same link just before its end still works, so the expiry case is the clock and nothing else.
		expect((await previewReset(db(), expiredOpen, later(HOUR + 24 * HOUR - 1), 'edge')).ok).toBe(
			true
		);
		for (const [name, token, at] of cases) {
			expect(await previewReset(db(), token, at, `p-${name}`), name).toEqual({
				ok: false,
				problem: bad
			});
			expect(
				await useResetLink(db(), token, { password: NEW, again: NEW }, at, `u-${name}`),
				name
			).toEqual({ ok: false, problems: { form: bad } });
		}
	});

	it('two uses of one link at once: exactly one wins, with one entry and ten codes', async () => {
		const t = await team();
		const token = await link(t);
		const [a, b] = await Promise.all(
			['first new password', 'second new password'].map((password, i) =>
				useResetLink(db(), token, { password, again: password }, later(2 * HOUR), `twin-${i}`)
			)
		);
		expect([a!.ok, b!.ok].sort()).toEqual([false, true]);
		const lost = [a!, b!].find((r) => !r.ok);
		expect(lost).toMatchObject({ ok: false });
		expect(
			await db().$count(
				event,
				and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_USED))
			)
		).toBe(1);
		expect(await db().$count(recoveryCode, eq(recoveryCode.accountId, t.member.id))).toBe(10);
	}, 120_000);

	it('a client that has looked up too many links is told to wait, and another client is not', async () => {
		const t = await team();
		const token = await link(t);
		const key = counterKey('lookup-client', 'busy-client');
		await db()
			.insert(attemptCounter)
			.values({
				key,
				count: LOOKUPS_PER_WINDOW,
				windowStart: later(2 * HOUR),
				lastAt: later(2 * HOUR)
			});
		const blocked = await previewReset(db(), token, later(2 * HOUR + 1000), 'busy-client');
		expect(!blocked.ok && blocked.problem).toContain('Too many tries');
		expect((await previewReset(db(), token, later(2 * HOUR + 1000), 'calm-client')).ok).toBe(true);
	});

	it('uses a link once: new password, sessions ended, codes replaced, keys withdrawn, one entry', async () => {
		const t = await team();
		const signedIn = await signIn(db(), { email: t.member.email, password: OLD }, T0, 'c-x');
		expect(signedIn.ok).toBe(true);
		const key = await createToken(db(), t.member.id, { name: 'Helper' }, T0);
		if (!key.ok) throw new Error(key.problem);
		const [oldCode] = await db()
			.select()
			.from(recoveryCode)
			.where(eq(recoveryCode.accountId, t.member.id));
		const token = await link(t);
		const preview = await previewReset(db(), token, later(2 * HOUR));
		expect(preview).toMatchObject({ ok: true, keys: [{ name: 'Helper', lastUsedAt: null }] });
		expect(JSON.stringify(preview)).not.toContain(key.token);
		expect(JSON.stringify(preview)).not.toContain(sha(key.token));

		const wrong = await useResetLink(
			db(),
			token,
			{ password: NEW, again: 'something else' },
			later(2 * HOUR)
		);
		expect(wrong.ok).toBe(false);
		expect(!wrong.ok && wrong.problems.confirm).toBeTruthy();
		const short = await useResetLink(
			db(),
			token,
			{ password: 'short', again: 'short' },
			later(2 * HOUR)
		);
		expect(!short.ok && short.problems.password).toBeTruthy();
		expect((await previewReset(db(), token, later(2 * HOUR))).ok).toBe(true);

		const done = await useResetLink(db(), token, { password: NEW, again: NEW }, later(2 * HOUR));
		if (!done.ok) throw new Error(mistakes(done.problems));
		expect(done.email).toBe(t.member.email);
		expect(done.recoveryCodes).toHaveLength(10);
		expect(await recoveryCodesLeft(db(), t.member.id)).toBe(10);
		const codes = await db()
			.select()
			.from(recoveryCode)
			.where(eq(recoveryCode.accountId, t.member.id));
		expect(codes.map((c) => c.id)).not.toContain(oldCode!.id);
		expect(await db().$count(session, eq(session.accountId, t.member.id))).toBe(0);
		expect(
			(await signIn(db(), { email: t.member.email, password: OLD }, later(3 * HOUR), 'c-y')).ok
		).toBe(false);
		expect(
			(await signIn(db(), { email: t.member.email, password: NEW }, later(3 * HOUR), 'c-z')).ok
		).toBe(true);
		expect(await createToken(db(), t.member.id, { name: 'Helper' }, later(3 * HOUR))).toMatchObject(
			{ ok: true }
		);

		const used = await db()
			.select()
			.from(event)
			.where(and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_USED)));
		expect(used).toHaveLength(1);
		expect(used[0]!.actorLabel).toBe('Member 2');
		expect(used[0]!.reason).toBe('Assistants’ keys withdrawn.');
		const everything = mistakes(
			await db().select().from(event).where(eq(event.organizationId, t.organizationId))
		);
		for (const secret of [token, sha(token), NEW, ...done.recoveryCodes])
			expect(everything).not.toContain(secret);

		// Once: the same link is now spent, and says what every bad link says.
		const again = await useResetLink(db(), token, { password: NEW, again: NEW }, later(4 * HOUR));
		expect(again).toEqual({
			ok: false,
			problems: { form: 'This link is not valid. Ask the team owner for a new one.' }
		});
		expect(await lastReset(db(), t.member.id)).toEqual({ at: later(2 * HOUR), by: 'Member 1' });
		expect(await lastReset(db(), t.owner.id)).toBeNull();
	});

	it('disconnects Google and GitHub, and stops the public links of the member’s own documents (ADR-0049 rule 3)', async () => {
		const owner = await person();
		const made = await createTeam(db(), owner.id, `Reset ${n}`, T0);
		if (!made.ok) throw new Error(made.problem);
		const roles = (await teamOverview(db(), owner.id, T0))!.roles;
		const invite = await createInvite(db(), owner.id, roles[0]!.id, T0);
		if (!invite.ok) throw new Error(invite.problem);
		// Before joining, the member had a solo document with a public link, and Google connected.
		const member = await person();
		const doc = await createDocument(
			db(),
			member.id,
			{ title: `Own ${n}`, text: '## Start\n\nCount the till.\n', departmentIds: [] },
			T0
		);
		if (!doc.ok) throw new Error(doc.problem);
		const shared = await turnOn(db(), { accountId: member.id, documentId: doc.id, now: T0 });
		if (!shared.ok) throw new Error(shared.problem);
		const who = { subject: `g-reset-${n}`, email: member.email };
		expect(await connectProvider(db(), member.id, 'google', who, T0)).toBe('connected');
		const joined = await joinWithInvite(db(), member.id, invite.token, T0);
		if (!joined.ok) throw new Error(joined.problem);

		const token = await link({ owner, member });
		const used = await useResetLink(
			db(),
			token,
			{ password: NEW, again: NEW },
			later(2 * HOUR),
			`c-${n}`
		);
		expect(used.ok).toBe(true);
		expect(await db().$count(signInLink, eq(signInLink.accountId, member.id))).toBe(0);
		expect(await findByToken(db(), shared.token)).toBeNull();
	});

	it('says nothing about keys when the account had none', async () => {
		const t = await team();
		const token = await link(t);
		expect(
			(await useResetLink(db(), token, { password: NEW, again: NEW }, later(2 * HOUR))).ok
		).toBe(true);
		const [spent] = await db()
			.select()
			.from(event)
			.where(and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_USED)));
		expect(spent!.reason).toBeNull();
	});

	it('the owner cannot make or withdraw a link for themselves, in any letter case of their own id', async () => {
		const t = await team();
		for (const id of [t.owner.id, t.owner.id.toUpperCase()]) {
			expect(await makeResetLink(db(), t.owner.id, id, later(HOUR))).toMatchObject({ ok: false });
			expect(await withdrawResetLink(db(), t.owner.id, id, later(HOUR))).toMatchObject({
				ok: false
			});
		}
		expect(await db().$count(accessReset, eq(accessReset.accountId, t.owner.id))).toBe(0);
		// A member's id in capitals is still that member.
		const made = await makeResetLink(db(), t.owner.id, t.member.id.toUpperCase(), later(HOUR));
		expect(made.ok).toBe(true);
		expect(
			await withdrawResetLink(db(), t.owner.id, t.member.id.toUpperCase(), later(2 * HOUR))
		).toEqual({ ok: true });
	});

	it('keeps the assistants’ keys when asked to', async () => {
		const t = await team();
		const key = await createToken(db(), t.member.id, { name: 'Keeper' }, T0);
		if (!key.ok) throw new Error(key.problem);
		const token = await link(t);
		const done = await useResetLink(
			db(),
			token,
			{ password: NEW, again: NEW, withdrawKeys: false },
			later(2 * HOUR)
		);
		expect(done.ok).toBe(true);
		const [spent] = await db()
			.select()
			.from(event)
			.where(and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_USED)));
		expect(spent!.reason).toBeNull();
		expect(await createToken(db(), t.member.id, { name: 'keeper' }, later(3 * HOUR))).toMatchObject(
			{ ok: false }
		);
	});

	it('does not work after 24 hours, or an hour into the code’s own limit even if the row says more', async () => {
		const t = await team();
		const token = await link(t);
		const at = later(HOUR + 24 * HOUR);
		expect(await useResetLink(db(), token, { password: NEW, again: NEW }, at)).toMatchObject({
			ok: false
		});
		// A row whose expires_at was stretched past 24 hours is still refused by made_at plus 24 hours.
		await db()
			.update(accessReset)
			.set({ expiresAt: later(100 * HOUR) })
			.where(eq(accessReset.tokenHash, sha(token)));
		expect(await useResetLink(db(), token, { password: NEW, again: NEW }, at)).toMatchObject({
			ok: false
		});
		expect(await db().$count(account, and(eq(account.id, t.member.id)))).toBe(1);
		expect((await signIn(db(), { email: t.member.email, password: OLD }, at, 'c-e')).ok).toBe(true);
	});

	it('a person who left or was removed has no link, and one made before cannot be used after', async () => {
		const t = await team();
		const token = await link(t);
		expect(await removeMember(db(), t.owner.id, t.member.id, later(2 * HOUR))).toMatchObject({
			ok: true
		});
		expect(await db().$count(accessReset, and(eq(accessReset.accountId, t.member.id)))).toBe(1);
		expect((await resetLinkFor(db(), t.owner.id, later(3 * HOUR)))!).toEqual([]);
		expect(
			await useResetLink(db(), token, { password: NEW, again: NEW }, later(3 * HOUR))
		).toMatchObject({ ok: false });
		expect(await makeResetLink(db(), t.owner.id, t.member.id, later(3 * HOUR))).toMatchObject({
			ok: false
		});
	});

	it('a link whose person moved to another team is refused even though it was never withdrawn', async () => {
		const t = await team();
		const other = await team();
		const token = await link(t);
		// A row left open by some path that did not withdraw it: the membership check at use time refuses it.
		await db().execute(
			`update kairan.membership set removed_at = now() where account_id = '${t.member.id}'`
		);
		const invite = await createInvite(db(), other.owner.id, other.roleId, T0);
		if (!invite.ok) throw new Error(invite.problem);
		expect(await joinWithInvite(db(), t.member.id, invite.token, later(2 * HOUR))).toMatchObject({
			ok: true
		});
		expect(
			await useResetLink(db(), token, { password: NEW, again: NEW }, later(3 * HOUR))
		).toMatchObject({ ok: false });
		expect((await previewReset(db(), token, later(3 * HOUR))).ok).toBe(false);
		expect(
			(await signIn(db(), { email: t.member.email, password: OLD }, later(3 * HOUR), 'c-m')).ok
		).toBe(true);
	});

	it('the restore’s link: made by nobody, recorded under Kairan, usable once', async () => {
		const t = await team();
		const token = await makeRestoreLink(db(), {
			organizationId: t.organizationId,
			accountId: t.owner.id,
			now: later(HOUR)
		});
		const [row] = await db()
			.select()
			.from(accessReset)
			.where(eq(accessReset.tokenHash, sha(token)));
		expect(row).toMatchObject({ madeBy: null, accountId: t.owner.id });
		const [entry] = await db()
			.select()
			.from(event)
			.where(and(eq(event.organizationId, t.organizationId), eq(event.type, ACCESS_RESET_MADE)))
			.orderBy(event.id);
		expect(entry).toMatchObject({ actorLabel: 'Kairan', after: 'Member 1', documentId: null });
		const record = mistakes(
			await db().select().from(event).where(eq(event.organizationId, t.organizationId))
		);
		expect(record).not.toContain(token);
		expect(record).not.toContain(sha(token));
		// The entry's own words, which a full copy carries whole.
		const words = [entry!.before, entry!.after, entry!.reason].join(' ');
		expect(words).not.toContain(token);
		expect(words).not.toContain(sha(token));
		// A second one withdraws the first, in the same write.
		const second = await makeRestoreLink(db(), {
			organizationId: t.organizationId,
			accountId: t.owner.id,
			now: later(HOUR + 1)
		});
		expect((await previewReset(db(), token, later(HOUR + 2))).ok).toBe(false);
		expect((await previewReset(db(), second, later(HOUR + 2))).ok).toBe(true);
		// Refused, with nothing written, for someone who is not a member of that team.
		const before = await db().$count(accessReset);
		await expect(
			makeRestoreLink(db(), {
				organizationId: t.organizationId,
				accountId: (await person()).id,
				now: later(HOUR)
			})
		).rejects.toThrow('not a current member');
		expect(await db().$count(accessReset)).toBe(before);

		expect(
			(await useResetLink(db(), second, { password: NEW, again: NEW }, later(2 * HOUR))).ok
		).toBe(true);
		expect(await lastReset(db(), t.owner.id)).toEqual({ at: later(2 * HOUR), by: null });
	});

	it('an account with no password yet is slowed like a wrong password and cannot sign in', async () => {
		const t = await team();
		await db().update(account).set({ passwordHash: '' }).where(eq(account.id, t.member.id));
		const started = performance.now();
		expect((await signIn(db(), { email: t.member.email, password: OLD }, T0, 'c-empty')).ok).toBe(
			false
		);
		const empty = performance.now() - started;
		const wrongStarted = performance.now();
		await signIn(db(), { email: t.owner.email, password: 'definitely wrong one' }, T0, 'c-wrong');
		const wrong = performance.now() - wrongStarted;
		expect(empty).toBeGreaterThan(wrong / 4);
	});

	it('slows a client that keeps trying bad links', async () => {
		const t = await team();
		const key = counterKey('fail-client', 'one-client');
		// The free tries, spent the way every bad link spends one.
		for (let i = 0; i < FREE_FAILURES_PER_CLIENT; i++)
			await claimTry(db(), key, FREE_FAILURES_PER_CLIENT, later(HOUR));
		const bad = await useResetLink(
			db(),
			'bad-link',
			{ password: NEW, again: NEW },
			later(HOUR + 2000),
			'one-client'
		);
		expect(bad).toMatchObject({
			ok: false,
			problems: { form: 'This link is not valid. Ask the team owner for a new one.' }
		});
		const token = await link(t);
		const blocked = await useResetLink(
			db(),
			token,
			{ password: NEW, again: NEW },
			later(HOUR),
			'one-client'
		);
		expect(!blocked.ok && blocked.problems.form).toContain('Too many');
		expect((await previewReset(db(), token, later(HOUR), 'one-client')).ok).toBe(true);
		const elsewhere = await useResetLink(
			db(),
			token,
			{ password: NEW, again: NEW },
			later(HOUR),
			'another-client'
		);
		expect(elsewhere.ok).toBe(true);
	});
});
