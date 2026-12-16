import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { fromSections, splitBlocks } from '#lib/documents/markdown/index.ts';
import { setDocumentPlacement, shareDocument } from '#lib/server/access/manage.ts';
import { record } from '#lib/server/db/record.ts';
import { account, document, section } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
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

/**
 * Three more people in HR, made up like the rest (`.test` addresses, local copies and tests only), so
 * the activity document has five people's changes (ADR-0018 rule 8).
 */
export const ACTIVITY_PEOPLE = [
	{ email: 'writer@kairan.test', role: 'Editor', departments: ['HR'] },
	{ email: 'trainer@kairan.test', role: 'Editor', departments: ['HR'] },
	{ email: 'lead@kairan.test', role: 'Editor', departments: ['HR'] }
] as const;

/** The other demo team, so the local copy shows that one team never sees another's documents. */
export const DEMO_OTHER_ACCOUNT = { email: 'other@kairan.test', password: 'demo-password' };

const doc = (n: number) => `00000000-0000-4000-8000-000000000${n}`;

type DemoDocument = {
	id: string;
	title: string;
	heading: string;
	steps: string[];
	/** The whole Markdown instead of the heading and steps. */
	markdown?: string;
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

type Part = { kind: 'heading' | 'step'; text: string };
const heading = (text: string): Part => ({ kind: 'heading', text });
const step = (text: string): Part => ({ kind: 'step', text });

/** A long HR document that five people and the owner changed over three weeks, for its History. */
export const ACTIVITY_DOCUMENT = { id: doc(107), title: 'New starter checklist' };
const ACTIVITY_START: Part[] = [
	heading('Before the first day'),
	step('Send the welcome email a week ahead'),
	step('Order the laptop and a phone'),
	step('Create the email and chat accounts'),
	step('Add the new starter to the payroll system'),
	step('Book a desk near the team'),
	heading('First day'),
	step('Meet at reception at 9:00'),
	step('Give a tour of the office'),
	step('Hand over the laptop and the door badge'),
	step('Go through the fire safety rules'),
	step('Have lunch with the team'),
	heading('First week'),
	step('Set up a short meeting with each team lead'),
	step('Read the holiday rules'),
	step('Finish the online security training'),
	step('Agree the goals for the first month'),
	step('Ask how the week went on Friday')
];

const reword = (parts: Part[], from: string, to: string) =>
	parts.map((p) => (p.text === from ? { ...p, text: to } : p));
const drop = (parts: Part[], text: string) => parts.filter((p) => p.text !== text);
const insertAfter = (parts: Part[], text: string, added: Part) => {
	const at = parts.findIndex((p) => p.text === text);
	return [...parts.slice(0, at + 1), added, ...parts.slice(at + 1)];
};

/** Each change: who made it, how long ago, why, and what it did to the steps. The owner's is direct. */
const ACTIVITY_CHANGES: {
	email: string;
	hoursAgo: number;
	reason: string;
	change: (parts: Part[]) => Part[];
}[] = [
	{
		email: 'writer@kairan.test',
		hoursAgo: 18 * 24 - 2,
		reason: 'New starters kept asking where to go on the first morning.',
		change: (p) =>
			reword(
				p,
				'Send the welcome email a week ahead',
				'Send the welcome email a week ahead, with the start time, the address and who to ask for'
			)
	},
	{
		email: 'trainer@kairan.test',
		hoursAgo: 14 * 24 + 3,
		reason: 'Training starts in the first week now, and everyone gets a buddy.',
		change: (p) =>
			insertAfter(
				insertAfter(
					p,
					'Finish the online security training',
					step('Book the first training session for day three')
				),
				'Agree the goals for the first month',
				step('Pair the new starter with a buddy for the first month')
			)
	},
	{
		email: 'editor@kairan.test',
		hoursAgo: 10 * 24 + 5,
		reason: 'We moved to shared desks, and only the sales team gets a phone.',
		change: (p) =>
			reword(
				drop(p, 'Book a desk near the team'),
				'Order the laptop and a phone',
				'Order the laptop; only the sales team gets a phone'
			)
	},
	{
		email: 'approver@kairan.test',
		hoursAgo: 6 * 24 + 1,
		reason: 'Safety comes before the tour.',
		change: (p) => {
			const safety = p.find((x) => x.text === 'Go through the fire safety rules')!;
			return insertAfter(drop(p, safety.text), 'Meet at reception at 9:00', safety);
		}
	},
	{
		email: 'lead@kairan.test',
		hoursAgo: 3 * 24 - 4,
		reason: 'Reception opens at 9:30 now, and a call on Friday catches problems early.',
		change: (p) =>
			reword(
				reword(p, 'Meet at reception at 9:00', 'Meet at reception at 9:30'),
				'Ask how the week went on Friday',
				'Ask how the week went, in a short call on Friday afternoon'
			)
	},
	{
		email: 'writer@kairan.test',
		hoursAgo: 20,
		reason: 'Payroll closes on the 20th: anyone added later is paid a month late.',
		change: (p) =>
			reword(
				p,
				'Add the new starter to the payroll system',
				'Add the new starter to payroll before the 20th of the month'
			)
	},
	{
		email: DEMO_ACCOUNT.email,
		hoursAgo: 5,
		// None given: the record says it was edited directly by the owner.
		reason: '',
		change: (p) =>
			reword(
				p,
				'Give a tour of the office',
				'Give a tour of the office, and show where the first aid kit is'
			)
	}
];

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
		spec.markdown ??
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

/** Brings one made-up person into the team, through an invite link as anyone joins, and their departments. */
async function joinDemoPerson(
	db: Db,
	ownerId: string,
	person: { email: string; role: string; departments: readonly string[] },
	now: Date
): Promise<void> {
	const overview = await teamOverview(db, ownerId, now);
	if (!overview) return;
	const id = await demoAccountId(db, person.email, now);
	if (!id || (await memberOf(db, id))) return;
	const roleId = overview.roles.find((r) => r.name === person.role)?.id ?? '';
	const link = await createInvite(db, ownerId, roleId, now);
	if (!link.ok) return;
	const joined = await joinWithInvite(db, id, link.token, now);
	// The link has done its work: no stray open links on the demo Team page.
	await withdrawInvite(db, ownerId, link.inviteId, now);
	if (!joined.ok) return;
	for (const name of person.departments) {
		const departmentId = overview.departments.find((d) => d.name === name)?.id;
		if (departmentId) await addToDepartment(db, ownerId, departmentId, id, now);
	}
}

/**
 * The activity document, once: its people join HR, the owner writes it three weeks back and places it
 * in HR, then each change goes in as anyone's does, saved as a draft and submitted with its reason.
 * Stops quietly at the first change that does not go in; the tests say whether all of them did.
 */
async function seedActivityDocument(db: Db, ownerId: string, now: Date): Promise<void> {
	if ((await db.$count(document, eq(document.id, ACTIVITY_DOCUMENT.id))) > 0) return;
	const me = await memberOf(db, ownerId);
	const overview = await teamOverview(db, ownerId, now);
	const hr = overview?.departments.find((d) => d.name === 'HR');
	// A local copy whose HR was renamed or removed gets neither the people nor the document.
	if (!me || !hr) return;
	for (const person of ACTIVITY_PEOPLE) await joinDemoPerson(db, ownerId, person, now);

	const hour = 60 * 60 * 1000;
	const start = new Date(now.getTime() - 21 * 24 * hour);
	const spec = { ...ACTIVITY_DOCUMENT, heading: '', steps: [], departments: ['HR'] };
	const made = await makeDemoDocument(
		db,
		me.organizationId,
		me.label,
		{ ...spec, markdown: fromSections(ACTIVITY_START) },
		start
	);
	if (!made) return;
	await setDocumentPlacement(
		db,
		ownerId,
		ACTIVITY_DOCUMENT.id,
		{ departmentIds: [hr.id], confirmed: true },
		start
	);

	let parts = ACTIVITY_START;
	let version = 1;
	for (const c of ACTIVITY_CHANGES) {
		const [who] = await db
			.select({ id: account.id })
			.from(account)
			.where(eq(account.email, c.email));
		if (!who) return;
		const at = new Date(now.getTime() - c.hoursAgo * hour);
		parts = c.change(parts);
		const text = fromSections(parts);
		if (c.email === DEMO_ACCOUNT.email) {
			const edited = await ownerEdit(
				db,
				ownerId,
				ACTIVITY_DOCUMENT.id,
				{ text, baseVersion: version, reason: c.reason },
				at
			);
			if (!edited.ok) return;
			version = edited.version;
			continue;
		}
		const saved = await saveDraft(
			db,
			who.id,
			ACTIVITY_DOCUMENT.id,
			{ text, baseVersion: version },
			at
		);
		if (!saved.ok) return;
		const done = await submitDraft(
			db,
			who.id,
			ACTIVITY_DOCUMENT.id,
			{ reason: c.reason, baseVersion: version, savedAt: at.toISOString() },
			at
		);
		if (!done.ok) return;
		version = done.version;
	}
}

/** Gives the demo owner a team with three roles, four people and three departments, once. */
async function seedDemoTeam(db: Db, ownerId: string, now: Date): Promise<void> {
	if (!(await memberOf(db, ownerId))) {
		const made = await createTeam(db, ownerId, 'Demo team', now);
		if (!made.ok) return;
		const overview = await teamOverview(db, ownerId, now);
		if (!overview) return;
		const roleId = (name: string) => overview.roles.find((r) => r.name === name)?.id ?? '';

		for (const d of DEPARTMENTS)
			await createDepartment(db, ownerId, { name: d.name, roleId: roleId(d.role) }, now);
		for (const person of DEMO_PEOPLE) await joinDemoPerson(db, ownerId, person, now);
	}
	// An older local copy that has the team gets the documents, the activity document's three people
	// and the other team now.
	await seedDemoDocuments(db, ownerId, now);
	await seedActivityDocument(db, ownerId, now);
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
