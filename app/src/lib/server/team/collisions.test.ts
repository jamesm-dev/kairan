import { and, DrizzleQueryError, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setDocumentPlacement, shareDocument } from '#lib/server/access/manage.ts';
import { deleteAccount } from '#lib/server/accounts/delete.ts';
import { createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { account, document, documentShare, event, membership } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { advanceDocument, setRounds } from '#lib/server/rounds/index.ts';
import { at, shops, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import {
	createDepartment,
	createInvite,
	createTeam,
	joinWithInvite,
	removeMember,
	teamOverview
} from './index.ts';

/**
 * Two changes that lock the same rows in opposite orders can each wait for the other. Postgres then ends one of
 * them with a deadlock (40P01) and undoes all of it. Sharing a document locks the document before the membership;
 * removing a member or deleting an account can take them the other way round. The person whose change was undone
 * is asked to try again, on the form they used, and is never shown an error page. One database connection cannot
 * deadlock itself, so each test lets the change run and then has the database end it as a deadlock would.
 */
const T0 = new Date('2026-12-22T09:00:00Z');
const WORDS = 'correct horse battery';

/** As the driver gives a deadlock, wrapped by the query that failed. */
const deadlock = () =>
	new DrizzleQueryError(
		'update … words someone wrote',
		[],
		Object.assign(new Error('deadlock detected'), { code: '40P01' })
	);

/** Runs `run` in full in a real transaction, then ends it as one side of a deadlock: all of it is undone. */
const undoneAfter =
	(real: Db['transaction']) =>
	(run: never, config: never): never =>
		real(async (tx) => {
			await (run as (t: typeof tx) => Promise<unknown>)(tx);
			throw deadlock();
		}, config) as never;

/** The next change runs in full, then the database ends it as one side of a deadlock. */
function deadlockNext(db: Db) {
	return vi
		.spyOn(db, 'transaction')
		.mockImplementationOnce(undoneAfter(db.transaction.bind(db)) as never);
}

describe('two changes that meet: the database undoes one, and its person is asked to try again', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const person = async () => {
		const email = `met${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: WORDS, confirm: WORDS },
			T0,
			`c-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	/** A team with an owner and a member, and a document kept to a department the member is not in. */
	const team = async () => {
		const owner = await person();
		const made = await createTeam(db(), owner, `Team ${n}`, T0);
		if (!made.ok) throw new Error(made.problem);
		const { organizationId } = made.member;
		const roles = (await teamOverview(db(), owner, T0))!.roles;
		const editor = roles.find((r) => r.name === 'Editor')!.id;
		const viewer = roles.find((r) => r.name === 'Viewer')!.id;
		const member = await person();
		const link = await createInvite(db(), owner, editor, T0);
		if (!link.ok) throw new Error(link.problem);
		const joined = await joinWithInvite(db(), member, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		const [doc] = await db()
			.insert(document)
			.values({ title: `Doc ${n}`, organizationId, createdAt: T0 })
			.returning();
		const dept = await createDepartment(db(), owner, { name: 'Ops', roleId: viewer }, T0);
		if (!dept.ok) throw new Error(dept.problem);
		const placed = await setDocumentPlacement(
			db(),
			owner,
			doc!.id,
			{ departmentIds: [dept.departmentId], confirmed: true },
			T0
		);
		if (!placed.ok) throw new Error('not placed');
		return { owner, member, organizationId, editor, documentId: doc!.id };
	};
	const entries = (organizationId: string) =>
		db().$count(event, eq(event.organizationId, organizationId));
	const stillIn = (accountId: string) =>
		db().$count(membership, and(eq(membership.accountId, accountId), isNull(membership.removedAt)));

	it('sharing a document: nothing is shared or recorded, and the second try works', async () => {
		const t = await team();
		const share = () =>
			shareDocument(db(), t.owner, t.documentId, { accountId: t.member, roleId: t.editor }, T0);
		const before = await entries(t.organizationId);
		const spy = deadlockNext(db());
		try {
			expect(await share()).toEqual({ ok: false, problem: 'Try again.' });
		} finally {
			spy.mockRestore();
		}
		expect(await db().$count(documentShare, eq(documentShare.accountId, t.member))).toBe(0);
		expect(await entries(t.organizationId)).toBe(before);
		expect(await share()).toEqual({ ok: true });
		expect(await db().$count(documentShare, eq(documentShare.accountId, t.member))).toBe(1);
	}, 60_000);

	it('removing a member: they are still in the team, nothing is recorded, and the second try works', async () => {
		const t = await team();
		const before = await entries(t.organizationId);
		const spy = deadlockNext(db());
		try {
			expect(await removeMember(db(), t.owner, t.member, T0)).toEqual({
				ok: false,
				problem: 'Try again.'
			});
		} finally {
			spy.mockRestore();
		}
		expect(await stillIn(t.member)).toBe(1);
		expect(await entries(t.organizationId)).toBe(before);
		expect(await removeMember(db(), t.owner, t.member, T0)).toEqual({ ok: true });
		expect(await stillIn(t.member)).toBe(0);
	}, 60_000);

	it('deleting an account: the account and its membership stay, and the second try works', async () => {
		const t = await team();
		const remove = () => deleteAccount(db(), t.member, { password: WORDS }, T0, 'c-delete');
		const spy = deadlockNext(db());
		try {
			expect(await remove()).toEqual({
				ok: false,
				problems: {
					form: 'Something else in your team changed at the same moment. Please try again.'
				}
			});
		} finally {
			spy.mockRestore();
		}
		const [row] = await db()
			.select({ deletedAt: account.deletedAt })
			.from(account)
			.where(eq(account.id, t.member));
		expect(row!.deletedAt).toBeNull();
		expect(await stillIn(t.member)).toBe(1);
		expect(await remove()).toEqual({ ok: true });
		expect(await stillIn(t.member)).toBe(0);
	}, 60_000);
});

describe('a change sent for agreement is saved before the document moves on', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { shop, submit, changes } = shops(db);

	it('when moving on meets another change, the person is not asked to send again, and the schedule moves it on', async () => {
		const s = await shop(['Editor', 'Editor']);
		// Rounds that go out at once: sending a change moves the document on straight after saving it.
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, at(0));
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const real = db().transaction.bind(db());
		const undone = undoneAfter(real);
		let met = 0;
		const spy = vi.spyOn(db(), 'transaction').mockImplementation(((run: never, config: never) => {
			// Only the document moving on (rounds' advance()), and only once: the change itself is saved first.
			if (met > 0 || !/at (async )?advance \(/.test(new Error().stack ?? ''))
				return real(run, config) as never;
			met += 1;
			return undone(run, config);
		}) as never);
		try {
			expect(
				await submit(
					s,
					s.people[0]!,
					TEXT.replace('Count the till', 'Count the till twice'),
					'Safer.',
					at(1)
				)
			).toMatchObject({ ok: true, waiting: true });
		} finally {
			spy.mockRestore();
		}
		expect(met).toBe(1);
		// Said in the log: the database's answer, never the query, which can hold what someone wrote.
		expect(log).toHaveBeenCalledWith(
			'A document could not be moved on after a change was sent:',
			expect.stringContaining('deadlock detected')
		);
		expect(JSON.stringify(log.mock.calls)).not.toContain('words someone wrote');
		log.mockRestore();
		expect(await changes(s)).toHaveLength(1);
		// What was undone, the next visit or the schedule does.
		expect(await advanceDocument(db(), s.id, at(1))).toBeGreaterThan(0);
	}, 60_000);
});
