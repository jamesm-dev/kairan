/**
 * Teams for the tests of "every action: its permission, its event, its label" (TSK-D158DB, TSK-F9CE98,
 * TSK-806386). A scene is one team with one document and a person for every way of meeting a permission:
 * holding it, holding every other permission but not it, having been removed, and belonging to another
 * team. Not part of the app.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { permissionsOn } from '#lib/server/access/index.ts';
import type { Permission } from '#lib/permissions.ts';
import {
	documentDepartment,
	documentShare,
	section,
	submissionStep,
	role,
	rolePermission,
	document,
	draft,
	event,
	membership,
	organization,
	submission,
	submissionAnswer
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { archiveDocument } from '#lib/server/documents/archive.ts';
import { openAsDraft } from '#lib/server/rounds/index.ts';
import { at, shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import {
	createInvite,
	joinWithInvite,
	createRole,
	removeMember,
	teamOverview,
	updateRole
} from '#lib/server/team/index.ts';

export { at, T0, TEXT };
/** The text a change makes, and the draft that holds it. */
export const CHANGED = TEXT.replace('Count the till', 'Count the till twice');
/** The moment every action of a test is done at. */
export const NOW = at(2);
export const ALL: Permission[] = ['doc:read', 'doc:edit', 'doc:approve', 'doc:delete'];

/** What a scene is made for. */
export type Kind =
	/** An open document, nothing waiting. */
	| 'open'
	/** A gated document with an author's change waiting, and the people asked about it. */
	| 'asked'
	/** A gated document with the author's change waiting and open as their draft. */
	| 'revising'
	/** An open document with a draft saved by everyone who may be asked to submit. */
	| 'drafted'
	/** The document is archived, by someone holding doc:delete. */
	| 'archived'
	/** For doc:read: the others hold the other three permissions, written straight into the tables. */
	| 'placed';

export type Scene = {
	kind: Kind;
	/** The team's id, and its owner. */
	orgId: string;
	owner: string;
	/** The document. */
	id: string;
	/** Holds the permission under test (and what reading needs). */
	holder: string;
	/** Holds every other permission, and not that one. */
	lacking: string;
	/** Held it, and was removed from the team. */
	removed: string;
	/** The owner of another team. */
	stranger: string;
	/** The author of the waiting change, where there is one. */
	author: string | null;
	/** The drafts saved before the action, by person: what a submit carries. */
	saved: Map<string, { baseVersion: number; savedAt: string }>;
};

export function actionWorld(db: () => Db) {
	const kit = shops(db);
	let roles = 0;

	/** A member of the team with a made role of exactly these permissions (reading comes with any). */
	const member = async (
		s: { owner: string; join: (role: string) => Promise<string> },
		p: Permission[]
	) => {
		const made = await createRole(db(), s.owner, { name: `Mix ${++roles}`, permissions: p }, T0);
		if (!made.ok) throw new Error(made.problem);
		return { id: await s.join(`Mix ${roles}`), roleId: made.roleId };
	};

	/** A scene for the permission under test: `holder` has it, `lacking` has the other three. */
	async function scene(permission: Permission, kind: Kind): Promise<Scene> {
		const others = ALL.filter((p) => p !== permission);
		const gated = kind === 'asked' || kind === 'revising';
		const s = await kit.shop([], { gated });
		const stranger = (await kit.shop([], { gated: false })).owner;
		const saved = new Map<string, { baseVersion: number; savedAt: string }>();
		let holder: string;
		let lacking: string;
		let removed: string;
		let author: string | null = null;

		if (kind === 'placed') {
			// Reading is what the others lack: a role written straight into the tables with every other
			// permission and not doc:read (the app never makes one), on a document in no department.
			holder = await s.join('Viewer');
			removed = await s.join('Viewer');
			const [made] = await db()
				.insert(role)
				.values({ organizationId: s.orgId, name: 'No reading', builtIn: false, createdAt: T0 })
				.returning({ id: role.id });
			await db()
				.insert(rolePermission)
				.values(others.map((permission) => ({ roleId: made!.id, permission })));
			const link = await createInvite(db(), s.owner, made!.id, T0);
			if (!link.ok) throw new Error(link.problem);
			lacking = await kit.person();
			const joined = await joinWithInvite(db(), lacking, link.token, T0);
			if (!joined.ok) throw new Error(joined.problem);
			const held = [...(await permissionsOn(db(), lacking, s.id))].sort();
			if (held.join() !== [...others].sort().join())
				throw new Error(`lacking holds ${held.join()}, not ${others.join()}`);
			const gone = await removeMember(db(), s.owner, removed, T0);
			if (!gone.ok) throw new Error(gone.problem);
			return {
				kind,
				orgId: s.orgId,
				owner: s.owner,
				id: s.id,
				holder,
				lacking,
				removed,
				stranger,
				author,
				saved
			};
		}

		const asking = kind === 'asked' || kind === 'revising';
		// Where the permission is what a change waits on, the person without it holds it until they have acted.
		const holding = await member(s, kind === 'revising' ? ['doc:edit'] : [permission]);
		const lackingRole = await member(s, asking ? ALL : others);
		const removing = await member(s, kind === 'revising' ? ['doc:edit'] : [permission]);
		holder = holding.id;
		lacking = lackingRole.id;
		removed = removing.id;

		if (kind === 'asked') {
			// Someone who may only write submits; everyone who may approve is asked at once.
			author = (await member(s, ['doc:edit'])).id;
			const sent = await kit.submit(s, author, CHANGED, 'It was wrong on Friday.', T0);
			if (!sent.ok) throw new Error(sent.problem);
		}
		if (kind === 'revising') {
			// Someone else approves, so every change waits; each person has sent one and opened it again.
			await s.join('Approver');
			const lines = ['Open the shop', 'Count the till', 'Lock the door'];
			for (const [i, who] of [holder, lacking, removed].entries()) {
				const sent = await kit.submit(
					s,
					who,
					TEXT.replace(lines[i]!, `${lines[i]!} again`),
					'It was wrong on Friday.',
					T0
				);
				if (!sent.ok) throw new Error(sent.problem);
				const change = (await kit.changes(s)).find((c) => c.accountId === who)!;
				const opened = await openAsDraft(db(), who, s.id, change.id, at(1));
				if (!opened.ok) throw new Error(opened.problem);
				saved.set(who, { baseVersion: 1, savedAt: at(1).toISOString() });
			}
		}
		if (kind === 'drafted') {
			// Everyone has a draft ready, so only the permission stands between them and the submit.
			for (const who of [holder, lacking, removed]) {
				await db()
					.insert(draft)
					.values({
						documentId: s.id,
						accountId: who,
						baseVersion: 1,
						text: CHANGED,
						savedAt: at(1),
						submissionId: null
					});
				saved.set(who, { baseVersion: 1, savedAt: at(1).toISOString() });
			}
		}
		if (asking) {
			// Had it, then lost it: only the permission stands between them and the action.
			const lost = await updateRole(db(), s.owner, lackingRole.roleId, { permissions: others }, T0);
			if (!lost.ok) throw new Error(lost.problem);
		}
		if (kind === 'archived') {
			const keeper = await member(s, ['doc:delete']);
			const done = await archiveDocument(db(), keeper.id, s.id, {}, at(1));
			if (!done.ok) throw new Error(done.problem);
		}
		const gone = await removeMember(db(), s.owner, removed, T0);
		if (!gone.ok) throw new Error(gone.problem);
		return {
			kind,
			orgId: s.orgId,
			owner: s.owner,
			id: s.id,
			holder,
			lacking,
			removed,
			stranger,
			author,
			saved
		};
	}

	/** Everything the actions could change, as text: equal before and after a refusal. */
	async function state(): Promise<string> {
		const rows = {
			event: await db().select().from(event).orderBy(asc(event.id)),
			document: await db().select().from(document).orderBy(asc(document.id)),
			draft: await db().select().from(draft).orderBy(asc(draft.documentId), asc(draft.accountId)),
			submission: await db().select().from(submission).orderBy(asc(submission.id)),
			answer: await db()
				.select()
				.from(submissionAnswer)
				.orderBy(asc(submissionAnswer.submissionId), asc(submissionAnswer.accountId)),
			organization: await db().select().from(organization).orderBy(asc(organization.id)),
			membership: await db().select().from(membership).orderBy(asc(membership.id)),
			section: await db().select().from(section).orderBy(asc(section.id)),
			step: await db()
				.select()
				.from(submissionStep)
				.orderBy(asc(submissionStep.submissionId), asc(submissionStep.place)),
			placed: await db()
				.select()
				.from(documentDepartment)
				.orderBy(asc(documentDepartment.documentId), asc(documentDepartment.departmentId)),
			shared: await db()
				.select()
				.from(documentShare)
				.orderBy(asc(documentShare.documentId), asc(documentShare.accountId))
		};
		return JSON.stringify(rows);
	}

	/** The label a person has in their team. */
	const labelOf = async (accountId: string) =>
		(
			await db()
				.select({ label: membership.label })
				.from(membership)
				.where(and(eq(membership.accountId, accountId), isNull(membership.removedAt)))
		)[0]?.label ??
		(
			await db()
				.select({ label: membership.label })
				.from(membership)
				.where(eq(membership.accountId, accountId))
		)[0]!.label;

	const eventsAfter = async (lastId: number, documentId?: string) =>
		(await db().select().from(event).orderBy(asc(event.id))).filter(
			(e) => e.id > lastId && (documentId === undefined || e.documentId === documentId)
		);
	const lastEventId = async () =>
		(await db().select().from(event).orderBy(asc(event.id))).at(-1)?.id ?? 0;
	const missing = () => randomUUID();

	return { ...kit, scene, state, labelOf, eventsAfter, lastEventId, missing, teamOverview };
}
