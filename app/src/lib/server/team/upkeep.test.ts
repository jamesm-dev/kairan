/**
 * Phase 5, S1 (TSK-0CCC77, TSK-1E2A52, TSK-B58243, TSK-E91020): the schema and the entry types the later
 * slices build on. Nothing writes these entries yet; the tests write them by hand.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { deleteAccount } from '#lib/server/accounts/delete.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { recordForTeam } from '#lib/server/db/record.ts';
import { accessReset, event, notice, organization, teamKey } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import {
	ACCESS_RESET_MADE,
	ACCESS_RESET_USED,
	ACCESS_RESET_WITHDRAWN,
	KEY_FAILED,
	KEY_WORKING,
	TEAM_BACKUP_MADE,
	TEAM_CAP_SET
} from './events.ts';
import { createInvite, createTeam, joinWithInvite, removeMember, teamOverview } from './index.ts';

const T0 = new Date('2026-12-17T09:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
const PASSWORD = 'correct horse battery';
const TYPES = [
	TEAM_BACKUP_MADE,
	TEAM_CAP_SET,
	ACCESS_RESET_MADE,
	ACCESS_RESET_USED,
	ACCESS_RESET_WITHDRAWN,
	KEY_FAILED,
	KEY_WORKING
];

describe('TSK-0CCC77 TSK-1E2A52 TSK-B58243 TSK-E91020 what Phase 5 adds to the schema and the record', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const person = async () => {
		const made = await createAccount(
			db(),
			{ email: `upkeep${++n}@example.com`, password: PASSWORD, confirm: PASSWORD },
			T0,
			`c-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	const team = async () => {
		const owner = await person();
		const made = await createTeam(db(), owner, `Upkeep ${n}`, T0);
		if (!made.ok) throw new Error(made.problem);
		const roles = (await teamOverview(db(), owner, T0))!.roles;
		const link = await createInvite(db(), owner, roles[0]!.id, T0);
		if (!link.ok) throw new Error(link.problem);
		const member = await person();
		const joined = await joinWithInvite(db(), member, link.token, T0);
		if (!joined.ok) throw new Error(joined.problem);
		return { owner, member, organizationId: made.member.organizationId };
	};
	let hash = 0;
	const openLink = (t: { organizationId: string }, accountId: string, madeBy: string | null) =>
		db()
			.insert(accessReset)
			.values({
				organizationId: t.organizationId,
				accountId,
				tokenHash: `hash-${++hash}`,
				madeBy,
				madeAt: later(1),
				expiresAt: later(86_400_000)
			})
			.returning();

	it('writes each new entry type for the team: no notice, nothing in a document’s History', async () => {
		const t = await team();
		const created = await createDocument(
			db(),
			t.owner,
			{ title: 'Till', text: 'Count the till.', departmentIds: [] },
			T0
		);
		if (!created.ok) throw new Error(created.problem);
		const documentId = created.id;
		const notices = await db().$count(notice);
		const before = await db().$count(event, eq(event.organizationId, t.organizationId));
		for (const [i, type] of TYPES.entries())
			await recordForTeam(
				db(),
				t.organizationId,
				[
					{
						type,
						actorLabel: 'Kairan',
						viaAgent: false,
						at: later(10 + i),
						before: null,
						after: null,
						reason: null
					}
				],
				async () => {}
			);
		expect(await db().$count(event, eq(event.organizationId, t.organizationId))).toBe(
			before + TYPES.length
		);
		const written = await db()
			.select()
			.from(event)
			.where(eq(event.organizationId, t.organizationId));
		for (const type of TYPES) {
			const [row] = written.filter((e) => e.type === type);
			expect(row?.documentId, type).toBeNull();
		}
		expect(await db().$count(notice)).toBe(notices);
		const history = await documentHistory(db(), t.owner, documentId);
		expect(history).not.toBeNull();
		expect(JSON.stringify(history)).not.toMatch(
			/team\.backup_made|access\.reset|key\.failed|cap_set/
		);
	});

	it('gives a new team a $20 cap and keeps it between 0 and $100,000', async () => {
		const t = await team();
		const [row] = await db()
			.select()
			.from(organization)
			.where(eq(organization.id, t.organizationId));
		expect(row!.checkCapCents).toBe(2000);
		for (const cents of [0, 10_000_000])
			await db()
				.update(organization)
				.set({ checkCapCents: cents })
				.where(eq(organization.id, t.organizationId));
		for (const bad of [-1, 10_000_001])
			await expect(
				db()
					.update(organization)
					.set({ checkCapCents: bad })
					.where(eq(organization.id, t.organizationId))
			).rejects.toThrow();
	});

	it('records a key failure as a code and a moment together, or neither', async () => {
		const t = await team();
		await db().insert(teamKey).values({
			organizationId: t.organizationId,
			provider: 'anthropic',
			sealed: 'v2:x',
			lastFour: 'wxyz',
			setAt: T0
		});
		const set = (v: Partial<typeof teamKey.$inferInsert>) =>
			db().update(teamKey).set(v).where(eq(teamKey.organizationId, t.organizationId));
		await set({ failedAt: later(5), failure: 'no_credit' });
		await set({ failedAt: null, failure: null });
		await expect(set({ failedAt: later(5) })).rejects.toThrow();
		await expect(set({ failure: 'refused' })).rejects.toThrow();
		await expect(
			set({ failedAt: later(5), failure: 'Your credit balance is too low' })
		).rejects.toThrow();
	});

	it('allows one open reset link for an account, and not one both used and withdrawn', async () => {
		const t = await team();
		const [first] = await openLink(t, t.member, t.owner);
		await expect(openLink(t, t.member, t.owner)).rejects.toThrow();
		await db()
			.update(accessReset)
			.set({ withdrawnAt: later(2) })
			.where(eq(accessReset.id, first!.id));
		await openLink(t, t.member, null);
		await expect(
			db()
				.update(accessReset)
				.set({ usedAt: later(3), withdrawnAt: later(3) })
				.where(eq(accessReset.id, first!.id))
		).rejects.toThrow();
		await expect(
			db()
				.insert(accessReset)
				.values({
					organizationId: t.organizationId,
					accountId: t.owner,
					tokenHash: 'hash-1',
					madeAt: T0,
					expiresAt: later(1)
				})
		).rejects.toThrow();
	});

	it('withdraws a member’s open reset link when they are removed, and says so in the record', async () => {
		const t = await team();
		await openLink(t, t.member, t.owner);
		expect(await removeMember(db(), t.owner, t.member, later(20))).toEqual({ ok: true });
		const [link] = await db().select().from(accessReset).where(eq(accessReset.accountId, t.member));
		expect(link!.withdrawnAt).toEqual(later(20));
		expect(link!.usedAt).toBeNull();
		const entries = await db()
			.select()
			.from(event)
			.where(eq(event.organizationId, t.organizationId));
		expect(entries.filter((e) => e.type === ACCESS_RESET_WITHDRAWN)).toHaveLength(1);
	});

	it('deletes an account’s reset links with the account, whether or not it is in a team', async () => {
		const t = await team();
		await openLink(t, t.member, t.owner);
		expect(await deleteAccount(db(), t.member, { password: PASSWORD }, later(30), 'c-del')).toEqual(
			{ ok: true }
		);
		expect(await db().$count(accessReset, eq(accessReset.accountId, t.member))).toBe(0);
	});
});
