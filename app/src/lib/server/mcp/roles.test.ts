/**
 * TSK-9D2A4C: a key can do nothing its person cannot. Phase 1's table of actions (access/actions.test.ts) is
 * driven here through /mcp, by the tools that stand for each action: with the permission it works and writes
 * the same entries, marked as made through the key; without it it is refused with no change and no entry; and
 * a person outside is told what a missing document is told.
 */
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Permission } from '#lib/permissions.ts';
import {
	actionWorld,
	ALL,
	CHANGED,
	NOW,
	type Kind,
	type Scene
} from '#lib/server/actions.fixture.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { event, section, submission } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { openEditor } from '#lib/server/editor/index.ts';
import { createInvite, createRole, joinWithInvite, NOT_FOUND } from '#lib/server/team/index.ts';
import { createToken } from '#lib/server/agents/tokens.ts';
import { call, keyFor, keyKeptOutsideTeam, post, rpc, type ToolOut } from './call.fixture.ts';

type Written = typeof event.$inferSelect;
type Result = ToolOut & { isError: boolean };
type World = ReturnType<typeof actionWorld>;
type Row = {
	action: string;
	permission: Permission;
	kind: Kind;
	run: (s: Scene, who: string, documentId: string) => Promise<Result>;
	/** What it writes, in order; each is matched against the entry. Empty: it writes nothing. */
	writes: (s: Scene) => Partial<Written>[];
	proof?: (s: Scene) => Promise<void>;
};

const REASON = 'It was wrong on Friday.';
const SAID = 'Yes, please do exactly that for me now.';

describe('TSK-9D2A4C every action of Phase 1, through the agent endpoint', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	const world: World = actionWorld(db);
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const keys = new Map<string, { token: string; name: string }>();
	const key = async (who: string) => {
		if (!keys.has(who)) {
			const k = await keyFor(db(), who, `Key of ${who.slice(0, 8)}`, NOW);
			keys.set(who, { token: k.token, name: k.name });
		}
		return keys.get(who)!;
	};
	const tool = async (who: string, name: string, args: Record<string, unknown>) =>
		call(db(), (await key(who)).token, name, args, NOW);

	const submissionOf = async (s: Scene) =>
		(
			await db()
				.select()
				.from(submission)
				.where(eq(submission.documentId, s.id))
				.orderBy(asc(submission.submittedAt))
		)[0]!;
	const lineOf = async (s: Scene) =>
		(
			await db()
				.select()
				.from(section)
				.where(eq(section.documentId, s.id))
				.orderBy(asc(section.position))
		)[0]!.id;
	const answer = (how: 'agree' | 'object') => async (s: Scene, who: string, id: string) => {
		const change = await submissionOf(s);
		return tool(who, 'respond', {
			documentId: id,
			action: how,
			change: change.id,
			revision: change.revision,
			reason: 'It is too early for this.',
			evidence: SAID
		});
	};
	// What a person sends back to answer the clash they are on the side of (the others' answer is refused).
	const mine = (s: Scene, who: string) => (who === s.lacking ? s.found!.lacking : s.found!.holder);
	const found =
		(action: string, extra: Record<string, unknown> = {}) =>
		async (s: Scene, who: string, id: string) =>
			tool(who, 'respond', {
				documentId: id,
				action,
				clashKind: 'found',
				clash: mine(s, who).clashId,
				seen: mine(s, who).seen,
				evidence: SAID,
				...extra
			});
	const submitIt = (s: Scene, who: string, id: string) =>
		tool(who, 'submit_update', { documentId: id, reason: REASON });

	const table: Row[] = [
		// doc:read
		{
			action: 'read it',
			permission: 'doc:read',
			kind: 'placed',
			run: (_s, who, id) => tool(who, 'read_document', { documentId: id }),
			writes: () => []
		},
		{
			action: 'read the record of a line',
			permission: 'doc:read',
			kind: 'placed',
			run: async (s, who, id) =>
				tool(who, 'get_decision_record', { documentId: id, line: await lineOf(s) }),
			writes: () => []
		},
		{
			action: 'keep your version in a clash the checker found',
			permission: 'doc:read',
			kind: 'clashing',
			run: found('keep'),
			writes: () => [{ type: 'clash.kept' }]
		},
		{
			action: 'accept the other version in a clash the checker found',
			permission: 'doc:read',
			kind: 'clashing',
			run: found('accept'),
			writes: () => [{ type: 'clash.accepted' }]
		},
		{
			action: 'say a clash the checker found is not one',
			permission: 'doc:read',
			kind: 'clashing',
			run: found('not_a_clash', { reason: 'They are about different days.' }),
			writes: () => [{ type: 'clash.not_a_clash', reason: 'They are about different days.' }]
		},
		// doc:edit
		{
			action: 'write a version of your own in a clash the checker found',
			permission: 'doc:edit',
			kind: 'clashing',
			run: found('propose', { words: '3. Lock the door at night' }),
			writes: () => [{ type: 'clash.combined' }]
		},
		{
			action: 'save a draft',
			permission: 'doc:edit',
			kind: 'open',
			run: (_s, who, id) =>
				tool(who, 'save_draft', { documentId: id, text: CHANGED, baseVersion: 1 }),
			writes: () => [],
			proof: async (s) => {
				expect((await openEditor(db(), s.holder, s.id))!.draft?.text).toBe(CHANGED);
			}
		},
		{
			action: 'submit a change',
			permission: 'doc:edit',
			kind: 'drafted',
			run: submitIt,
			writes: () => [
				{
					type: 'section.edited',
					sectionId: expect.any(String) as string,
					reason: REASON,
					before: '2. Count the till\n',
					after: '2. Count the till twice\n'
				}
			]
		},
		{
			action: 'revise a waiting change',
			permission: 'doc:edit',
			kind: 'revising',
			run: submitIt,
			writes: () => [
				{ type: 'change.revised', submissionId: expect.any(String) as string, reason: REASON }
			]
		},
		// doc:approve
		{
			action: 'agree',
			permission: 'doc:approve',
			kind: 'asked',
			run: answer('agree'),
			writes: () => [
				{
					type: 'change.answered',
					submissionId: expect.any(String) as string,
					before: null,
					after: 'agree',
					reason: null
				}
			]
		},
		{
			action: 'object',
			permission: 'doc:approve',
			kind: 'asked',
			run: answer('object'),
			writes: () => [
				{
					type: 'change.answered',
					submissionId: expect.any(String) as string,
					before: null,
					after: 'object',
					reason: 'It is too early for this.'
				}
			]
		}
	];

	for (const permission of ['doc:read', 'doc:edit', 'doc:approve'] as const) {
		describe(permission, () => {
			for (const row of table.filter((r) => r.permission === permission)) {
				describe(row.action, () => {
					it('works for someone holding it, and writes the same entries, marked as made through the key', async () => {
						const s = await world.scene(permission, row.kind);
						const last = await world.lastEventId();
						const who = s.holder;
						const out = await row.run(s, who, s.id);
						expect(out.ok, out.problem).toBe(true);
						const written = await world.eventsAfter(last);
						const wanted = row.writes(s);
						const label = await world.labelOf(who);
						for (const e of written) {
							expect(e).toMatchObject({ documentId: s.id, organizationId: s.orgId });
							expect(e.at.getTime()).toBe(NOW.getTime());
							expect([label, 'Kairan'].includes(e.actorLabel)).toBe(true);
							// Theirs are through the key, with its name; Kairan's own never are.
							if (e.actorLabel === label)
								expect(e).toMatchObject({ viaAgent: true, agentName: (await key(who)).name });
							else expect(e).toMatchObject({ viaAgent: false, agentName: null, evidence: null });
						}
						expect(written.map((e) => e.type)).toEqual(wanted.map((e) => e.type));
						for (const [i, e] of wanted.entries()) expect(written[i]).toMatchObject({ ...e });
						if (written[0]) expect(written[0].actorLabel).toBe(label);
						await row.proof?.(s);
					});

					it('is refused to someone with every other permission, changing nothing and writing nothing', async () => {
						const s = await world.scene(permission, row.kind);
						const before = await world.state();
						const got = await row.run(s, s.lacking, s.id);
						expect(got.ok).toBe(false);
						expect(got.isError).toBe(true);
						expect(await world.state()).toBe(before);
					});

					it('gives a stranger and an unknown id what a missing document gets; a removed member or one with no team is turned away alike for every document', async () => {
						const s = await world.scene(permission, row.kind);
						const before = await world.state();
						const missing = await row.run(s, s.holder, world.missing());
						expect(missing.ok).toBe(false);
						expect(missing.problem).toBe(NOT_FOUND);
						expect(await row.run(s, s.stranger, s.id)).toEqual(missing);
						expect(await row.run(s, s.holder, 'not-an-id')).toEqual(missing);
						// Not in a team any more, or in none: the endpoint says so for every document, this one or not. A person
						// in no team cannot make a key (ADR-0044 rule 5), so theirs is one kept from a team they were in.
						const never = await world.person();
						expect((await createToken(db(), never, { name: 'Mine' }, NOW)).ok).toBe(false);
						for (const outsider of [s.removed, never]) {
							const k = await keyKeptOutsideTeam(
								db(),
								outsider,
								`Kept by ${outsider.slice(0, 8)}`,
								NOW
							);
							keys.set(outsider, k);
							const here = await post(db(), rpc('tools/list'), { token: k.token, now: NOW });
							expect(here.status).toBe(403);
							const out = await row.run(s, outsider, s.id);
							expect(out.ok).toBe(false);
							expect(out.problem).not.toContain(s.id);
						}
						expect(await world.state()).toBe(before);
					});
				});
			}
		});
	}

	it("breaking a tie in a clash the checker found is the team owner's alone: no permission is enough", async () => {
		const s = await world.scene('doc:edit', 'clashing');
		const tie = (who: string, id = s.id) =>
			tool(who, 'respond', {
				documentId: id,
				action: 'break_tie',
				clashKind: 'found',
				clash: s.found!.holder.clashId,
				seen: s.found!.seenBoth,
				take: 'other',
				evidence: SAID
			});
		const made = await createRole(db(), s.owner, { name: 'Everything', permissions: ALL }, NOW);
		if (!made.ok) throw new Error(made.problem);
		const link = await createInvite(db(), s.owner, made.roleId, NOW);
		if (!link.ok) throw new Error(link.problem);
		const all = await world.person();
		const joined = await joinWithInvite(db(), all, link.token, NOW);
		if (!joined.ok) throw new Error(joined.problem);
		const before = await world.state();
		const refused = await tie(all);
		expect(refused.ok).toBe(false);
		expect(await tie(s.holder)).toEqual(refused);
		expect(await world.state()).toBe(before);
		const missing = await tie(s.holder, world.missing());
		expect(await tie(s.stranger)).toEqual(missing);
		expect(missing.problem).toBe(NOT_FOUND);
		const last = await world.lastEventId();
		const done = await tie(s.owner);
		expect(done.ok, done.problem).toBe(true);
		const written = await world.eventsAfter(last);
		expect(written.length).toBeGreaterThan(0);
		expect(written[0]).toMatchObject({
			actorLabel: await world.labelOf(s.owner),
			viaAgent: true,
			evidence: SAID
		});
	});

	it('has no tool for what only a person may do: leaving a team, deleting an account, roles, invites, archiving, overriding, owners, sign-off, freshness windows', async () => {
		const s = await world.scene('doc:read', 'placed');
		for (const name of [
			'delete_account',
			'leave_team',
			'remove_member',
			'create_invite',
			'create_role',
			'archive_document',
			'share_document',
			'ask_for_a_combined_version',
			'override_change',
			'set_owner',
			'set_sign_off',
			'set_freshness'
		]) {
			const before = await world.state();
			const out = await tool(s.owner, name, { documentId: s.id });
			expect(out.ok, name).toBe(false);
			expect(out.isError, name).toBe(true);
			expect(await world.state()).toBe(before);
		}
	});
});
