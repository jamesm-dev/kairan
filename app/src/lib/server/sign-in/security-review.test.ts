/**
 * ADR-0049, the pre-release security review: a way into an account is added only by the person it belongs to, and is
 * taken back whole. Connecting or a first password needs the person's password or a recent sign-in; a recovery
 * code disconnects Google and GitHub; and a verified sign-in for an email nobody showed to own takes its account
 * over, only after a confirmation, leaving nothing of the earlier holder's ways in.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	confirmItIsYou,
	createAccount,
	recoverWithCode,
	recoveryCodesLeft,
	signIn,
	signedInRecently
} from '#lib/server/accounts/index.ts';
import { makeResetLink } from '#lib/server/accounts/reset.ts';
import { createToken, keyStillWorks, listTokens } from '#lib/server/agents/tokens.ts';
import { archiveDocument, restoreDocument } from '#lib/server/documents/archive.ts';
import { openLocal } from '#lib/server/db/local.ts';
import {
	accessReset,
	account,
	event,
	membership,
	session,
	signInLink
} from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { findByToken, LINK_OFF, turnOn } from '#lib/server/links/index.ts';
import { ACCESS_RESET_WITHDRAWN } from '#lib/server/team/events.ts';
import {
	createInvite,
	createTeam,
	joinWithInvite,
	removeMember,
	teamOverview
} from '#lib/server/team/index.ts';
import {
	claimUnverified,
	connectProvider,
	createThroughProvider,
	signInThroughLink
} from './links.ts';

const T0 = new Date('2026-12-24T09:00:00Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const PHRASE = 'correct horse battery';

describe('ADR-0049 the pre-release security review', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	/** An account made with a password, as the sign-up page makes one: its email is not shown. */
	const withPassword = async () => {
		const email = `review${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: PHRASE, confirm: PHRASE },
			T0,
			`c-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return { ...made, email };
	};
	const linksOf = (accountId: string) =>
		db().select().from(signInLink).where(eq(signInLink.accountId, accountId));
	const rowOf = async (accountId: string) =>
		(await db().select().from(account).where(eq(account.id, accountId)))[0]!;

	describe('rule 1: showing it is you before a way in is added', () => {
		it('asks an account with a password for that password, and counts each wrong one as a sign-in does', async () => {
			const p = await withPassword();
			const ask = (current: string, client = `c-ask-${n}`) =>
				confirmItIsYou(db(), p.account.id, p.session.token, current, at(30), client);
			expect(await ask('')).toEqual({
				ok: false,
				field: 'current',
				problem: 'Enter your password.'
			});
			expect(await ask('not the password')).toEqual({
				ok: false,
				field: 'current',
				problem: 'That is not your password.'
			});
			expect(await ask(PHRASE)).toEqual({ ok: true });
			// A sign-in long ago is enough when the password is typed: the password is the check.
			for (let i = 0; i < 5; i++) await ask('a wrong guess');
			const slowed = await ask(PHRASE);
			expect(slowed.ok).toBe(false);
			if (!slowed.ok) {
				expect(slowed.field).toBe('form');
				expect(slowed.problem).toContain('Too many tries');
			}
		});

		it('asks an account with no password for a sign-in in the last ten minutes, of this very account', async () => {
			const made = await createThroughProvider(
				db(),
				'google',
				{ subject: `g-recent-${++n}`, email: `recent${n}@example.com` },
				T0
			);
			if (!made.ok) throw new Error('not made');
			const ask = (now: Date, token = made.session.token, accountId = made.account.id) =>
				confirmItIsYou(db(), accountId, token, '', now, `c-recent-${n}`);
			expect(await ask(at(9))).toEqual({ ok: true });
			const stale = await ask(at(11));
			expect(stale.ok).toBe(false);
			if (!stale.ok) expect(stale.problem).toContain('fresh sign-in');
			// Another account's session, however fresh, is not this account's sign-in.
			const other = await withPassword();
			expect(await signedInRecently(db(), other.session.token, made.account.id, at(1))).toBe(false);
			expect((await ask(at(1), other.session.token)).ok).toBe(false);
			expect(await signedInRecently(db(), '', made.account.id, at(1))).toBe(false);
		});

		it('refuses a deleted account', async () => {
			const p = await withPassword();
			await db().update(account).set({ deletedAt: T0 }).where(eq(account.id, p.account.id));
			expect(
				(await confirmItIsYou(db(), p.account.id, p.session.token, PHRASE, at(1), 'c-gone')).ok
			).toBe(false);
		});
	});

	describe('rule 2: a recovery code takes the account back from every other way in', () => {
		it('disconnects Google and GitHub, so a provider account someone else connected no longer signs in', async () => {
			const p = await withPassword();
			const who = { subject: `g-intruder-${n}`, email: `intruder${n}@example.com` };
			expect(await connectProvider(db(), p.account.id, 'google', who, T0)).toBe('connected');
			expect(await signInThroughLink(db(), 'google', who.subject, at(1))).not.toBeNull();
			const back = await recoverWithCode(
				db(),
				{
					email: p.email,
					code: p.recoveryCodes[0]!,
					password: 'a new long passphrase',
					confirm: 'a new long passphrase'
				},
				at(2),
				`c-recover-${n}`
			);
			expect(back.ok).toBe(true);
			expect(await linksOf(p.account.id)).toHaveLength(0);
			expect(await signInThroughLink(db(), 'google', who.subject, at(3))).toBeNull();
		});
	});

	describe('rule 4: a verified sign-in wins, after a confirmation', () => {
		it('takes the account over: the same account, every earlier way in gone, new codes, the email shown', async () => {
			const p = await withPassword();
			const team = await createTeam(db(), p.account.id, `Claimed ${n}`, T0);
			if (!team.ok) throw new Error(team.problem);
			const key = await createToken(db(), p.account.id, { name: 'Helper' }, T0);
			if (!key.ok) throw new Error('no key');
			const second = await signIn(db(), { email: p.email, password: PHRASE }, at(1), `c-two-${n}`);
			if (!second.ok) throw new Error('not signed in');
			await connectProvider(
				db(),
				p.account.id,
				'github',
				{ subject: `gh-earlier-${n}`, email: `earlier${n}@example.com` },
				T0
			);

			const real = { subject: `g-real-${n}`, email: p.email };
			const taken = await claimUnverified(db(), 'google', real, at(5));
			if (!taken.ok) throw new Error(`refused: ${taken.reason}`);
			expect(taken.account).toEqual({ id: p.account.id, email: p.email });
			expect(taken.recoveryCodes).toHaveLength(10);

			const row = await rowOf(p.account.id);
			expect(row.passwordHash).toBe('');
			expect(row.emailVerifiedAt).toEqual(at(5));
			// Only the session the claim made is left.
			expect(await db().$count(session, eq(session.accountId, p.account.id))).toBe(1);
			expect(await recoveryCodesLeft(db(), p.account.id)).toBe(10);
			expect(await linksOf(p.account.id)).toMatchObject([
				{ provider: 'google', subject: real.subject, email: p.email }
			]);
			expect(await listTokens(db(), p.account.id)).toEqual([]);
			// The earlier holder's password, recovery codes and GitHub account are no way in now.
			expect(
				(await signIn(db(), { email: p.email, password: PHRASE }, at(6), `c-old-${n}`)).ok
			).toBe(false);
			const oldCode = await recoverWithCode(
				db(),
				{
					email: p.email,
					code: p.recoveryCodes[1]!,
					password: 'a new long passphrase',
					confirm: 'a new long passphrase'
				},
				at(6),
				`c-oldcode-${n}`
			);
			expect(oldCode.ok).toBe(false);
			expect(await signInThroughLink(db(), 'github', `gh-earlier-${n}`, at(6))).toBeNull();
			expect((await signInThroughLink(db(), 'google', real.subject, at(6)))?.account.id).toBe(
				p.account.id
			);
			// Its team stays.
			expect(await db().$count(membership, eq(membership.accountId, p.account.id))).toBe(1);
		});

		it('stops the public links of the account’s own documents, each with its entry', async () => {
			const p = await withPassword();
			const doc = await createDocument(
				db(),
				p.account.id,
				{ title: `Shared ${n}`, text: '## Start\n\nCount the till.\n', departmentIds: [] },
				T0
			);
			if (!doc.ok) throw new Error(doc.problem);
			const link = await turnOn(db(), { accountId: p.account.id, documentId: doc.id, now: T0 });
			if (!link.ok) throw new Error(link.problem);
			expect(await findByToken(db(), link.token)).not.toBeNull();
			const taken = await claimUnverified(
				db(),
				'github',
				{ subject: `gh-${n}`, email: p.email },
				at(1)
			);
			expect(taken.ok).toBe(true);
			expect(await findByToken(db(), link.token)).toBeNull();
			const off = await db()
				.select()
				.from(event)
				.where(and(eq(event.documentId, doc.id), eq(event.type, LINK_OFF)));
			expect(off).toHaveLength(1);
		});

		it('withdraws an open access reset link, with an entry that says why', async () => {
			const owner = await withPassword();
			const made = await createTeam(db(), owner.account.id, `Resets ${n}`, T0);
			if (!made.ok) throw new Error(made.problem);
			const roles = (await teamOverview(db(), owner.account.id, T0))!.roles;
			const invite = await createInvite(db(), owner.account.id, roles[0]!.id, T0);
			if (!invite.ok) throw new Error(invite.problem);
			const member = await withPassword();
			const joined = await joinWithInvite(db(), member.account.id, invite.token, T0);
			if (!joined.ok) throw new Error(joined.problem);
			const reset = await makeResetLink(db(), owner.account.id, member.account.id, at(1));
			if (!reset.ok) throw new Error(reset.problem);

			const taken = await claimUnverified(
				db(),
				'google',
				{ subject: `g-member-${n}`, email: member.email },
				at(2)
			);
			expect(taken.ok).toBe(true);
			const open = and(
				eq(accessReset.accountId, member.account.id),
				isNull(accessReset.withdrawnAt)
			);
			expect(await db().$count(accessReset, open)).toBe(0);
			const entries = await db()
				.select()
				.from(event)
				.where(
					and(
						eq(event.type, ACCESS_RESET_WITHDRAWN),
						eq(event.organizationId, made.member.organizationId)
					)
				);
			expect(entries.map((e) => e.reason)).toContain('Their email was claimed through Google.');
		});

		it('is refused once the email is shown, for an email no account holds, and for a provider account linked elsewhere', async () => {
			const shown = await withPassword();
			await connectProvider(
				db(),
				shown.account.id,
				'github',
				{ subject: `gh-own-${n}`, email: shown.email },
				T0
			);
			expect(
				await claimUnverified(db(), 'google', { subject: `g-late-${n}`, email: shown.email }, at(1))
			).toEqual({ ok: false, reason: 'verified' });
			expect(
				await claimUnverified(
					db(),
					'google',
					{ subject: 'g-nobody', email: 'nobody@example.com' },
					at(1)
				)
			).toEqual({ ok: false, reason: 'gone' });
			const elsewhere = await withPassword();
			const target = await withPassword();
			await connectProvider(
				db(),
				elsewhere.account.id,
				'google',
				{ subject: `g-held-${n}`, email: 'held@example.com' },
				T0
			);
			expect(
				await claimUnverified(
					db(),
					'google',
					{ subject: `g-held-${n}`, email: target.email },
					at(1)
				)
			).toEqual({ ok: false, reason: 'taken' });
			// Nothing of the target changed.
			const row = await rowOf(target.account.id);
			expect(row.passwordHash.startsWith('scrypt$')).toBe(true);
			expect(row.emailVerifiedAt).toBeNull();
		});

		it('lets only one of two claims at once win', async () => {
			const p = await withPassword();
			const results = await Promise.all([
				claimUnverified(db(), 'google', { subject: `g-race-a-${n}`, email: p.email }, at(1)),
				claimUnverified(db(), 'github', { subject: `gh-race-b-${n}`, email: p.email }, at(1))
			]);
			expect(results.filter((r) => r.ok)).toHaveLength(1);
			expect(await linksOf(p.account.id)).toHaveLength(1);
			expect(await recoveryCodesLeft(db(), p.account.id)).toBe(10);
		});
	});

	/** A team, its owner, and a member who joined by invite. */
	const teamWithMember = async () => {
		const owner = await withPassword();
		const made = await createTeam(db(), owner.account.id, `Team ${n}`, T0);
		if (!made.ok) throw new Error(made.problem);
		const join = async () => {
			const roles = (await teamOverview(db(), owner.account.id, T0))!.roles;
			const invite = await createInvite(db(), owner.account.id, roles[0]!.id, T0);
			if (!invite.ok) throw new Error(invite.problem);
			return invite.token;
		};
		const member = await withPassword();
		const joined = await joinWithInvite(db(), member.account.id, await join(), T0);
		if (!joined.ok) throw new Error(joined.problem);
		return { owner, member, join };
	};

	describe('rule 6: leaving a team withdraws the person’s assistants’ keys', () => {
		it('a key made in one team never works again, even once its person joins another', async () => {
			const first = await teamWithMember();
			const key = await createToken(db(), first.member.account.id, { name: 'Helper' }, T0);
			if (!key.ok) throw new Error('no key');
			expect(await keyStillWorks(db(), key.id)).toBe(true);
			expect(
				await removeMember(db(), first.owner.account.id, first.member.account.id, at(1))
			).toEqual({ ok: true });
			expect(await listTokens(db(), first.member.account.id)).toEqual([]);
			const second = await teamWithMember();
			const joined = await joinWithInvite(
				db(),
				first.member.account.id,
				await second.join(),
				at(2)
			);
			expect(joined.ok).toBe(true);
			expect(await keyStillWorks(db(), key.id)).toBe(false);
		});
	});

	describe('rule 7: archiving a solo document stops its public link', () => {
		it('stops it with its entry, and bringing the document back does not open it again', async () => {
			const p = await withPassword();
			const doc = await createDocument(
				db(),
				p.account.id,
				{ title: `Archived ${n}`, text: '## Start\n\nCount the till.\n', departmentIds: [] },
				T0
			);
			if (!doc.ok) throw new Error(doc.problem);
			const link = await turnOn(db(), { accountId: p.account.id, documentId: doc.id, now: T0 });
			if (!link.ok) throw new Error(link.problem);
			expect(await archiveDocument(db(), p.account.id, doc.id, {}, at(1))).toEqual({ ok: true });
			expect(await restoreDocument(db(), p.account.id, doc.id, {}, at(2))).toEqual({ ok: true });
			expect(await findByToken(db(), link.token)).toBeNull();
			const off = await db()
				.select()
				.from(event)
				.where(and(eq(event.documentId, doc.id), eq(event.type, LINK_OFF)));
			expect(off.map((e) => e.reason)).toEqual(['The document was archived.']);
			// A document with no link archives with one entry, as before.
			const plain = await createDocument(
				db(),
				p.account.id,
				{ title: `Plain ${n}`, text: '## Start\n\nCount.\n', departmentIds: [] },
				T0
			);
			if (!plain.ok) throw new Error(plain.problem);
			const before = await db().$count(event, eq(event.documentId, plain.id));
			expect(await archiveDocument(db(), p.account.id, plain.id, {}, at(1))).toEqual({ ok: true });
			expect(await db().$count(event, eq(event.documentId, plain.id))).toBe(before + 1);
		});
	});
});
