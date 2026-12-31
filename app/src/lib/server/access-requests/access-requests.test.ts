/** TSK-25FB86, TSK-50F90E, TSK-8FA1B2 (ADR-0044): requests for access, the site admin, and the approval link. */
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { counterKey } from '#lib/server/accounts/slowdown.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { accessRequest, account, attemptCounter, event } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { createInvite, createTeam, joinWithInvite, memberOf } from '#lib/server/team/index.ts';
import { isSiteAdmin, setSiteAdmin, siteAdminCommand } from './admin.ts';
import {
	approveRequest,
	askForAccess,
	declineRequest,
	listRequests,
	makeNewLink,
	previewLink,
	useLink
} from './index.ts';
import { KEEP_DAYS, removeOldRequests } from './retention.ts';

const T0 = new Date('2026-12-21T09:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const later = (ms: number) => new Date(T0.getTime() + ms);
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const PASSWORD = 'a long enough phrase';

describe('TSK-25FB86 TSK-50F90E TSK-8FA1B2 requests for access', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const person = async (email = `p${++n}@example.test`) => {
		const made = await createAccount(
			db(),
			{ email, password: PASSWORD, confirm: PASSWORD },
			T0,
			`c${n}`
		);
		if (!made.ok) throw new Error('no account');
		return { id: made.account.id, email };
	};
	const admin = async () => {
		const a = await person();
		await setSiteAdmin(db(), a.email, true);
		return a;
	};
	const ask = (email: string, role = 'Lead', teamName = 'Acme', client = `k${++n}`, at = T0) =>
		askForAccess(db(), { email, role, teamName }, at, client);
	const rowOf = async (email: string) =>
		(await db().select().from(accessRequest).where(eq(accessRequest.email, email)))[0]!;

	it('keeps the email as accounts do, requires role and team name, and limits their length', async () => {
		expect((await ask('  Mixed@Example.TEST ', ' Head  of\nsales ', ' Big   Co ')).ok).toBe(true);
		const row = await rowOf('mixed@example.test');
		expect([row.role, row.teamName]).toEqual(['Head of sales', 'Big Co']);
		const bad = await askForAccess(
			db(),
			{ email: 'nope', role: '', teamName: 'x'.repeat(101) },
			T0,
			'z'
		);
		expect(bad).toMatchObject({ ok: false });
		if (!bad.ok) expect(Object.keys(bad.problems).sort()).toEqual(['email', 'role', 'teamName']);
	});

	it('has one waiting request per address: asking again updates it and marks the change', async () => {
		const email = 'again@example.test';
		await ask(email, 'Lead', 'Acme');
		await ask(email, 'Lead', 'Acme', 'k-same', later(1000));
		expect((await rowOf(email)).changedAt).toBeNull();
		await ask(email, 'CEO', 'Acme Two', 'k-other', later(2000));
		const rows = await db().select().from(accessRequest).where(eq(accessRequest.email, email));
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ role: 'CEO', teamName: 'Acme Two', askedAt: T0 });
		expect(rows[0]!.changedAt).toEqual(later(2000));
	});

	it('answers a taken address and a new one alike', async () => {
		const taken = await person();
		expect(await ask(taken.email)).toEqual(await ask('brand-new-1@example.test'));
	});

	it('slows a client that asks too often, by the same counters kind as sign-in', async () => {
		let last: Awaited<ReturnType<typeof ask>> = { ok: true };
		for (let i = 0; i < 9; i++) last = await ask(`flood${i}@example.test`, 'r', 't', 'one-client');
		expect(last.ok).toBe(false);
		expect(!last.ok && last.problems.form).toMatch(/^Too many/);
		const [counter] = await db()
			.select()
			.from(attemptCounter)
			.where(eq(attemptCounter.key, counterKey('ask-client', 'one-client')));
		expect(counter).toBeTruthy();
	});

	it('lets the caller give a client more free asks, as a computer does', async () => {
		for (let i = 0; i < 9; i++) {
			const one = await askForAccess(
				db(),
				{ email: `roomy${i}@example.test`, role: 'r', teamName: 't' },
				T0,
				'roomy-client',
				20
			);
			expect(one.ok).toBe(true);
		}
	});

	it('shows requests only to a site admin, oldest first, and a decline to the next ask', async () => {
		const a = await admin();
		const plain = await person();
		expect(await listRequests(db(), plain.id, T0)).toBeNull();
		expect(await isSiteAdmin(db(), plain.id)).toBe(false);
		const first = 'old-one@example.test';
		const second = 'new-one@example.test';
		await ask(second, 'r', 't', 'a1', later(5000));
		await ask(first, 'r', 't', 'a2', later(1000));
		const lists = (await listRequests(db(), a.id, T0))!;
		const order = lists.waiting.map((r) => r.email).filter((e) => [first, second].includes(e));
		expect(order).toEqual([first, second]);
		const id = lists.waiting.find((r) => r.email === first)!.id;
		expect(await declineRequest(db(), plain.id, id, later(9000))).toMatchObject({ ok: false });
		expect(await declineRequest(db(), a.id, id, later(9000))).toEqual({ ok: true });
		const declined = await rowOf(first);
		expect(declined).toMatchObject({ status: 'declined', decidedBy: a.id });
		expect(declined.decidedAt).toEqual(later(9000));
		await ask(first, 'r2', 't2', 'a3', later(10000));
		const again = (await listRequests(db(), a.id, T0))!.waiting.find((r) => r.email === first)!;
		expect(again.earlierDeclineAt).toEqual(later(9000));
		expect(await declineRequest(db(), a.id, id, later(9000))).toMatchObject({ ok: false });
	});

	it('approves only what the admin read: a request asked again with other words since is refused (ADR-0049 rule 10)', async () => {
		const a = await admin();
		const email = 'changed-since@example.test';
		await ask(email, 'Lead', 'First Co');
		const id = (await rowOf(email)).id;
		const read = { role: 'Lead', teamName: 'First Co' };
		// Asked again while the admin reads the page.
		await ask(email, 'Lead', 'Other Co');
		expect(await approveRequest(db(), a.id, id, T0, read)).toEqual({
			ok: false,
			problem: 'This request changed since you read it. Read it again, then decide.'
		});
		expect((await rowOf(email)).status).toBe('waiting');
		const made = await approveRequest(db(), a.id, id, T0, { role: 'Lead', teamName: 'Other Co' });
		expect(made.ok).toBe(true);
	});

	it('approves with a one-time link kept only as a hash, open 7 days', async () => {
		const a = await admin();
		const email = 'approve@example.test';
		await ask(email, 'Lead', 'Approved Co');
		const id = (await rowOf(email)).id;
		const made = await approveRequest(db(), a.id, id, T0);
		if (!made.ok) throw new Error('not approved');
		const row = await rowOf(email);
		expect(row).toMatchObject({ status: 'approved', decidedBy: a.id, linkHash: sha(made.token) });
		expect(JSON.stringify(row)).not.toContain(made.token);
		expect(row.linkExpiresAt).toEqual(later(7 * DAY));
		expect(made.token).toMatch(/^[\w-]{43}$/);
		expect((await approveRequest(db(), a.id, id, T0)).ok).toBe(false);
		const fresh = await makeNewLink(db(), a.id, id, later(DAY));
		if (!fresh.ok) throw new Error('no new link');
		expect(await previewLink(db(), made.token, later(DAY), 'p1')).toMatchObject({ ok: false });
		expect(await previewLink(db(), fresh.token, later(DAY), 'p2')).toMatchObject({
			ok: true,
			email,
			teamName: 'Approved Co'
		});
		// A waiting request has no link to make.
		await ask('waiting-x@example.test');
		const wid = (await rowOf('waiting-x@example.test')).id;
		expect((await makeNewLink(db(), a.id, wid, T0)).ok).toBe(false);
	});

	it('starts the team with the right name and owner, once, and gives expired, used and unknown the same answer', async () => {
		const a = await admin();
		const me = await person();
		await ask(me.email, 'Lead', 'Fresh  Team');
		const id = (await rowOf(me.email)).id;
		const made = await approveRequest(db(), a.id, id, T0);
		if (!made.ok) throw new Error('not approved');
		const started = await useLink(db(), made.token, me.id, later(1000), 'u1');
		expect(started).toEqual({ ok: true, teamName: 'Fresh Team' });
		const member = await memberOf(db(), me.id);
		expect(member).toMatchObject({ teamName: 'Fresh Team', isOwner: true });
		const row = await rowOf(me.email);
		expect(row.usedAt).toEqual(later(1000));
		expect(row.organizationId).toBe(member!.organizationId);
		const [first] = await db()
			.select({ type: event.type, reason: event.reason, after: event.after })
			.from(event)
			.where(eq(event.organizationId, member!.organizationId));
		expect(first).toMatchObject({ type: 'team.created', after: 'Fresh Team' });
		expect(first!.reason).toContain(id);
		const used = await useLink(db(), made.token, me.id, later(2000), 'u2');
		const unknown = await useLink(db(), 'nothing-like-a-token', me.id, later(2000), 'u3');
		expect(used).toMatchObject({ ok: false });
		expect(unknown).toEqual(used);

		const other = await person();
		await ask(other.email);
		const old = await approveRequest(db(), a.id, (await rowOf(other.email)).id, T0);
		if (!old.ok) throw new Error('not approved');
		expect(await useLink(db(), old.token, other.id, later(7 * DAY), 'u4')).toEqual(used);
		expect(await memberOf(db(), other.id)).toBeNull();
	});

	it('refuses a different signed-in address, and an account already in a team, without using the link', async () => {
		const a = await admin();
		const me = await person();
		const stranger = await person();
		await ask(me.email);
		const made = await approveRequest(db(), a.id, (await rowOf(me.email)).id, T0);
		if (!made.ok) throw new Error('not approved');
		const wrong = await useLink(db(), made.token, stranger.id, T0, 'w1');
		expect(!wrong.ok && wrong.problem).toContain('another email');
		expect((await rowOf(me.email)).usedAt).toBeNull();
		const owner = await person();
		await createTeam(db(), owner.id, 'Someone’s', T0);
		const invite = await createInvite(db(), owner.id, (await rolesOf(owner.id))!, T0);
		if (!invite.ok) throw new Error('no invite');
		await joinWithInvite(db(), me.id, invite.token, T0);
		const inTeam = await useLink(db(), made.token, me.id, T0, 'w2');
		expect(!inTeam.ok && inTeam.problem).toContain('Leave that team');
		expect((await rowOf(me.email)).usedAt).toBeNull();
	});

	async function rolesOf(ownerId: string) {
		const { teamOverview } = await import('#lib/server/team/index.ts');
		return (await teamOverview(db(), ownerId, T0))!.roles.find((r) => r.name === 'Viewer')?.id;
	}

	it('lets only one of two uses at the same moment start a team', async () => {
		const a = await admin();
		const me = await person();
		await ask(me.email, 'Lead', 'Race Team');
		const made = await approveRequest(db(), a.id, (await rowOf(me.email)).id, T0);
		if (!made.ok) throw new Error('not approved');
		const results = await Promise.all([
			useLink(db(), made.token, me.id, T0, 'r1'),
			useLink(db(), made.token, me.id, T0, 'r2')
		]);
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(await db().$count(accessRequest, eq(accessRequest.email, me.email))).toBe(1);
		expect((await memberOf(db(), me.id))?.teamName).toBe('Race Team');
	});

	it('removes requests 180 days after a decline, a use or an ended link, and keeps the rest', async () => {
		const a = await admin();
		const keepers: string[] = [];
		const goers: string[] = [];
		const declined = 'ret-declined@example.test';
		const waiting = 'ret-waiting@example.test';
		const expired = 'ret-expired@example.test';
		const open = 'ret-open@example.test';
		const usedOne = await person();
		for (const e of [declined, waiting, expired, open, usedOne.email]) await ask(e);
		await declineRequest(db(), a.id, (await rowOf(declined)).id, T0);
		await approveRequest(db(), a.id, (await rowOf(expired)).id, T0);
		await approveRequest(db(), a.id, (await rowOf(open)).id, later(100 * DAY));
		const link = await approveRequest(db(), a.id, (await rowOf(usedOne.email)).id, T0);
		if (!link.ok) throw new Error('not approved');
		expect((await useLink(db(), link.token, usedOne.id, later(DAY), 'ret')).ok).toBe(true);
		goers.push(declined, expired, usedOne.email);
		keepers.push(waiting, open);
		// Just before the time is up nothing goes; just after, the right ones do.
		const early = later(KEEP_DAYS * DAY - 1000);
		await removeOldRequests(db(), early);
		expect(await db().$count(accessRequest, eq(accessRequest.email, usedOne.email))).toBe(1);
		expect(await db().$count(accessRequest, eq(accessRequest.email, declined))).toBe(1);
		const gone = await removeOldRequests(db(), later(8 * DAY + KEEP_DAYS * DAY));
		expect(gone).toBeGreaterThanOrEqual(2);
		for (const e of goers)
			expect(await db().$count(accessRequest, eq(accessRequest.email, e))).toBe(0);
		for (const e of keepers)
			expect(await db().$count(accessRequest, eq(accessRequest.email, e))).toBe(1);
	});
});

describe('TSK-50F90E the site-admin command', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	it('grants and revokes for an existing account, refuses an unknown address and bad words', async () => {
		const made = await createAccount(
			opened.db,
			{ email: 'boss@example.test', password: PASSWORD, confirm: PASSWORD },
			T0,
			'cmd'
		);
		if (!made.ok) throw new Error('no account');
		const flag = async () =>
			(await opened.db.select().from(account).where(eq(account.id, made.account.id)))[0]!.siteAdmin;
		expect(await flag()).toBe(false);
		const granted = await siteAdminCommand(opened.db, ['grant', ' Boss@Example.test ']);
		expect(granted.ok).toBe(true);
		expect(await flag()).toBe(true);
		// Says who the account is, and warns that nobody has shown its email to be its own (ADR-0049 rule 5).
		expect(granted.message).toContain(`Made on ${T0.toISOString().slice(0, 10)} (UTC)`);
		expect(granted.message).toContain('Signs in with: a password.');
		expect(granted.message).toContain('Warning: neither Google nor GitHub has shown this email');
		await opened.db
			.update(account)
			.set({ emailVerifiedAt: T0 })
			.where(eq(account.id, made.account.id));
		expect(
			(await siteAdminCommand(opened.db, ['grant', 'boss@example.test'])).message
		).not.toContain('Warning');
		const again = await siteAdminCommand(opened.db, ['grant', 'boss@example.test']);
		expect(again.ok).toBe(true);
		expect(again.message).toContain('already');
		expect(await siteAdminCommand(opened.db, ['revoke', 'boss@example.test'])).toMatchObject({
			ok: true
		});
		expect(await flag()).toBe(false);
		expect(await siteAdminCommand(opened.db, ['grant', 'nobody@example.test'])).toMatchObject({
			ok: false
		});
		for (const args of [[], ['grant'], ['promote', 'a@b.c'], ['grant', 'a@b.c', 'x']])
			expect(await siteAdminCommand(opened.db, args)).toMatchObject({ ok: false });
	});
});
