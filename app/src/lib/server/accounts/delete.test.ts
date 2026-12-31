import { createHash } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDocumentPlacement, shareDocument } from '#lib/server/access/manage.ts';
import { actingThrough } from '#lib/server/agents/acting.ts';
import { authenticate, createToken, listTokens } from '#lib/server/agents/tokens.ts';
import { openLocal } from '#lib/server/db/local.ts';
import {
	account,
	document,
	documentShare,
	draft,
	emailOutbox,
	event,
	invite,
	membership,
	newDraft,
	notice,
	noticeSetting,
	organization,
	recoveryCode,
	reminderSent,
	session,
	submission,
	submissionStep,
	teamKey
} from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { createDocument, openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { advanceDocument } from '#lib/server/rounds/index.ts';
import {
	createDepartment,
	createInvite,
	createTeam,
	joinWithInvite,
	memberOf,
	removeMember,
	teamOverview
} from '#lib/server/team/index.ts';
import { lockFrom, setTeamKey } from '#lib/server/team/key.ts';
import { deleteAccount, deletedEmail } from './delete.ts';
import { changePassword, createAccount, readSession, signIn } from './index.ts';

const T0 = new Date('2026-12-17T09:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
const PASSWORD = 'correct horse battery';
const TOO_MANY: string = expect.stringContaining('Too many tries') as string;

describe('TSK-0055CE deleting one’s own account', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const person = async () => {
		const email = `leaver${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: PASSWORD, confirm: PASSWORD },
			T0,
			`c-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return { id: made.account.id, email, token: made.session.token };
	};
	/** A team with an owner and one member, a document, and a few things of the member's own. */
	const team = async () => {
		const owner = await person();
		const made = await createTeam(db(), owner.id, `Team ${n}`, T0);
		if (!made.ok) throw new Error(made.problem);
		const { organizationId } = made.member;
		const roles = (await teamOverview(db(), owner.id, T0))!.roles;
		const editor = roles.find((r) => r.name === 'Editor')!.id;
		const member = await person();
		const link = await createInvite(db(), owner.id, editor, T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), member.id, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		const [doc] = await db()
			.insert(document)
			.values({ title: `Doc ${n}`, organizationId, createdAt: T0 })
			.returning();
		return { owner, member, organizationId, editor, documentId: doc!.id };
	};
	const events = (organizationId: string) =>
		db().select().from(event).where(eq(event.organizationId, organizationId)).orderBy(event.id);
	const gone = (accountId: string) =>
		Promise.all([
			db().$count(session, eq(session.accountId, accountId)),
			db().$count(recoveryCode, eq(recoveryCode.accountId, accountId)),
			db().$count(draft, eq(draft.accountId, accountId)),
			db().$count(newDraft, eq(newDraft.accountId, accountId)),
			db().$count(documentShare, eq(documentShare.accountId, accountId)),
			db().$count(
				membership,
				and(eq(membership.accountId, accountId), isNull(membership.removedAt))
			)
		]);

	it('needs the password, and counts wrong ones as wrong sign-ins', async () => {
		const me = await person();
		const del = (password: string, at = T0) =>
			deleteAccount(db(), me.id, { password }, at, 'c-delete');
		expect(await del('')).toEqual({ ok: false, problems: { current: 'Enter your password.' } });
		for (let i = 0; i < 5; i++) {
			expect(await del('not it at all')).toEqual({
				ok: false,
				problems: { current: 'That is not your password.' }
			});
		}
		expect(await del(PASSWORD)).toMatchObject({ ok: false, problems: { form: TOO_MANY } });
		expect(await signIn(db(), { email: me.email, password: PASSWORD }, T0, 'c-x')).toMatchObject({
			problems: { form: TOO_MANY }
		});
		// Nothing was deleted on the way.
		expect(await readSession(db(), me.token, T0)).not.toBeNull();
		expect(await del(PASSWORD, later(10_000))).toEqual({ ok: true });
	}, 60_000);

	it('a member: everything of theirs goes, what they wrote stays under their label', async () => {
		const t = await team();
		const { member } = t;
		// A share needs a document kept to a department the member is not in.
		const roles = (await teamOverview(db(), t.owner.id, T0))!.roles;
		const viewer = roles.find((r) => r.name === 'Viewer')!.id;
		const dept = await createDepartment(db(), t.owner.id, { name: 'Ops', roleId: viewer }, T0);
		if (!dept.ok) throw new Error(dept.problem);
		await setDocumentPlacement(
			db(),
			t.owner.id,
			t.documentId,
			{ departmentIds: [dept.departmentId], confirmed: true },
			T0
		);
		expect(
			await shareDocument(
				db(),
				t.owner.id,
				t.documentId,
				{ accountId: member.id, roleId: t.editor },
				T0
			)
		).toEqual({ ok: true });
		await db().insert(draft).values({
			documentId: t.documentId,
			accountId: member.id,
			baseVersion: 1,
			text: 'My private draft',
			savedAt: T0
		});
		await db().insert(newDraft).values({
			accountId: member.id,
			organizationId: t.organizationId,
			title: 'Half a document',
			text: 'Not yet',
			createdAt: T0,
			savedAt: T0
		});
		const label = (await memberOf(db(), member.id))!.label;
		const before = (await events(t.organizationId)).length;

		expect(
			await deleteAccount(db(), member.id, { password: PASSWORD }, later(1000), 'c-m')
		).toEqual({ ok: true });
		expect(await gone(member.id)).toEqual([0, 0, 0, 0, 0, 0]);
		expect(await readSession(db(), member.token, later(1000))).toBeNull();
		const [row] = await db().select().from(account).where(eq(account.id, member.id));
		expect(row).toMatchObject({
			email: deletedEmail(member.id),
			passwordHash: '',
			deletedAt: later(1000)
		});
		expect(await signIn(db(), { email: member.email, password: PASSWORD }, T0, 'c-m2')).toEqual({
			ok: false,
			problems: { form: "That email and password don't match." }
		});

		// The record: they left, by their label, and the share they held was withdrawn. No address.
		const log = (await events(t.organizationId)).slice(before);
		expect(log.map((e) => [e.type, e.actorLabel, e.before])).toEqual([
			['member.left', label, label],
			['document.unshared', label, `${label}: Editor`]
		]);
		expect(log[0]!.reason).toBe('Deleted their account.');
		expect(JSON.stringify(log)).not.toContain('@');

		// The team carries on without them; the email is free to start again, as a new person.
		expect((await teamOverview(db(), t.owner.id, T0))!.members.map((m) => m.accountId)).toEqual([
			t.owner.id
		]);
		const again = await createAccount(
			db(),
			{ email: member.email, password: PASSWORD, confirm: PASSWORD },
			later(2000),
			'c-again'
		);
		expect(again.ok && again.account.id).not.toBe(member.id);
		expect(again.ok).toBe(true);
		// Once deleted, nothing more can be done with it.
		expect(
			await deleteAccount(db(), member.id, { password: PASSWORD }, later(3000), 'c-m')
		).toEqual({ ok: false, problems: { form: 'Sign in again to delete your account.' } });
	});

	it('what a member wrote stays in the document, and its history names them by their label', async () => {
		const t = await team();
		const label = (await memberOf(db(), t.member.id))!.label;
		const made = await createDocument(
			db(),
			t.owner.id,
			{ title: `Closing up ${n}`, text: '1. Turn off the lights.\n', departmentIds: [] },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		const editing = (await openEditor(db(), t.member.id, made.id))!;
		const written = `${editing.official}2. Lock the back door.\n`;
		const base = editing.document.version;
		expect(
			await saveDraft(db(), t.member.id, made.id, { text: written, baseVersion: base }, later(500))
		).toEqual({ ok: true });
		const savedAt = later(500).toISOString();
		expect(
			await submitDraft(
				db(),
				t.member.id,
				made.id,
				{ reason: 'Nobody checked the back door', baseVersion: base, savedAt },
				later(500)
			)
		).toEqual({ ok: true, version: base + 1 });
		const latest = async () => (await documentHistory(db(), t.owner.id, made.id))!.entries[0]!;
		// While they are in the team, the team owner sees them by their email.
		expect(await latest()).toMatchObject({
			who: t.member.email,
			reason: 'Nobody checked the back door'
		});

		expect(
			await deleteAccount(db(), t.member.id, { password: PASSWORD }, later(1000), 'c-w')
		).toEqual({ ok: true });
		// Their step is still the official text, and the history keeps their change under their label.
		expect((await openEditor(db(), t.owner.id, made.id))!.official).toBe(written);
		const kept = await latest();
		expect(kept).toMatchObject({ who: label, reason: 'Nobody checked the back door' });
		expect(JSON.stringify(kept.steps)).toContain('Lock the back door.');
		expect(JSON.stringify(await documentHistory(db(), t.owner.id, made.id))).not.toContain(
			t.member.email
		);
	});

	it('a team owner waits while others are in the team, then may go, taking the invite links and the key with them', async () => {
		const t = await team();
		const refused = await deleteAccount(db(), t.owner.id, { password: PASSWORD }, T0, 'c-o');
		expect(refused).toEqual({
			ok: false,
			problems: {
				form: expect.stringContaining(
					'others are in it. Remove them on the Team page first'
				) as string
			}
		});
		expect(await readSession(db(), t.owner.token, T0)).not.toBeNull();

		expect(await removeMember(db(), t.owner.id, t.member.id, T0)).toEqual({ ok: true });
		const open = await createInvite(db(), t.owner.id, t.editor, T0);
		if (!open.ok) throw new Error(open.problem);
		const lock = lockFrom('a test secret that is long enough to lock with');
		const key = ['sk', 'ant', 'api03', 'x'.repeat(44)].join('-');
		expect(await setTeamKey(db(), t.owner.id, { provider: 'anthropic', key }, lock, T0)).toEqual({
			ok: true
		});
		const before = (await events(t.organizationId)).length;
		expect(
			await deleteAccount(db(), t.owner.id, { password: PASSWORD }, later(1000), 'c-o')
		).toEqual({ ok: true });
		expect(await gone(t.owner.id)).toEqual([0, 0, 0, 0, 0, 0]);
		const log = (await events(t.organizationId)).slice(before);
		expect(log.map((e) => e.type)).toEqual([
			'member.left',
			'invite.withdrawn',
			'invite.withdrawn',
			'key.removed'
		]);
		// The key they paid for goes with them: nobody is left to answer for it. The record says whose.
		expect(log.at(-1)).toMatchObject({ before: 'anthropic', after: null });
		expect(await db().$count(teamKey, eq(teamKey.organizationId, t.organizationId))).toBe(0);
		expect(
			await db().$count(
				invite,
				and(eq(invite.organizationId, t.organizationId), isNull(invite.withdrawnAt))
			)
		).toBe(0);
		// Nobody can join the team it left behind.
		const stranger = await person();
		expect((await joinWithInvite(db(), stranger.id, open.token, later(2000))).ok).toBe(false);
	});

	it('two requests at once delete once, and the record says so once', async () => {
		const t = await team();
		const label = (await memberOf(db(), t.member.id))!.label;
		const before = (await events(t.organizationId)).length;
		const both = await Promise.all(
			['c-a', 'c-b'].map((client) =>
				deleteAccount(db(), t.member.id, { password: PASSWORD }, later(1000), client)
			)
		);
		expect(both).toContainEqual({ ok: true });
		expect(both).toContainEqual({
			ok: false,
			problems: { form: 'Sign in again to delete your account.' }
		});
		const log = (await events(t.organizationId)).slice(before);
		expect(log.map((e) => [e.type, e.actorLabel])).toEqual([['member.left', label]]);
	});

	it('a deleted account stays shut: no late session, no new password, no team', async () => {
		const t = await team();
		expect(
			await deleteAccount(db(), t.member.id, { password: PASSWORD }, later(1000), 'c-s')
		).toEqual({ ok: true });
		// A sign-in that was checking the password while the account went still writes its session.
		const token = 'a-late-token';
		await db()
			.insert(session)
			.values({
				id: createHash('sha256').update(token).digest('hex'),
				accountId: t.member.id,
				createdAt: later(2000),
				expiresAt: later(30 * 24 * 60 * 60 * 1000)
			});
		expect(await readSession(db(), token, later(3000))).toBeNull();
		expect(
			await changePassword(
				db(),
				t.member.id,
				token,
				{ current: PASSWORD, password: 'a brand new password', confirm: 'a brand new password' },
				later(3000),
				'c-s'
			)
		).toEqual({ ok: false, problems: { form: 'Sign in again to change your password.' } });
		const link = await createInvite(db(), t.owner.id, t.editor, later(3000));
		if (!link.ok) throw new Error(link.problem);
		expect(await joinWithInvite(db(), t.member.id, link.token, later(3000))).toEqual({
			ok: false,
			problem: 'Sign in first.'
		});
		const [row] = await db().select().from(account).where(eq(account.id, t.member.id));
		expect(row!.passwordHash).toBe('');
	});

	it('a key saved while its owner is deleted does not outlast them', async () => {
		const t = await team();
		expect(await removeMember(db(), t.owner.id, t.member.id, T0)).toEqual({ ok: true });
		const lock = lockFrom('a test secret that is long enough to lock with');
		const key = ['sk', 'ant', 'api03', 'y'.repeat(44)].join('-');
		const before = (await events(t.organizationId)).length;
		await Promise.all([
			deleteAccount(db(), t.owner.id, { password: PASSWORD }, later(1000), 'c-k'),
			setTeamKey(db(), t.owner.id, { provider: 'anthropic', key }, lock, later(1000))
		]);
		expect(await db().$count(teamKey, eq(teamKey.organizationId, t.organizationId))).toBe(0);
		// Whichever came first, the record never has a key added after the owner left.
		const types = (await events(t.organizationId)).slice(before).map((e) => e.type);
		expect(types).toContain('member.left');
		expect(types.slice(types.indexOf('member.left'))).not.toContain('key.added');
	});

	/** A gated document of the owner's, and a change of the member's waiting on it. */
	const waitingChange = async (t: Awaited<ReturnType<typeof team>>) => {
		await db()
			.update(organization)
			.set({ gated: true })
			.where(eq(organization.id, t.organizationId));
		const made = await createDocument(
			db(),
			t.owner.id,
			{ title: `Opening up ${n}`, text: '1. Turn on the lights.\n', departmentIds: [] },
			T0
		);
		if (!made.ok) throw new Error(made.problem);
		const text = '1. Turn on the lights.\n2. Unlock the till.\n';
		await saveDraft(db(), t.member.id, made.id, { text, baseVersion: 1 }, later(500));
		const savedAt = later(500).toISOString();
		const reason = 'The till stayed locked';
		expect(
			await submitDraft(db(), t.member.id, made.id, { reason, baseVersion: 1, savedAt }, later(500))
		).toMatchObject({ ok: true, waiting: true });
		const change = async () =>
			(await db().select().from(submission).where(eq(submission.documentId, made.id)))[0]!;
		return { documentId: made.id, text, change };
	};

	it('TSK-2DAB7D a change of theirs still waiting goes back as they leave, and goes with the account', async () => {
		const t = await team();
		const label = (await memberOf(db(), t.member.id))!.label;
		const w = await waitingChange(t);
		expect(
			await deleteAccount(db(), t.member.id, { password: PASSWORD }, later(1000), 'c-b')
		).toEqual({ ok: true });
		const c = await w.change();
		expect(c).toMatchObject({
			status: 'back',
			backWhy: 'left',
			settledAt: later(1000),
			text: null,
			handledAt: later(1000)
		});
		expect(await db().$count(submissionStep, eq(submissionStep.submissionId, c.id))).toBe(0);
		const log = await db().select().from(event).where(eq(event.submissionId, c.id));
		expect(log.find((e) => e.type === 'change.back')).toMatchObject({
			actorLabel: label,
			after: 'left',
			reason: 'The till stayed locked'
		});
		// It never becomes official, however long anyone waits.
		await advanceDocument(db(), w.documentId, later(200 * 3_600_000));
		expect((await openEditor(db(), t.owner.id, w.documentId))!.official).toBe(
			'1. Turn on the lights.\n'
		);
	});

	it('TSK-2DAB7D someone removed keeps theirs as one that went back, until their account goes', async () => {
		const t = await team();
		const w = await waitingChange(t);
		expect(await removeMember(db(), t.owner.id, t.member.id, later(1000))).toEqual({ ok: true });
		expect(await w.change()).toMatchObject({
			status: 'back',
			backWhy: 'left',
			text: w.text,
			handledAt: null
		});
		expect(
			await deleteAccount(db(), t.member.id, { password: PASSWORD }, later(2000), 'c-r')
		).toEqual({ ok: true });
		expect(await w.change()).toMatchObject({ text: null, handledAt: later(2000) });
	});

	it('someone in no team is only emptied, with nothing to record', async () => {
		const t = await team();
		expect(await removeMember(db(), t.owner.id, t.member.id, T0)).toEqual({ ok: true });
		const before = await db().$count(event);
		expect(
			await deleteAccount(db(), t.member.id, { password: PASSWORD }, later(1000), 'c-n')
		).toEqual({ ok: true });
		expect(await db().$count(event)).toBe(before);
		const [row] = await db().select().from(account).where(eq(account.id, t.member.id));
		expect(row!.deletedAt).toEqual(later(1000));
	});

	it('TSK-8E969D deleting the account withdraws its keys and removes its notices, settings, reminders and kept emails', async () => {
		const t = await team();
		const me = t.member;
		const key = await createToken(db(), me.id, { name: 'Helper' }, T0);
		if (!key.ok) throw new Error(key.problem);
		expect((await authenticate(db(), `Bearer ${key.token}`, 'c-k', T0)).ok).toBe(true);
		const [anEvent] = await db().select().from(event).limit(1);
		await db().insert(notice).values({
			accountId: me.id,
			documentId: t.documentId,
			organizationId: t.organizationId,
			eventId: anEvent!.id,
			kind: 'update',
			needsYou: false,
			at: T0
		});
		await db().insert(noticeSetting).values({ accountId: me.id, kind: 'update' });
		await db()
			.insert(reminderSent)
			.values({ accountId: me.id, documentId: t.documentId, deadline: T0, sentAt: T0 });
		await db()
			.insert(emailOutbox)
			.values({ toAddress: me.email, subject: 's', body: 'b', link: 'l', createdAt: T0 });
		expect(await deleteAccount(db(), me.id, { password: PASSWORD }, later(1000), 'c-d')).toEqual({
			ok: true
		});
		expect(await listTokens(db(), me.id)).toEqual([]);
		expect(await authenticate(db(), `Bearer ${key.token}`, 'c-k', later(2000))).toMatchObject({
			ok: false,
			status: 401
		});
		expect(await db().$count(notice, eq(notice.accountId, me.id))).toBe(0);
		expect(await db().$count(noticeSetting, eq(noticeSetting.accountId, me.id))).toBe(0);
		expect(await db().$count(reminderSent, eq(reminderSent.accountId, me.id))).toBe(0);
		expect(await db().$count(emailOutbox, eq(emailOutbox.toAddress, me.email))).toBe(0);
	});

	it('TSK-6A5C61 no key reaches it: deleting an account is refused inside an agent\u2019s request, and nothing changes', async () => {
		const t = await team();
		const acting = {
			accountId: t.member.id,
			organizationId: t.organizationId,
			label: 'Member 2',
			tokenId: 't',
			tokenName: 'Helper'
		};
		const before = await db().$count(event);
		const refused = await actingThrough(acting, () =>
			deleteAccount(db(), t.member.id, { password: PASSWORD }, later(1000), 'c-a')
		);
		expect(refused).toMatchObject({ ok: false });
		expect(await db().$count(event)).toBe(before);
		const [row] = await db().select().from(account).where(eq(account.id, t.member.id));
		expect(row!.deletedAt).toBeNull();
	});
});
