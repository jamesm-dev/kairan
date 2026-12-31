/** A small team with one document, and its people's changes, for the tests of rounds. Not part of the app. */
import { and, asc, eq } from 'drizzle-orm';
import { account, document, event, organization, submission } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { createDocument, openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { createInvite, createTeam, joinWithInvite, teamOverview } from '#lib/server/team/index.ts';
import { answerChange } from './index.ts';

export const T0 = new Date('2026-12-16T10:00:00Z');
const HOUR = 60 * 60 * 1000;
/** So many hours after T0. */
export const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
export const TEXT = '1. Open the shop\n2. Count the till\n3. Lock the door\n';

let n = 0;

export function shops(db: () => Db) {
	const person = async () => {
		// Nobody signs in here, so no password is hashed.
		const [made] = await db()
			.insert(account)
			.values({ email: `round${++n}@example.com`, passwordHash: 'none', createdAt: T0 })
			.returning({ id: account.id });
		return made!.id;
	};
	/** A team whose open documents are gated, and its "Shop rules". The owner is an approver, as every owner starts. */
	const shop = async (roles: string[], { gated = true } = {}) => {
		const owner = await person();
		const made = await createTeam(db(), owner, `Team ${n}`, T0);
		if (!made.ok) throw new Error(made.problem);
		const orgId = made.member.organizationId;
		const roleId = async (name: string) =>
			(await teamOverview(db(), owner, T0))!.roles.find((r) => r.name === name)!.id;
		const join = async (roleName: string) => {
			const id = await person();
			const link = await createInvite(db(), owner, await roleId(roleName), T0);
			if (!link.ok) throw new Error(link.problem);
			const joined = await joinWithInvite(db(), id, link.token, T0);
			if (!joined.ok) throw new Error(joined.problem);
			return id;
		};
		const people: string[] = [];
		for (const role of roles) people.push(await join(role));
		const doc = await createDocument(
			db(),
			owner,
			{ title: 'Shop rules', text: TEXT, departmentIds: [] },
			at(-100)
		);
		if (!doc.ok) throw new Error(doc.problem);
		if (gated)
			await db().update(organization).set({ gated: true }).where(eq(organization.id, orgId));
		return { owner, orgId, roleId, join, people, id: doc.id };
	};
	type Shop = Awaited<ReturnType<typeof shop>>;

	const textOf = async (s: Shop, id = s.id) => {
		const { official } = (await openEditor(db(), s.owner, id))!;
		return official;
	};
	const versionOf = async (id: string) =>
		(await db().select({ v: document.version }).from(document).where(eq(document.id, id)))[0]!.v;
	/** Saves and submits `text` as a change of `who`. */
	const submit = async (s: Shop, who: string, text: string, reason: string, now: Date) => {
		const baseVersion = await versionOf(s.id);
		const saved = await saveDraft(db(), who, s.id, { text, baseVersion }, now);
		if (!saved.ok) throw new Error(saved.problem);
		return submitDraft(db(), who, s.id, { reason, baseVersion, savedAt: now.toISOString() }, now);
	};
	const changes = (s: Shop) =>
		db()
			.select()
			.from(submission)
			.where(eq(submission.documentId, s.id))
			.orderBy(asc(submission.submittedAt));
	const only = async (s: Shop) => (await changes(s)).at(-1)!;
	const say = async (
		s: Shop,
		who: string,
		answer: 'agree' | 'object',
		now: Date,
		reason = 'It is too early for this.'
	) => {
		const c = (await changes(s)).findLast((x) => x.status === 'waiting')!;
		return answerChange(
			db(),
			who,
			s.id,
			{ submissionId: c.id, revision: c.revision, answer, reason },
			now
		);
	};
	const log = (s: Shop, submissionId: string) =>
		db()
			.select({
				type: event.type,
				who: event.actorLabel,
				at: event.at,
				before: event.before,
				after: event.after,
				reason: event.reason
			})
			.from(event)
			.where(and(eq(event.documentId, s.id), eq(event.submissionId, submissionId)))
			.orderBy(asc(event.id));
	return { person, shop, textOf, versionOf, submit, changes, only, say, log };
}
export type Shop = Awaited<ReturnType<ReturnType<typeof shops>['shop']>>;
