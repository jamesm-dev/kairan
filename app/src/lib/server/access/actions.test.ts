/**
 * TSK-D158DB, TSK-F9CE98: every action of Phase 1 on a document, its permission and its entries. One table
 * of actions for each permission; each is driven through the service function the route calls. With the
 * permission it works and writes its entries; with every other permission and not this one it is
 * refused, with no change and no entry; and a person outside (another team's owner, a removed member, an
 * unknown id) gets exactly the answer a missing document gets.
 */
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Permission } from '#lib/permissions.ts';
import {
	actionWorld,
	ALL,
	CHANGED,
	NOW,
	type Classified,
	type Kind,
	type Scene
} from '#lib/server/actions.fixture.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { event, role, rolePermission, submission } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { archiveDocument, restoreDocument } from '#lib/server/documents/archive.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { downloadDocument } from '#lib/server/documents/download/index.ts';
import { openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import {
	editSuggestion,
	ignoreSuggestion,
	takeSuggestion
} from '#lib/server/findings/suggestions.ts';
import {
	acceptFound,
	askForCombined,
	breakFoundTie,
	keepFound,
	notAClash,
	proposeFound
} from '#lib/server/rounds/found.ts';
import { answerChange } from '#lib/server/rounds/index.ts';
import { documentPending, waitingFor } from '#lib/server/rounds/pending.ts';
import { createInvite, createRole, joinWithInvite, NOT_FOUND } from '#lib/server/team/index.ts';
import {
	linkTargets,
	listArchivedFor,
	listDocumentsFor,
	openDocument,
	permissionsOn
} from './index.ts';

type Written = typeof event.$inferSelect;
type Row = {
	action: string;
	permission: Permission;
	kind: Kind;
	run: (w: World, s: Scene, who: string, documentId: string) => Promise<unknown>;
	worked: (result: unknown) => boolean;
	/** What it writes, in order; each is matched against the entry. Empty: it writes nothing. */
	writes: (s: Scene) => Partial<Written>[];
	/** Something besides the entries that the action changed. */
	proof?: (w: World, s: Scene) => Promise<void>;
};
type World = ReturnType<typeof actionWorld>;

const REASON = 'It was wrong on Friday.';
const ok = (r: unknown) => (r as { ok?: boolean } | null)?.ok === true;
const found = (r: unknown) => r !== null;

describe('TSK-D158DB every action, its permission and its entries', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	const world = actionWorld(db);
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	const submissionOf = async (s: Scene) =>
		(
			await db()
				.select()
				.from(submission)
				.where(eq(submission.documentId, s.id))
				.orderBy(asc(submission.submittedAt))
		)[0]!;
	const answer =
		(how: 'agree' | 'object') => async (w: World, s: Scene, who: string, id: string) => {
			const change = await submissionOf(s);
			return answerChange(
				db(),
				who,
				id,
				{
					submissionId: change.id,
					revision: change.revision,
					answer: how,
					reason: 'It is too early for this.'
				},
				NOW
			);
		};
	const submitIt = async (_w: World, s: Scene, who: string, id: string) =>
		submitDraft(
			db(),
			who,
			id,
			{
				reason: REASON,
				baseVersion: 1,
				savedAt: s.saved.get(who)?.savedAt ?? NOW.toISOString()
			},
			NOW
		);

	// What a person sends back to answer the clash they are on the side of (the others' answer is refused).
	const mine = (s: Scene, who: string) => (who === s.lacking ? s.found!.lacking : s.found!.holder);
	const input = (s: Scene, who: string) => ({
		clashId: mine(s, who).clashId,
		seen: mine(s, who).seen
	});

	const table: Row[] = [
		// doc:read: nothing changes.
		{
			action: 'open it',
			permission: 'doc:read',
			kind: 'placed',
			run: (_w, _s, who, id) => openDocument(db(), who, id),
			worked: found,
			writes: () => []
		},
		{
			action: 'read its history',
			permission: 'doc:read',
			kind: 'placed',
			run: (_w, _s, who, id) => documentHistory(db(), who, id),
			worked: found,
			writes: () => []
		},
		{
			action: 'read what is pending',
			permission: 'doc:read',
			kind: 'placed',
			run: (_w, _s, who, id) => documentPending(db(), who, id, { now: NOW }),
			worked: found,
			writes: () => []
		},
		{
			action: 'download it as .md',
			permission: 'doc:read',
			kind: 'placed',
			run: (_w, _s, who, id) => downloadDocument(db(), who, id, 'md', null, 'https://kairan.test'),
			worked: found,
			writes: () => []
		},
		{
			action: 'keep your version in a clash the checker found',
			permission: 'doc:read',
			kind: 'clashing',
			run: (_w, s, who, id) => keepFound(db(), who, id, input(s, who), NOW),
			worked: ok,
			writes: () => [{ type: 'clash.kept' }]
		},
		{
			action: 'accept the other version in a clash the checker found',
			permission: 'doc:read',
			kind: 'clashing',
			run: (_w, s, who, id) => acceptFound(db(), who, id, input(s, who), NOW),
			worked: ok,
			writes: () => [{ type: 'clash.accepted' }]
		},
		{
			action: 'say a clash the checker found is not one',
			permission: 'doc:read',
			kind: 'clashing',
			run: (_w, s, who, id) =>
				notAClash(
					db(),
					who,
					id,
					{ ...input(s, who), reason: 'They are about different days.' },
					NOW
				),
			worked: ok,
			writes: () => [{ type: 'clash.not_a_clash', reason: 'They are about different days.' }]
		},
		{
			action: 'ask for a combined version of a clash the checker found',
			permission: 'doc:read',
			kind: 'clashing',
			run: (_w, s, who, id) =>
				askForCombined(db(), who, id, { clashId: mine(s, who).clashId }, NOW),
			worked: ok,
			writes: () => [{ type: 'clash.combine_asked' }]
		},
		// doc:edit
		{
			action: 'write a version of your own in a clash the checker found',
			permission: 'doc:edit',
			kind: 'clashing',
			run: (_w, s, who, id) =>
				proposeFound(db(), who, id, { ...input(s, who), words: '3. Lock the door at night' }, NOW),
			worked: ok,
			writes: () => [{ type: 'clash.combined' }]
		},
		{
			action: 'take a suggestion of wording',
			permission: 'doc:edit',
			kind: 'clashing',
			run: (_w, s, who, id) => takeSuggestion(db(), who, id, s.found!.suggestionId, NOW),
			worked: ok,
			writes: () => [{ type: 'suggestion.taken' }]
		},
		{
			action: 'edit a suggestion of wording',
			permission: 'doc:edit',
			kind: 'clashing',
			run: (_w, s, who, id) => editSuggestion(db(), who, id, s.found!.suggestionId, NOW),
			worked: ok,
			// It becomes the person's own draft: no entry.
			writes: () => []
		},
		{
			action: 'ignore a suggestion of wording',
			permission: 'doc:edit',
			kind: 'clashing',
			run: (_w, s, who, id) => ignoreSuggestion(db(), who, id, s.found!.suggestionId, NOW),
			worked: ok,
			writes: () => [{ type: 'suggestion.ignored' }]
		},
		{
			action: 'open the editor',
			permission: 'doc:edit',
			kind: 'open',
			run: (_w, _s, who, id) => openEditor(db(), who, id),
			worked: found,
			writes: () => []
		},
		{
			action: 'save a draft',
			permission: 'doc:edit',
			kind: 'open',
			run: (_w, _s, who, id) => saveDraft(db(), who, id, { text: CHANGED, baseVersion: 1 }, NOW),
			worked: ok,
			// A draft is the author's own workspace (ADR-0018): it writes no entry.
			writes: () => [],
			proof: async (w, s) => {
				expect((await openEditor(db(), s.holder, s.id))!.draft?.text).toBe(CHANGED);
			}
		},
		{
			action: 'submit a change',
			permission: 'doc:edit',
			kind: 'drafted',
			run: submitIt,
			worked: ok,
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
			worked: ok,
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
			worked: ok,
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
			worked: ok,
			writes: () => [
				{
					type: 'change.answered',
					submissionId: expect.any(String) as string,
					before: null,
					after: 'object',
					reason: 'It is too early for this.'
				}
			]
		},
		// doc:delete
		{
			action: 'archive',
			permission: 'doc:delete',
			kind: 'open',
			run: (_w, _s, who, id) => archiveDocument(db(), who, id, { reason: 'Out of date' }, NOW),
			worked: ok,
			writes: () => [{ type: 'document.archived', reason: 'Out of date' }]
		},
		{
			action: 'restore',
			permission: 'doc:delete',
			kind: 'archived',
			run: (_w, _s, who, id) => restoreDocument(db(), who, id, { reason: 'Needed again' }, NOW),
			worked: ok,
			writes: () => [{ type: 'document.restored', reason: 'Needed again' }]
		}
	];

	for (const permission of ['doc:read', 'doc:edit', 'doc:approve', 'doc:delete'] as const) {
		describe(permission, () => {
			for (const row of table.filter((r) => r.permission === permission)) {
				describe(row.action, () => {
					it('works for someone holding it, and writes its entries with their label and the time', async () => {
						const s = await world.scene(permission, row.kind);
						const last = await world.lastEventId();
						const who = s.holder;
						expect(row.worked(await row.run(world, s, who, s.id))).toBe(true);
						const written = await world.eventsAfter(last);
						const wanted = row.writes(s);
						// Every entry belongs to this team's document, names a label, and carries the moment it was given.
						const labels = new Set([await world.labelOf(who), 'Kairan']);
						for (const e of written) {
							expect(e).toMatchObject({
								documentId: s.id,
								organizationId: s.orgId,
								viaAgent: false
							});
							expect(e.at.getTime()).toBe(NOW.getTime());
							expect(labels.has(e.actorLabel)).toBe(true);
						}
						expect(written.map((e) => e.type)).toEqual(wanted.map((e) => e.type));
						for (const [i, e] of wanted.entries()) expect(written[i]).toMatchObject({ ...e });
						// The first entry is the action's own, under the actor's label.
						if (written[0]) expect(written[0].actorLabel).toBe(await world.labelOf(who));
						await row.proof?.(world, s);
					});

					it('is refused to someone with every other permission, changing nothing and writing nothing', async () => {
						const s = await world.scene(permission, row.kind);
						const before = await world.state();
						const got = await row.run(world, s, s.lacking, s.id);
						expect(row.worked(got)).toBe(false);
						expect(await world.state()).toBe(before);
					});

					it('gives a stranger, a removed member and an unknown id the answer a missing document gets', async () => {
						const s = await world.scene(permission, row.kind);
						const before = await world.state();
						const missing = await row.run(world, s, s.holder, world.missing());
						expect(row.worked(missing)).toBe(false);
						for (const outsider of [s.stranger, s.removed, await world.person()]) {
							expect(await row.run(world, s, outsider, s.id)).toEqual(missing);
						}
						// A document id that is not an id at all gets it too.
						expect(await row.run(world, s, s.holder, 'not-an-id')).toEqual(missing);
						expect(await world.state()).toBe(before);
						// Refusals name no document: where there is a problem, it is the same words.
						if (missing && typeof missing === 'object' && 'problem' in missing)
							expect((missing as { problem: string }).problem).toBe(NOT_FOUND);
					});
				});
			}
		});
	}

	it("breaking a tie in a clash the checker found is the team owner's alone: no permission is enough", async () => {
		const s = await world.scene('doc:edit', 'clashing');
		const tie = (who: string, id = s.id) =>
			breakFoundTie(
				db(),
				who,
				id,
				{ clashId: s.found!.holder.clashId, seen: s.found!.seenBoth, take: 'other' },
				NOW
			);
		// A member holding all four permissions is no one to settle it.
		const made = await createRole(db(), s.owner, { name: 'Everything', permissions: ALL }, NOW);
		if (!made.ok) throw new Error(made.problem);
		const link = await createInvite(db(), s.owner, made.roleId, NOW);
		if (!link.ok) throw new Error(link.problem);
		const all = await world.person();
		const joined = await joinWithInvite(db(), all, link.token, NOW);
		if (!joined.ok) throw new Error(joined.problem);
		const before = await world.state();
		const refused = await tie(all);
		expect(ok(refused)).toBe(false);
		expect(await tie(s.holder)).toEqual(refused);
		expect(await world.state()).toBe(before);
		// Outsiders, and a document that is not there, get what a missing document gets.
		const missing = await tie(s.holder, world.missing());
		for (const outsider of [s.stranger, s.removed, await world.person()])
			expect(await tie(outsider)).toEqual(missing);
		expect((missing as { problem?: string }).problem).toBe(NOT_FOUND);
		const last = await world.lastEventId();
		expect(ok(await tie(s.owner))).toBe(true);
		const written = await world.eventsAfter(last);
		expect(written.length).toBeGreaterThan(0);
		expect(written[0]!.actorLabel).toBe(await world.labelOf(s.owner));
		for (const e of written) expect(e.at.getTime()).toBe(NOW.getTime());
	});

	it('outsiders find nothing of the document in any list', async () => {
		for (const [permission, kind] of [
			['doc:approve', 'asked'],
			['doc:delete', 'archived'],
			['doc:edit', 'revising'],
			['doc:read', 'placed']
		] as const) {
			const s = await world.scene(permission, kind);
			const nobody = await world.person();
			for (const outsider of [s.stranger, s.removed, nobody]) {
				expect((await listDocumentsFor(db(), outsider)).map((d) => d.id)).not.toContain(s.id);
				expect((await listArchivedFor(db(), outsider))?.map((d) => d.id) ?? []).not.toContain(s.id);
				expect(await linkTargets(db(), outsider, s.orgId)).toEqual([]);
				expect(JSON.stringify(await waitingFor(db(), outsider, NOW))).not.toContain(s.id);
				expect(JSON.stringify(await listDocumentsFor(db(), outsider))).not.toContain(s.id);
				expect([...(await permissionsOn(db(), outsider, s.id))]).toEqual([]);
			}
		}
	});

	it('for doc:read, the one without it holds exactly the other four', async () => {
		const s = await world.scene('doc:read', 'placed');
		expect([...(await permissionsOn(db(), s.lacking, s.id))].sort()).toEqual([
			'doc:approve',
			'doc:delete',
			'doc:edit',
			'doc:override'
		]);
		expect([...(await permissionsOn(db(), s.holder, s.id))]).toEqual(['doc:read']);
	});

	it('archiving and restoring need doc:read as well as doc:delete, as the Archived list does', async () => {
		const s = await world.scene('doc:delete', 'open');
		// A role holding only doc:delete, written straight into the tables: the app never makes one.
		const [made] = await db()
			.insert(role)
			.values({ organizationId: s.orgId, name: 'Delete only', builtIn: false, createdAt: NOW })
			.returning({ id: role.id });
		await db().insert(rolePermission).values({ roleId: made!.id, permission: 'doc:delete' });
		const link = await createInvite(db(), s.owner, made!.id, NOW);
		if (!link.ok) throw new Error(link.problem);
		const blind = await world.person();
		const joined = await joinWithInvite(db(), blind, link.token, NOW);
		if (!joined.ok) throw new Error(joined.problem);
		const held = await permissionsOn(db(), blind, s.id);
		expect(held.has('doc:delete')).toBe(true);
		expect(held.has('doc:read')).toBe(false);
		expect(await listArchivedFor(db(), blind)).toBeNull();

		const before = await world.state();
		const refused = { ok: false, problem: NOT_FOUND };
		expect(await archiveDocument(db(), blind, s.id, {}, NOW)).toEqual(refused);
		expect(await restoreDocument(db(), blind, s.id, {}, NOW)).toEqual(refused);
		expect(await world.state()).toBe(before);
		// Someone who holds both does archive it, and it is in their list.
		expect((await archiveDocument(db(), s.holder, s.id, {}, NOW)).ok).toBe(true);
		expect((await listArchivedFor(db(), s.holder))?.map((d) => d.id)).toEqual([s.id]);
		expect(await restoreDocument(db(), blind, s.id, {}, NOW)).toEqual(refused);
	});
});

/**
 * Every function the action modules export, sorted into one of three lists. A new export fails here until
 * someone decides which it is: an action writes its entry in the record (ADR-0005), a read changes
 * nothing, and the rest are bookkeeping that the record is not meant to hold, each with its reason.
 */
/** The three lists, merged from this file and `classified/*.ts`, checked against what the modules export. */
type Lists = {
	ACTIONS: Set<string>;
	READS: Set<string>;
	BOOKKEEPING: Record<string, string>;
};
function sorted(exported: Set<string>, lists: Lists) {
	const unlisted: string[] = [];
	const twice: string[] = [];
	for (const id of exported) {
		const held = [lists.ACTIONS.has(id), lists.READS.has(id), id in lists.BOOKKEEPING].filter(
			Boolean
		).length;
		if (held === 0) unlisted.push(id);
		if (held > 1) twice.push(id);
	}
	const gone = [...lists.ACTIONS, ...lists.READS, ...Object.keys(lists.BOOKKEEPING)].filter(
		(id) => !exported.has(id)
	);
	return { unlisted, twice, gone };
}

describe('TSK-F9CE98 every exported function of the action modules is classified', () => {
	/**
	 * What each slice of a phase classifies on its own, in `access/classified/<slice>.ts`, so that slices
	 * add a file instead of editing the lists below. Merged with them: a name that lands in two different
	 * lists (ACTIONS in one place, READS in another) fails as "twice"; the same name repeated within one list is
	 * merged without a word, as a Set does.
	 */
	const classified = Object.values(
		import.meta.glob<{ classified: Classified }>('./classified/*.ts', { eager: true })
	).map((m) => m.classified);
	/** The modules this file lists itself: a classified file may add modules, never stand in for one of these. */
	const BUILT_IN: Record<string, () => Promise<unknown>> = {
		'team/index': () => import('#lib/server/team/index.ts'),
		'team/key': () => import('#lib/server/team/key.ts'),
		'accounts/index': () => import('#lib/server/accounts/index.ts'),
		'accounts/delete': () => import('#lib/server/accounts/delete.ts'),
		'access/manage': () => import('#lib/server/access/manage.ts'),
		'rounds/index': () => import('#lib/server/rounds/index.ts'),
		'rounds/settling': () => import('#lib/server/rounds/settling.ts'),
		'rounds/leaving': () => import('#lib/server/rounds/leaving.ts'),
		'rounds/conflicts': () => import('#lib/server/rounds/conflicts.ts'),
		'rounds/pending': () => import('#lib/server/rounds/pending.ts'),
		'rounds/answers': () => import('#lib/server/rounds/answers.ts'),
		'editor/owner': () => import('#lib/server/editor/owner.ts'),
		'editor/new-drafts': () => import('#lib/server/editor/new-drafts.ts'),
		'editor/index': () => import('#lib/server/editor/index.ts'),
		'documents/archive': () => import('#lib/server/documents/archive.ts'),
		'documents/history': () => import('#lib/server/documents/history.ts'),
		'rounds/found': () => import('#lib/server/rounds/found.ts'),
		'rounds/pass': () => import('#lib/server/rounds/pass.ts'),
		'findings/suggestions': () => import('#lib/server/findings/suggestions.ts'),
		'findings/shown': () => import('#lib/server/findings/shown.ts'),
		'agents/tokens': () => import('#lib/server/agents/tokens.ts'),
		'agents/evidence': () => import('#lib/server/agents/evidence.ts')
	};
	const modules: Record<string, () => Promise<unknown>> = {
		...Object.fromEntries(classified.flatMap((c) => Object.entries(c.modules ?? {}))),
		// Last, so a classified file can never replace one of this file's own modules.
		...BUILT_IN
	};

	/** Changes the team, a document or a change: writes its entries through record(), under the actor's label (Kairan's own for what the system does). */
	const ACTIONS = new Set([
		...classified.flatMap((c) => c.ACTIONS ?? []),
		'team/index.createTeam',
		'team/index.renameTeam',
		'team/index.createRole',
		'team/index.updateRole',
		'team/index.deleteRole',
		'team/index.createInvite',
		'team/index.withdrawInvite',
		'team/index.joinWithInvite',
		'team/index.setMemberRole',
		'team/index.endMembership',
		'team/index.removeMember',
		'team/index.createDepartment',
		'team/index.updateDepartment',
		'team/index.deleteDepartment',
		'team/index.addToDepartment',
		'team/index.removeFromDepartment',
		'team/index.setGate',
		'team/key.setTeamKey',
		'team/key.removeTeamKey',
		'accounts/delete.deleteAccount',
		// Both withdraw the account's open access reset links through record(), with an access.reset_withdrawn
		// entry that says why (ADR-0041 rule 2, ADR-0005).
		'accounts/index.recoverWithCode',
		'accounts/index.changePassword',
		'access/manage.setDocumentPlacement',
		'access/manage.shareDocument',
		'access/manage.unshareDocument',
		'rounds/index.advanceDocument',
		'rounds/index.catchUp',
		'rounds/index.catchUpTeam',
		'rounds/index.advanceAll',
		'rounds/index.revise',
		'rounds/index.submitForAgreement',
		'rounds/index.answerChange',
		'rounds/index.takeBack',
		'rounds/index.setRounds',
		'rounds/settling.keepVersion',
		'rounds/settling.takeVersion',
		'rounds/settling.combineVersions',
		'rounds/leaving.sendBackOnLeaving',
		'editor/owner.ownerEdit',
		'editor/index.createDocument',
		'editor/index.submitDraft',
		'documents/archive.archiveDocument',
		'documents/archive.restoreDocument',
		'rounds/found.keepFound',
		'rounds/found.acceptFound',
		'rounds/found.proposeFound',
		'rounds/found.notAClash',
		'rounds/found.breakFoundTie',
		'rounds/found.askForCombined',
		'findings/suggestions.takeSuggestion',
		'findings/suggestions.ignoreSuggestion'
	]);

	/** Changes nothing: reads, checks and builders. A test below holds each to that. */
	const READS = new Set([
		...classified.flatMap((c) => c.READS ?? []),
		'team/index.problem',
		'team/index.isId',
		'team/index.uniqueViolation',
		'team/index.foreignKeyViolation',
		'team/index.ownerOf',
		'team/index.roleIn',
		'team/index.activeMember',
		'team/index.departmentIn',
		'team/index.memberOf',
		'team/index.teamOverview',
		'team/index.previewInvite',
		'team/key.lockFrom',
		'team/key.seal',
		'team/key.unseal',
		'team/key.checkKey',
		'team/key.teamKeyStatus',
		'accounts/index.checkEmail',
		'accounts/index.recoveryCodesLeft',
		'accounts/delete.deletedEmail',
		'accounts/delete.ownerMustWait',
		'rounds/index.gateOf',
		'rounds/index.labelsOf',
		'rounds/index.entry',
		'rounds/index.waitingOn',
		'rounds/index.answersOf',
		'rounds/index.lastRoundOf',
		'rounds/index.authorGone',
		'rounds/index.putTogether',
		'rounds/index.stepsKept',
		'rounds/index.reader',
		'rounds/index.stopped',
		'rounds/index.draftRevises',
		'rounds/conflicts.clashesShown',
		'rounds/pending.documentPending',
		'rounds/pending.waitingFor',
		'rounds/answers.answersGiven',
		'editor/owner.openOwnerEditor',
		'editor/new-drafts.openNewDraft',
		'editor/new-drafts.listNewDrafts',
		'editor/new-drafts.freeTitle',
		'editor/index.mayCreate',
		'editor/index.createPlaces',
		'editor/index.readableLinks',
		'editor/index.openEditor',
		'editor/index.reviewDraft',
		'editor/index.needsAgreement',
		'documents/history.words',
		'documents/history.listed',
		'documents/history.stepsInWords',
		'documents/history.olderFrom',
		'documents/history.documentHistory',
		'team/key.teamKeyFor',
		'rounds/settling.writtenWith',
		'rounds/conflicts.foundClashesShown',
		'rounds/found.seenFor',
		'rounds/found.foundViews',
		'rounds/found.offeredCombine',
		'rounds/found.standingOfFound',
		'findings/suggestions.fittedWords',
		'findings/shown.checksShown',
		'agents/tokens.listTokens',
		'agents/tokens.keyStillWorks',
		'agents/tokens.bearerOf',
		'agents/tokens.checkName',
		'agents/tokens.fingerprintOf',
		'agents/evidence.plain',
		'agents/evidence.wordsShownTo',
		'agents/evidence.checkEvidence'
	]);

	/** Writes, but the record is not meant to hold it. The reason names the decision. */
	const BOOKKEEPING: Record<string, string> = {
		...Object.fromEntries(classified.flatMap((c) => Object.entries(c.BOOKKEEPING ?? {}))),
		'editor/index.saveDraft': 'a draft is its author’s own workspace, ADR-0018 and ADR-0015 rule 5',
		'editor/index.discardDraft':
			'a draft is its author’s own workspace, ADR-0018 and ADR-0015 rule 5',
		'editor/new-drafts.saveNewDraft': 'drafts of new documents are private, ADR-0017',
		'editor/new-drafts.discardNewDraft': 'drafts of new documents are private, ADR-0017',
		'editor/new-drafts.importNewDraft': 'an import is a new draft until it is created, ADR-0017',
		'rounds/index.openAsDraft':
			'picking up a returned change is the author’s workspace; the record already holds what happened, ADR-0018 and ADR-0019 rule 8',
		'rounds/index.letGo':
			'the author lets go of a returned change: its text goes, the record keeps that it went back, ADR-0026 rule 4',
		'rounds/index.keepSteps':
			'the steps of a waiting change, written with the entry of the change that makes them, ADR-0018',
		'rounds/index.forget':
			'a settled change’s text and steps are deleted; its entries stay, ADR-0018 and ADR-0026 rule 4',
		'rounds/leaving.letGoOfAll':
			'a deleted account’s returned changes go with it; the record keeps that they went back, ADR-0026 rule 4',
		'accounts/index.lookupEmail':
			'counts the lookup in the attempt counters (slowdown.ts countLookup), ADR-0003 and ADR-0021 rule 1',
		'accounts/index.signIn': 'sessions and attempt counters, ADR-0003 and ADR-0021 rule 1',
		'accounts/index.createAccount':
			'an account in no team has no record to write in; its sessions and recovery codes are bookkeeping, ADR-0003',
		'accounts/index.readSession': 'a session is renewed or ended, ADR-0003',
		'accounts/index.signOut': 'a session ends, ADR-0003',
		'rounds/index.offerPass':
			'queues a wording pass in the checker’s waiting line (check_entry), inside the record() of the answer that ended the round, ADR-0010 and ADR-0032',
		'rounds/pass.offerPass':
			'queues a wording pass in the checker’s waiting line (check_entry), inside the record() of the answer that ended the round, ADR-0010 and ADR-0032',
		'rounds/pass.enqueueDirectCheck':
			'queues the check of a change that is official at once, inside the record() that made it official, ADR-0010 and ADR-0032 rule 1',
		'rounds/settling.takeStepOut':
			'takes a step out of a waiting change inside the record() of the answer that settles it, which writes its clash.dropped entry, and queues its check again, ADR-0020 and ADR-0032',
		'findings/suggestions.editSuggestion':
			'opens a suggestion as the actor’s own draft, which writes no entry like every draft, ADR-0017 and ADR-0018',
		'agents/tokens.createToken':
			'a personal key: only its SHA-256 is stored, and making one is bookkeeping like a session, ADR-0009 and ADR-0033',
		'agents/tokens.withdrawToken':
			'a key is switched off by its person: bookkeeping like a session ending, ADR-0009 and ADR-0033',
		'agents/tokens.withdrawAll':
			'every key of a deleted account is switched off, inside the deletion that is recorded, ADR-0009 and ADR-0021',
		'agents/tokens.releaseRequest':
			'gives a counted request back when the other count refused it, as a sign-in’s try is given back, ADR-0009 and ADR-0033',
		'agents/tokens.claimRequest':
			'counts a key’s requests in the attempt counters, like a sign-in is counted, ADR-0009 and ADR-0033',
		'agents/tokens.authenticate':
			'looks the key up afresh and writes its last use and the counters: bookkeeping, ADR-0009 and ADR-0033'
	};

	it('puts each export in exactly one list, and every listed name still exists', async () => {
		const exported = new Set<string>();
		for (const [name, load] of Object.entries(modules))
			for (const [key, value] of Object.entries((await load()) as Record<string, unknown>))
				if (typeof value === 'function') exported.add(`${name}.${key}`);
		expect(sorted(exported, { ACTIONS, READS, BOOKKEEPING })).toEqual({
			unlisted: [],
			twice: [],
			gone: []
		});
	});

	it('counts a function listed only in a classified file, and still fails one listed nowhere', () => {
		// editor/index.submitText is listed in access/classified/contract.ts and nowhere in this file.
		expect(classified.length).toBeGreaterThan(0);
		expect(ACTIONS.has('editor/index.submitText')).toBe(true);
		const lists = { ACTIONS: new Set(['a.known']), READS: new Set<string>(), BOOKKEEPING: {} };
		expect(sorted(new Set(['a.known']), lists).unlisted).toEqual([]);
		expect(sorted(new Set(['a.known', 'a.nowhere']), lists).unlisted).toEqual(['a.nowhere']);
		expect(sorted(new Set(['a.known']), { ...lists, READS: new Set(['a.known']) }).twice).toEqual([
			'a.known'
		]);
		expect(sorted(new Set(), lists).gone).toEqual(['a.known']);
	});

	it('lets a classified file only name things: its own new modules, each loaded from the file its name says', () => {
		const sources = import.meta.glob<string>('./classified/*.ts', {
			query: '?raw',
			import: 'default',
			eager: true
		});
		expect(Object.keys(sources).length).toBe(classified.length);
		// A module is named and loaded in one form only: 'a/b': () => import('#lib/server/a/b.ts').
		const LOADER = /'([a-z0-9/-]+)':\s*\(\)\s*=>\s*import\('#lib\/server\/([a-z0-9/-]+)\.ts'\)/g;
		/**
		 * A classified file without its loaders, its comments and the words in its quotes, read left to right in one
		 * pass, so a `//` inside quotes is never taken for a comment. Backticks are left in: a classified file has
		 * no use for them, so any template is code.
		 */
		const bareOf = (raw: string) => {
			const text = raw.replace(LOADER, '');
			let out = '';
			for (let i = 0; i < text.length;) {
				const c = text[i]!;
				if (c === '/' && text[i + 1] === '/') {
					const end = text.indexOf('\n', i);
					i = end === -1 ? text.length : end;
				} else if (c === '/' && text[i + 1] === '*') {
					const end = text.indexOf('*/', i + 2);
					i = end === -1 ? text.length : end + 2;
				} else if (c === "'" || c === '"') {
					let j = i + 1;
					while (j < text.length && text[j] !== c && text[j] !== '\n')
						j += text[j] === '\\' ? 2 : 1;
					out += "''";
					i = j + 1;
				} else {
					out += c;
					i++;
				}
			}
			return out;
		};
		const HEAD = "import type { Classified } from '';";
		/** What a classified file is: its one type import, then a list, with no call, template, function or import. */
		const isList = (bare: string) =>
			bare.startsWith(HEAD) &&
			!/[()`]|=>|\b(function|await|new|import|require|eval)\b/.test(bare.slice(HEAD.length));
		// The check can fail: a list that runs something is seen to, however it is written.
		const file = (body: string) =>
			`import type { Classified } from '#lib/server/actions.fixture.ts';\nexport const classified: Classified = ${body};`;
		expect(isList(bareOf(file("{ READS: ['a.b'] } // (why)")))).toBe(true);
		for (const body of [
			'{ READS: [String(1)] }',
			'{ READS: [`${String(1)}`] }',
			'{ READS: [String.raw`a.b`] }',
			"{ READS: ['a // b', String(1)] }",
			"{ READS: ['a.b'] }; import './runs.ts'"
		])
			expect(isList(bareOf(file(body))), body).toBe(false);
		const seen = new Set<string>();
		for (const [path, raw] of Object.entries(sources)) {
			for (const [, name, file] of raw.matchAll(LOADER)) {
				expect(file, `${path}: ${name}`).toBe(name);
				expect(name! in BUILT_IN, `${path} names ${name}, which this file lists itself`).toBe(
					false
				);
				expect(seen.has(name!), `${name} is in two classified files`).toBe(false);
				seen.add(name!);
			}
			expect(isList(bareOf(raw)), path).toBe(true);
		}
		// Every module a classified file loads is one it names.
		for (const c of classified)
			for (const name of Object.keys(c.modules ?? {})) expect(seen.has(name), name).toBe(true);
	});

	it('gives every piece of bookkeeping its reason, with the ADR it rests on', () => {
		for (const [id, why] of Object.entries(BOOKKEEPING)) expect(why, id).toMatch(/ADR-\d{4}/);
	});

	/** The moves that write: a call to one of these is not a read. */
	const WRITERS = [
		'countLookup',
		'claimTry',
		'claimFailureTries',
		'releaseTry',
		'clearFailures',
		'lockDocument',
		'rewrite'
	];
	const WRITES = /\b(db|tx)\.(insert|update|delete|transaction)\(|\brecord(ForTeam)?\)?\(/;

	it('holds every read to reading: none of them writes, nor calls something that does', async () => {
		// The check can fail: a function that writes is seen to.
		expect(String(answerChange)).toMatch(WRITES);
		const named = [...ACTIONS, ...Object.keys(BOOKKEEPING)].map((id) => id.split('.').pop()!);
		const calls = new RegExp(`\\b(${[...new Set([...named, ...WRITERS])].join('|')})\\)?\\(`);
		for (const [name, load] of Object.entries(modules)) {
			for (const [key, value] of Object.entries((await load()) as Record<string, unknown>)) {
				if (typeof value !== 'function' || !READS.has(`${name}.${key}`)) continue;
				const source = String(value);
				expect(source, `${name}.${key}`).not.toMatch(WRITES);
				// Its own name is not a call to something else (a recursive read).
				expect(source.replace(new RegExp(`function ${key}\\b`), ''), `${name}.${key}`).not.toMatch(
					calls
				);
			}
		}
	});

	/** Modules that match the scan below and are still not actions. Each says why. */
	const NOT_ACTION_MODULES: Record<string, string> = {
		...Object.fromEntries(classified.flatMap((c) => Object.entries(c.NOT_ACTION_MODULES ?? {}))),
		'accounts/demo':
			'seeds a local database when it is first opened (db/index.ts), never in the hosted build',
		'agents/acting':
			'remembers which agent key a request runs under, for record() to mark; writes nothing',
		'accounts/slowdown': 'attempt counters: bookkeeping, ADR-0003 and ADR-0021 rule 1',
		'live/signals':
			'tells people in this process that something is new; carries no text, writes nothing',
		'notices/write':
			'the notices record() writes in the same transaction as the entries they are about, ADR-0005',
		'db/record': 'record() itself: the one writer every action goes through, ADR-0005',
		'db/schema': 'table definitions; the words are in comments',
		'db/postgres': 'a connection address is edited, not a row',
		'documents/demo': 'the demo seed, which writes its own entries through record()',
		'editor/rewrite':
			'builds the entries and the write for submitDraft, ownerEdit and a settled change; run inside their record()',
		'management/ops':
			"the project board (board.db) the dashboard writes, not Kairan's record; dev only",
		'jobs/run': 'one row for each time a job ran (job_run), ADR-0010',
		'rounds/clash-core':
			'works out the clashes among waiting changes from what is stored; only reads',
		'rounds/merge': 'a hash is updated, no row',
		'session-cookie': 'a cookie is deleted, no row',
		'checks/kick':
			'only starts the worker; the one delete is of a kick that has answered, from a set in memory, no row, ADR-0010',
		'checks/line':
			'the clash checker’s waiting line (check_entry): queue bookkeeping, written inside the record() of the change it checks, ADR-0010',
		'checks/worker':
			'the checker’s worker: takes and finishes entries of its waiting line, and writes what it found through checks/write; no person calls it, ADR-0010 and ADR-0032',
		'agents/drafts':
			'takes back an assistant’s own just-saved draft, only while unchanged: a draft is its author’s workspace, ADR-0018',
		'notices/read':
			'lists a person’s notices, marks them read or picked up (read_at, picked_up_at) and moves a key’s get_updates marker (agent_token.marker): bookkeeping, ADR-0024 and ADR-0033',
		'notices/activity':
			'counts what people did on the reader’s documents for the Dashboard’s chart; only reads, and names record() in a comment',
		'live/supabase':
			'sends a content-free signal to each person’s own private channel after a commit (realtime.send): no state, ADR-0024',
		'live/pass': 'signs a five-minute pass for the person’s own channel; writes nothing, ADR-0024',
		'mcp/handler':
			'the /mcp endpoint: counts a key’s open streams in memory and frees them; its database writes are the key’s counters in agents/tokens, ADR-0033',
		'notices/settings':
			'how a person wants each kind of notice, their own setting: bookkeeping, ADR-0024',
		'notices/daily':
			'marks notices as put in the daily summary (summarised_at) and sends one signal: bookkeeping, ADR-0024',
		'email/outbox':
			'the laptop’s stand-in for a mail service: the emails a computer would have sent, bookkeeping, ADR-0024',
		'email/sweep':
			'marks notices as emailed and reminders as sent (emailed_at, reminder_sent): bookkeeping, ADR-0024',
		'checks/write':
			'the worker’s one record() of a check, under the checker’s label, and its lease bookkeeping; no person calls it, ADR-0032'
	};

	it('finds every module that writes, so a new one cannot slip past the lists', () => {
		const sources = import.meta.glob<string>('/src/lib/server/**/*.ts', {
			query: '?raw',
			import: 'default',
			eager: true
		});
		const unknown: string[] = [];
		let scanned = 0;
		for (const [path, source] of Object.entries(sources)) {
			if (/\.(test|fixture)\.ts$/.test(path) || path.includes('/access/classified/')) continue;
			scanned++;
			const name = path.replace('/src/lib/server/', '').replace(/\.ts$/, '');
			if (!/\.(insert|update|delete)\(|record(ForTeam)?\(|\b(INSERT|UPDATE|DELETE)\b/.test(source))
				continue;
			if (name in modules || name in NOT_ACTION_MODULES) continue;
			unknown.push(name);
		}
		expect(scanned).toBeGreaterThan(40);
		expect(unknown).toEqual([]);
		for (const [name, why] of Object.entries(NOT_ACTION_MODULES)) {
			expect(why.length, name).toBeGreaterThan(10);
			expect(Object.keys(sources), name).toContain(`/src/lib/server/${name}.ts`);
		}
	});
});
