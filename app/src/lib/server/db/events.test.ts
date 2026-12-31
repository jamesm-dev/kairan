/**
 * TSK-806386: the record names people through a label that can be replaced without touching an entry
 * (ADR-0005), and TSK-F9CE98: every action writes its entries. A team goes through its whole life here,
 * beside the demo seed, and then people leave it.
 */
import { asc, eq, lte } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLAUDE_CHECKER_LABEL, PRACTICE_CHECKER_LABEL } from '#lib/clashes.ts';
import { setDocumentPlacement, shareDocument, unshareDocument } from '#lib/server/access/manage.ts';
import { shops } from '#lib/server/rounds/shop.fixture.ts';
import { combineVersions, keepVersion, takeVersion } from '#lib/server/rounds/settling.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { createAccount } from '#lib/server/accounts/index.ts';
import { deleteAccount } from '#lib/server/accounts/delete.ts';
import {
	COSTS_DOCUMENT,
	DECEMBER_DOCUMENT,
	FRESHNESS_DOCUMENT,
	lastDecember,
	seedDemoAccount
} from '#lib/server/accounts/demo.ts';
import { monthStart } from '#lib/server/checks/prices.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { account, document, event, membership, organization } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { archiveDocument, restoreDocument } from '#lib/server/documents/archive.ts';
import { DEMO_DOCUMENT_ID, seedDemo } from '#lib/server/documents/demo.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { createDocument, openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import { advanceDocument, answerChange, setRounds, takeBack } from '#lib/server/rounds/index.ts';
import {
	addToDepartment,
	createDepartment,
	createInvite,
	createRole,
	createTeam,
	deleteDepartment,
	deleteRole,
	joinWithInvite,
	removeFromDepartment,
	removeMember,
	renameTeam,
	setGate,
	setMemberRole,
	teamOverview,
	updateDepartment,
	updateRole,
	withdrawInvite
} from '#lib/server/team/index.ts';
import { lockFrom, removeTeamKey, setTeamKey } from '#lib/server/team/key.ts';

const T0 = new Date('2026-12-16T10:00:00Z');
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const PASSWORD = 'correct horse battery';
const TEXT = '1. Open the shop\n2. Count the till\n3. Lock the door\n';
const KAIRAN = 'Kairan';
/** Kairan itself, and its two clash checkers by the names they go by in the record (ADR-0031). */
const SYSTEM = new Set([KAIRAN, CLAUDE_CHECKER_LABEL, PRACTICE_CHECKER_LABEL]);
const EXAMPLE = 'Kairan example';

describe('TSK-806386 the record names people by label and never by address', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	const kit = shops(db);
	const emails: string[] = [];
	const kinds = new Set<string>();
	let seeded = 0;
	let docId = '';
	let ownerId = '';
	let leaver = { id: '', email: '', label: '' };
	let deleter = { id: '', email: '', label: '' };
	let before = { rows: '', last: 0, leaverSaw: '', deleterSaw: '', emails: [] as string[] };

	const ok = <T extends { ok: boolean }>(done: T): Extract<T, { ok: true }> => {
		if (!done.ok) throw new Error(JSON.stringify(done));
		return done as Extract<T, { ok: true }>;
	};
	/** Most people are made without a password (no scrypt); those who delete their account have one. */
	async function person(name: string, withPassword = false) {
		if (!withPassword) {
			const id = await kit.person();
			emails.push(await emailOf(id));
			return id;
		}
		const email = `${name}@scenario.test`;
		emails.push(email);
		const made = await createAccount(
			db(),
			{ email, password: PASSWORD, confirm: PASSWORD },
			T0,
			`client-${name}`
		);
		if (!made.ok) throw new Error(JSON.stringify(made.problems));
		return made.account.id;
	}
	const emailOf = async (accountId: string) =>
		(await db().select({ email: account.email }).from(account).where(eq(account.id, accountId)))[0]!
			.email;
	const rows = async (upTo?: number) =>
		JSON.stringify(
			await db()
				.select()
				.from(event)
				.where(upTo === undefined ? undefined : lte(event.id, upTo))
				.orderBy(asc(event.id))
		);
	const labelOf = async (accountId: string) =>
		(await db().select().from(membership).where(eq(membership.accountId, accountId)))[0]!.label;
	/** Everyone the owner sees History name, for one author's entries. */
	const namedFor = async (viewer: string) =>
		(await documentHistory(db(), viewer, docId))!.entries.map((e) => e.who);

	beforeAll(async () => {
		opened = await openLocal('memory://');
		await seedDemo(db(), T0);
		await seedDemoAccount(db(), T0);
		seeded = (await db().select().from(event).orderBy(asc(event.id))).at(-1)!.id;

		ownerId = await person('boss');
		ok(await createTeam(db(), ownerId, 'Shop', T0));
		const overview = async () => (await teamOverview(db(), ownerId, T0))!;
		const roleNamed = async (name: string) =>
			(await overview()).roles.find((r) => r.name === name)!.id;
		const join = async (name: string, role: string, now: Date, withPassword = false) => {
			const id = await person(name, withPassword);
			const link = ok(await createInvite(db(), ownerId, await roleNamed(role), now));
			ok(await joinWithInvite(db(), id, link.token, now));
			return id;
		};
		ok(await renameTeam(db(), ownerId, 'Shop floor', at(1)));
		const spare = ok(await createInvite(db(), ownerId, await roleNamed('Viewer'), at(1)));
		ok(await withdrawInvite(db(), ownerId, spare.inviteId, at(1)));
		const made = ok(
			await createRole(db(), ownerId, { name: 'Keeper', permissions: ['doc:delete'] }, at(1))
		);
		ok(
			await updateRole(
				db(),
				ownerId,
				made.roleId,
				{ permissions: ['doc:delete', 'doc:edit'] },
				at(1)
			)
		);
		const editor = await join('editor', 'Editor', at(2));
		const approver = await join('approver', 'Approver', at(2));
		const viewer = await join('viewer', 'Viewer', at(2));
		leaver = {
			id: await join('leaver', 'Editor', at(2)),
			email: '',
			label: ''
		};
		deleter = {
			id: await join('deleter', 'Editor', at(2), true),
			email: '',
			label: ''
		};
		leaver.email = await emailOf(leaver.id);
		deleter.email = await emailOf(deleter.id);
		leaver.label = await labelOf(leaver.id);
		deleter.label = await labelOf(deleter.id);
		ok(await setMemberRole(db(), ownerId, viewer, await roleNamed('Editor'), at(2)));
		const dept = ok(
			await createDepartment(
				db(),
				ownerId,
				{ name: 'Floor', roleId: await roleNamed('Editor') },
				at(3)
			)
		);
		ok(
			await updateDepartment(db(), ownerId, dept.departmentId, { name: 'Shop floor team' }, at(3))
		);
		ok(await addToDepartment(db(), ownerId, dept.departmentId, viewer, at(3)));
		ok(await removeFromDepartment(db(), ownerId, dept.departmentId, viewer, at(3)));
		const gone = ok(
			await createDepartment(
				db(),
				ownerId,
				{ name: 'Gone', roleId: await roleNamed('Viewer') },
				at(3)
			)
		);
		ok(await deleteDepartment(db(), ownerId, gone.departmentId, at(3)));
		const extra = ok(await createRole(db(), ownerId, { name: 'Extra', permissions: [] }, at(3)));
		ok(await deleteRole(db(), ownerId, extra.roleId, at(3)));

		// A document, with an invite by email and a share written in the same change.
		const doc = ok(
			await createDocument(
				db(),
				ownerId,
				{
					title: 'Shop rules',
					text: TEXT,
					departmentIds: [dept.departmentId],
					shares: [{ accountId: editor, roleId: await roleNamed('Editor') }],
					invites: [{ email: 'guest@scenario.test', roleId: await roleNamed('Viewer') }]
				},
				at(4)
			)
		);
		emails.push('guest@scenario.test');
		docId = doc.id;
		ok(
			await shareDocument(
				db(),
				ownerId,
				docId,
				{ accountId: viewer, roleId: await roleNamed('Viewer') },
				at(4)
			)
		);
		ok(await unshareDocument(db(), ownerId, docId, viewer, at(4)));
		ok(
			await setDocumentPlacement(
				db(),
				ownerId,
				docId,
				{ departmentIds: [], confirmed: true },
				at(4)
			)
		);
		ok(await setRounds(db(), ownerId, docId, { everyHours: 0, answerHours: 24 }, at(4)));

		// Changes made straight into the text, by two people who will leave the team.
		for (const [i, who] of [leaver.id, deleter.id].entries()) {
			const text = TEXT.replace(['Open', 'Lock'][i]!, ['Open up', 'Lock up'][i]!);
			const view = (await openEditor(db(), who, docId))!;
			ok(
				await saveDraft(db(), who, docId, { text, baseVersion: view.document.version }, at(5 + i))
			);
			const saved = (await openEditor(db(), who, docId))!.draft!;
			ok(
				await submitDraft(
					db(),
					who,
					docId,
					{
						reason: 'It was wrong.',
						baseVersion: saved.baseVersion,
						savedAt: saved.savedAt.toISOString()
					},
					at(5 + i)
				)
			);
		}
		ok(
			await ownerEdit(
				db(),
				ownerId,
				docId,
				{ text: TEXT, baseVersion: 3, reason: 'Back as it was.' },
				at(7)
			)
		);

		// Someone who holds doc:delete puts it away and brings it back.
		const keeper = await join('keeper', 'Keeper', at(7));
		ok(await archiveDocument(db(), keeper, docId, { reason: 'Quarter end' }, at(7)));
		ok(await restoreDocument(db(), keeper, docId, { reason: 'Needed again' }, at(7)));

		// The gate on, a change asked about, answered and taken back.
		ok(await setGate(db(), ownerId, { departmentId: null, on: true }, at(8)));
		for (const [i, hours] of [8, 9].entries()) {
			const view = (await openEditor(db(), editor, docId))!;
			ok(
				await saveDraft(
					db(),
					editor,
					docId,
					{ text: `${TEXT}${i + 4}. Go home\n`, baseVersion: view.document.version },
					at(hours)
				)
			);
			const saved = (await openEditor(db(), editor, docId))!.draft!;
			ok(
				await submitDraft(
					db(),
					editor,
					docId,
					{
						reason: 'Add a step.',
						baseVersion: saved.baseVersion,
						savedAt: saved.savedAt.toISOString()
					},
					at(hours)
				)
			);
		}
		const waiting = await db().query.submission.findMany({
			where: (s, { eq: same }) => same(s.documentId, docId)
		});
		const first = waiting.find((w) => w.accountId === editor && w.status === 'waiting')!;
		ok(
			await answerChange(
				db(),
				approver,
				docId,
				{ submissionId: first.id, revision: first.revision, answer: 'object', reason: 'Not now.' },
				at(10)
			)
		);
		const second = (
			await db().query.submission.findMany({
				where: (s, { eq: same }) => same(s.documentId, docId)
			})
		).find((w) => w.status === 'waiting');
		if (second) ok(await takeBack(db(), editor, docId, second.id, at(11)));
		await advanceDocument(db(), docId, at(100));

		ok(
			await setTeamKey(
				db(),
				ownerId,
				{ provider: 'anthropic', key: `sk-ant-${'x'.repeat(40)}` },
				lockFrom('a test secret that is long enough to lock with'),
				at(12)
			)
		);
		ok(await removeTeamKey(db(), ownerId, at(13)));

		// A second team whose owner then deletes their account alone: its links and key go with it.
		const solo = await person('solo', true);
		ok(await createTeam(db(), solo, 'Solo', at(14)));
		ok(
			await createInvite(db(), solo, (await teamOverview(db(), solo, at(14)))!.roles[0]!.id, at(14))
		);
		ok(
			await setTeamKey(
				db(),
				solo,
				{ provider: 'anthropic', key: `sk-ant-${'y'.repeat(40)}` },
				lockFrom('a test secret that is long enough to lock with'),
				at(14)
			)
		);
		emails.push('solo@scenario.test');

		before = {
			rows: '',
			last: 0,
			leaverSaw: (await namedFor(ownerId)).join('|'),
			deleterSaw: '',
			emails: (await db().select({ email: account.email }).from(account)).map((a) => a.email)
		};
		// Three same-step clashes, each settled another way: kept, taken, and combined (ADR-0020).
		for (const how of ['keep', 'take', 'combine'] as const) {
			const s = await kit.shop(['Editor', 'Editor', 'Viewer']);
			await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
			const [one, two] = s.people as [string, string];
			await kit.submit(
				s,
				one,
				TEXT.replace('Count the till', 'Count the till twice'),
				'Wrong.',
				T0
			);
			await kit.submit(
				s,
				two,
				TEXT.replace('Count the till', 'Count the till at 5'),
				'Six.',
				at(1)
			);
			const seen = (await documentPending(db(), one, s.id, { now: at(2) }))!.clashes[0]!;
			const input = { sectionId: seen.id, seen: seen.seen };
			if (how === 'keep') ok(await keepVersion(db(), one, s.id, input, at(2)));
			if (how === 'take') {
				const theirs = (await kit.changes(s)).find((c) => c.accountId === two)!;
				ok(await takeVersion(db(), one, s.id, { ...input, take: theirs.id }, at(2)));
			}
			if (how === 'combine')
				ok(
					await combineVersions(
						db(),
						one,
						s.id,
						{ ...input, change: seen.yours!.change, words: 'Count the till twice, at 5' },
						at(2)
					)
				);
		}
		await advanceDocument(db(), docId, at(103));
		// Every address so far, the clash teams' people too.
		before.emails = (await db().select({ email: account.email }).from(account)).map((a) => a.email);
		for (const e of await db().select().from(event)) kinds.add(e.type);
		before.last = (await db().select().from(event).orderBy(asc(event.id))).at(-1)!.id;
		before.rows = await rows(before.last);

		// People leave: the owner removes one, another deletes their own account.
		ok(await removeMember(db(), ownerId, leaver.id, at(110)));
		ok(await deleteAccount(db(), deleter.id, { password: PASSWORD }, at(111), 'client-deleter'));
		ok(await deleteAccount(db(), solo, { password: PASSWORD }, at(112), 'client-solo'));
		for (const e of await db().select().from(event)) kinds.add(e.type);
	}, 240_000);
	afterAll(() => opened.close());

	it('writes an entry for every kind of action the scenario did', () => {
		expect([...kinds].sort()).toEqual(
			expect.arrayContaining([
				'team.created',
				'team.renamed',
				'role.created',
				'role.updated',
				'role.deleted',
				'invite.created',
				'invite.withdrawn',
				'member.joined',
				'member.role_changed',
				'member.removed',
				'member.left',
				'department.created',
				'department.updated',
				'department.deleted',
				'department.member_added',
				'department.member_removed',
				'gate.switched',
				'key.added',
				'key.removed',
				'document.created',
				'document.placed',
				'document.shared',
				'document.unshared',
				'document.rounds',
				'document.owner_edited',
				'document.archived',
				'document.restored',
				'section.edited',
				'change.submitted',
				'change.out',
				'change.answered',
				'change.taken_back',
				'clash.kept',
				'clash.accepted',
				'clash.combined'
			])
		);
	});

	it('names every actor by a label of that team, or Kairan and its checkers for the system', async () => {
		const entries = await db().select().from(event).orderBy(asc(event.id));
		expect(entries.length).toBeGreaterThan(100);
		const labels = new Map<string, Set<string>>();
		for (const m of await db().select().from(membership)) {
			if (!labels.has(m.organizationId)) labels.set(m.organizationId, new Set());
			labels.get(m.organizationId)!.add(m.label);
		}
		const orgOf = new Map(
			(await db().select({ id: document.id, org: document.organizationId }).from(document)).map(
				(d) => [d.id, d.org]
			)
		);
		const stray: string[] = [];
		for (const e of entries) {
			// The public example belongs to no team: its entries are Kairan's own, under the label "Kairan
			// example" (documents/demo.ts). Nobody is named there. Held to that, not skipped.
			if (e.documentId === DEMO_DOCUMENT_ID && e.organizationId === null) {
				if (e.actorLabel !== EXAMPLE) stray.push(`${e.id} ${e.type} ${e.actorLabel}`);
				continue;
			}
			const org = e.organizationId ?? (e.documentId ? orgOf.get(e.documentId) : null) ?? null;
			const own = org ? labels.get(org) : undefined;
			// Every other entry belongs to a team, was not made through an agent, and carries a moment this
			// scenario passed in: whole hours from T0, which the wall clock never is.
			expect(e.viaAgent, `${e.id} ${e.type}`).toBe(false);
			expect(e.organizationId, `${e.id} ${e.type}`).not.toBeNull();
			// The demo seed dates its entries back from the moment it was given, never forward and never from the clock.
			// Back at most 30 days, except the two Phase 4 demo pieces that must be older: the December line (Visitor sign-in,
			// and the Handbook approvers' gate that belongs to it) happened in the December at least 30 days before T0, and
			// Board meeting notes was made 150 days back so its steps lapse by themselves. The Phase 5 Costs document
			// (Customer promises) was made and changed from the first minutes of last month, so Costs shows two months.
			const floor = (days: number) => T0.getTime() - days * 86_400_000;
			const december = lastDecember(T0).getTime();
			const lastMonth = monthStart(new Date(monthStart(T0).getTime() - 1)).getTime();
			const lowest =
				e.documentId === FRESHNESS_DOCUMENT.id
					? floor(150)
					: e.documentId === COSTS_DOCUMENT.id
						? lastMonth
						: e.documentId === DECEMBER_DOCUMENT.id ||
							  (e.type.includes('gate') && e.at.getTime() === december + 34 * 3_600_000)
							? december
							: floor(30);
			if (e.id <= seeded) {
				expect(e.at.getTime(), `${e.id} ${e.type}`).toBeLessThanOrEqual(T0.getTime());
				expect(e.at.getTime(), `${e.id} ${e.type}`).toBeGreaterThanOrEqual(lowest);
			} else
				expect(Math.abs(e.at.getTime() - T0.getTime()) % 3_600_000, `${e.id} ${e.type}`).toBe(0);
			expect(e.at.getTime()).toBeLessThanOrEqual(at(200).getTime());
			if (!SYSTEM.has(e.actorLabel) && !own?.has(e.actorLabel))
				stray.push(`${e.id} ${e.type} ${e.actorLabel}`);
		}
		expect(stray).toEqual([]);
		// The team's own entries do name its people, so the check above has something to hold.
		const names = new Set(entries.map((e) => e.actorLabel));
		expect(names.has(KAIRAN)).toBe(true);
		expect([...names].some((n) => n !== KAIRAN)).toBe(true);
		const orgs = await db().select({ id: organization.id }).from(organization);
		expect(orgs.length).toBeGreaterThan(2);
	});

	it('holds no account’s email in any label, before, after or reason', async () => {
		const entries = await db().select().from(event);
		const mentioned = new Set(before.emails.map((e) => e.toLowerCase()));
		for (const e of emails) mentioned.add(e.toLowerCase());
		expect(mentioned.size).toBeGreaterThan(10);
		const leaks: string[] = [];
		for (const e of entries)
			for (const [field, value] of [
				['actorLabel', e.actorLabel],
				['before', e.before],
				['after', e.after],
				['reason', e.reason]
			] as const) {
				const text = (value ?? '').toLowerCase();
				for (const address of mentioned)
					if (text.includes(address)) leaks.push(`${e.id} ${e.type} ${field}`);
				if (/\S+@\S+\.\S+/.test(text))
					leaks.push(`${e.id} ${e.type} ${field} looks like an address`);
			}
		expect(leaks).toEqual([]);
	});

	it('changes what History shows when a person leaves, and not one byte of the record', async () => {
		// Before, the owner saw their addresses; now one who was removed, and one whose account was deleted, are labels.
		expect(before.leaverSaw).toContain(leaver.email);
		expect(before.leaverSaw).toContain(deleter.email);
		const after = await namedFor(ownerId);
		expect(after.join('|')).not.toContain(leaver.email);
		expect(after.join('|')).not.toContain(deleter.email);
		expect(after).toContain(leaver.label);
		expect(after).toContain(deleter.label);
		expect(await rows(before.last)).toBe(before.rows);
		const [gone] = await db()
			.select({ email: account.email })
			.from(account)
			.where(eq(account.id, deleter.id));
		expect(gone!.email).toBe(`deleted:${deleter.id}`);
	});
});
