import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { splitBlocks } from '#lib/documents/markdown/index.ts';
import { setDocumentPlacement, shareDocument } from '#lib/server/access/manage.ts';
import { record } from '#lib/server/db/record.ts';
import { account, document, section } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import {
	addToDepartment,
	createDepartment,
	createInvite,
	createTeam,
	joinWithInvite,
	memberOf,
	teamOverview,
	withdrawInvite
} from '#lib/server/team/index.ts';
import { createAccount, signOut } from './index.ts';

/** The account a local copy opens with. Never reaches the production build (see db/index.ts). */
export const DEMO_ACCOUNT = { email: 'demo@kairan.test', password: 'demo-password' };

/** The rest of the local demo team: the owner is DEMO_ACCOUNT, an approver. */
export const DEMO_PEOPLE = [
	{ email: 'viewer@kairan.test', role: 'Viewer', departments: ['Sales'] },
	{ email: 'editor@kairan.test', role: 'Editor', departments: ['HR'] },
	{ email: 'approver@kairan.test', role: 'Approver', departments: ['HR', 'Sales'] }
] as const;

const DEPARTMENTS = [
	{ name: 'HR', role: 'Editor' },
	{ name: 'Sales', role: 'Viewer' }
] as const;

/** The other demo team, so the local copy shows that one team never sees another's documents. */
export const DEMO_OTHER_ACCOUNT = { email: 'other@kairan.test', password: 'demo-password' };

const doc = (n: number) => `00000000-0000-4000-8000-000000000${n}`;

type DemoDocument = {
	id: string;
	title: string;
	heading: string;
	steps: string[];
	/** Markdown after the steps: links to other documents of the team, a callout. */
	after?: string;
	/** Department names; none = the whole team. */
	departments: string[];
	share?: { email: string; role: string };
};

const DEMO_DOCUMENTS: DemoDocument[] = [
	{
		id: doc(101),
		title: 'Holiday requests',
		heading: 'Asking for time off',
		steps: [
			'Ask at least two weeks ahead, in writing',
			'The manager answers within three working days',
			'HR adds the days to the shared calendar'
		],
		departments: ['HR']
	},
	{
		id: doc(102),
		title: 'Price list',
		heading: 'Quoting a customer',
		steps: [
			'Start from the current list price',
			'Round to the nearest whole euro',
			'Send the quote as a PDF, never as a screenshot'
		],
		departments: ['Sales']
	},
	{
		id: doc(103),
		title: 'Expense claims',
		heading: 'Getting money back',
		steps: [
			'Photograph every receipt on the day',
			'File the claim before the end of the month',
			'Finance pays within ten working days'
		],
		after: 'Going away for work? Ask for the days first: see [[Holiday requests]].\n',
		departments: ['HR', 'Sales']
	},
	{
		id: doc(104),
		title: 'Office opening hours',
		heading: 'When the office is open',
		steps: ['Open from 8:30 to 17:30 on weekdays', 'Closed on public holidays'],
		departments: []
	},
	{
		id: doc(105),
		title: 'Discount approvals',
		heading: 'Giving a discount',
		steps: [
			'Up to 5 percent: the salesperson decides',
			'Above 5 percent: ask the sales lead first',
			'Write the reason on the quote'
		],
		after:
			'> [!WARNING]\n> Never promise a discount to a customer before it is approved.\n\n' +
			'Start from the [[Price list]].\n',
		departments: ['Sales'],
		share: { email: 'editor@kairan.test', role: 'Viewer' }
	},
	{
		id: doc(106),
		title: 'Board meeting notes',
		heading: 'Last meeting',
		steps: [
			'Review the quarter against the plan',
			'Agree the hiring budget for next year',
			'Keep these notes inside Leadership'
		],
		departments: ['Leadership']
	}
];

const OTHER_DOCUMENT: DemoDocument = {
	id: doc(201),
	title: 'Other team checklist',
	heading: 'Closing the day',
	steps: ['Lock the door', 'Switch off the lights'],
	departments: []
};

/** An account's id, making the account (and dropping its session) when the email has none. */
async function demoAccountId(
	db: Db,
	email: string,
	now: Date,
	password = DEMO_ACCOUNT.password
): Promise<string | null> {
	const found = await db.select({ id: account.id }).from(account).where(eq(account.email, email));
	if (found[0]) return found[0].id;
	const result = await createAccount(
		db,
		{ email, password, confirm: password },
		now,
		`seed-${email}`
	);
	if (!result.ok) return null;
	await signOut(db, result.session.token);
	return result.account.id;
}

/** Writes a document of the team with its entries, once: false when its fixed id is already there. */
async function makeDemoDocument(
	db: Db,
	organizationId: string,
	actorLabel: string,
	spec: DemoDocument,
	now: Date
): Promise<boolean> {
	if ((await db.$count(document, eq(document.id, spec.id))) > 0) return false;
	const markdown =
		`## ${spec.heading}\n\n` +
		spec.steps.map((text, i) => `${i + 1}. ${text}\n`).join('') +
		(spec.after ? `\n${spec.after}` : '');
	const sections = splitBlocks(markdown).map((s, position) => ({
		...s,
		position,
		id: randomUUID()
	}));
	await record(
		db,
		[
			{
				documentId: spec.id,
				organizationId,
				type: 'document.created',
				actorLabel,
				at: now,
				after: spec.title
			},
			...sections.map((s) => ({
				documentId: spec.id,
				organizationId,
				sectionId: s.id,
				type: 'section.added',
				actorLabel,
				at: now,
				after: s.text
			}))
		],
		async (tx) => {
			await tx
				.insert(document)
				.values({ id: spec.id, title: spec.title, organizationId, createdAt: now });
			await tx.insert(section).values(
				sections.map(({ id, position, kind, text }) => ({
					id,
					documentId: spec.id,
					position,
					kind,
					text
				}))
			);
		}
	);
	return true;
}

/** The demo documents, with their placement and shares. A document that exists is left exactly as it is. */
async function seedDemoDocuments(db: Db, ownerId: string, now: Date): Promise<void> {
	const me = await memberOf(db, ownerId);
	if (!me) return;
	let overview = await teamOverview(db, ownerId, now);
	if (!overview) return;
	// Leadership holds the board notes and has no members: only the team owner reads them.
	if (!overview.departments.some((d) => d.name === 'Leadership')) {
		const approver = overview.roles.find((r) => r.name === 'Approver');
		if (approver)
			await createDepartment(db, ownerId, { name: 'Leadership', roleId: approver.id }, now);
		overview = (await teamOverview(db, ownerId, now)) ?? overview;
	}
	for (const spec of DEMO_DOCUMENTS) {
		if (!(await makeDemoDocument(db, me.organizationId, me.label, spec, now))) continue;
		const ids = spec.departments
			.map((name) => overview.departments.find((d) => d.name === name)?.id)
			.filter((id): id is string => id !== undefined);
		if (ids.length > 0)
			await setDocumentPlacement(
				db,
				ownerId,
				spec.id,
				{ departmentIds: ids, confirmed: true },
				now
			);
		if (spec.share) {
			const [who] = await db
				.select({ id: account.id })
				.from(account)
				.where(eq(account.email, spec.share.email));
			const roleId = overview.roles.find((r) => r.name === spec.share!.role)?.id;
			if (who && roleId)
				await shareDocument(db, ownerId, spec.id, { accountId: who.id, roleId }, now);
		}
	}
}

/** The second team, with its owner and one document nobody in the demo team can reach. */
async function seedOtherTeam(db: Db, now: Date): Promise<void> {
	const id = await demoAccountId(db, DEMO_OTHER_ACCOUNT.email, now, DEMO_OTHER_ACCOUNT.password);
	if (!id) return;
	if (!(await memberOf(db, id))) await createTeam(db, id, 'Other team', now);
	const me = await memberOf(db, id);
	if (me) await makeDemoDocument(db, me.organizationId, me.label, OTHER_DOCUMENT, now);
}

/** Gives the demo owner a team with three roles, four people and three departments, once. */
async function seedDemoTeam(db: Db, ownerId: string, now: Date): Promise<void> {
	if (!(await memberOf(db, ownerId))) {
		const made = await createTeam(db, ownerId, 'Demo team', now);
		if (!made.ok) return;
		const overview = await teamOverview(db, ownerId, now);
		if (!overview) return;
		const roleId = (name: string) => overview.roles.find((r) => r.name === name)?.id ?? '';

		const departments = new Map<string, string>();
		for (const d of DEPARTMENTS) {
			const done = await createDepartment(
				db,
				ownerId,
				{ name: d.name, roleId: roleId(d.role) },
				now
			);
			if (done.ok) departments.set(d.name, done.departmentId);
		}
		for (const person of DEMO_PEOPLE) {
			const id = await demoAccountId(db, person.email, now);
			if (!id) continue;
			const link = await createInvite(db, ownerId, roleId(person.role), now);
			if (!link.ok) continue;
			const joined = await joinWithInvite(db, id, link.token, now);
			// The link has done its work: no stray open links on the demo Team page.
			await withdrawInvite(db, ownerId, link.inviteId, now);
			if (!joined.ok) continue;
			for (const name of person.departments) {
				const departmentId = departments.get(name);
				if (departmentId) await addToDepartment(db, ownerId, departmentId, id, now);
			}
		}
	}
	// An older local copy that has the team gets the documents (and the other team) now.
	await seedDemoDocuments(db, ownerId, now);
	await seedOtherTeam(db, now);
}

/**
 * Adds the demo account unless its email already has one, and gives it the demo team unless it
 * already belongs to a team. Its recovery codes are shown nowhere. True when the account was new.
 */
export async function seedDemoAccount(db: Db, now: Date): Promise<boolean> {
	const existed = (await db.$count(account, eq(account.email, DEMO_ACCOUNT.email))) > 0;
	const id = await demoAccountId(db, DEMO_ACCOUNT.email, now);
	if (id) await seedDemoTeam(db, id, now);
	return !existed && id !== null;
}
