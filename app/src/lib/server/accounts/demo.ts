import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { fromSections, splitBlocks } from '#lib/documents/markdown/index.ts';
import { drain } from '#lib/server/checks/worker.ts';
import { monthStart } from '#lib/server/checks/prices.ts';
import { DEFAULT_CEILINGS, monthUsage, setCheckCap } from '#lib/server/checks/costs.ts';
import { setDocumentPlacement, shareDocument } from '#lib/server/access/manage.ts';
import { record } from '#lib/server/db/record.ts';
import { account, document, freshnessAsk, section } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { setOwner, setSignOff } from '#lib/server/documents/owner.ts';
import { askDue, setFreshness } from '#lib/server/freshness/index.ts';
import { openEditor, saveDraft, submitDraft } from '#lib/server/editor/index.ts';
import { openOwnerEditor, ownerEdit } from '#lib/server/editor/owner.ts';
import { advanceDocument, answerChange, waitingOn } from '#lib/server/rounds/index.ts';
import {
	addToDepartment,
	createDepartment,
	createInvite,
	createTeam,
	joinWithInvite,
	memberOf,
	setGate,
	teamOverview,
	withdrawInvite
} from '#lib/server/team/index.ts';
import { createAccount, signOut } from './index.ts';
import { makeResetLink } from './reset.ts';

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

/** A solo person with no team (ADR-0044 rule 10, TSK-71A656): signs up as anyone may, and reaches only their own documents. */
export const DEMO_SOLO_ACCOUNT = { email: 'solo@kairan.test', password: 'demo-password' };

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
	/** Whole days back it was made, through the same services at that time, so its steps lapse by themselves. */
	madeDaysAgo?: number;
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
		departments: ['Leadership'],
		// Made so long ago that its steps are past their window (the Fresh page). Never made by writing
		// the review time afterwards: the services are given that earlier time.
		madeDaysAgo: 150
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

/**
 * A long HR document that five people and the owner changed over three weeks, for its History, with four
 * changes still waiting, two of which clash over one step (ADR-0018 rule 8).
 */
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

/** The people who may approve on it, the owner among them: a department of their own, with the gate on. */
const PEOPLE_LEADS = {
	name: 'People leads',
	role: 'Approver',
	members: ['approver@kairan.test', 'lead@kairan.test', 'trainer@kairan.test', DEMO_ACCOUNT.email]
};

type Moment = { hoursAgo: number } & (
	| {
			/** Who submits a change, why, and what it does to the steps. The owner's is direct. */
			email: string;
			reason: string;
			change: (parts: Part[]) => Part[];
	  }
	/** From here on changes wait for the People leads. */
	| { gate: true }
	/** Someone answers the change `of` someone else that waits. */
	| { email: string; of: string; objects?: string }
);

/** What happened to it, oldest first. */
const ACTIVITY: Moment[] = [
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
		email: 'writer@kairan.test',
		hoursAgo: 5 * 24 + 4,
		reason: 'Payroll closes on the 20th: anyone added later is paid a month late.',
		change: (p) =>
			reword(
				p,
				'Add the new starter to the payroll system',
				'Add the new starter to payroll before the 20th of the month'
			)
	},
	{ gate: true, hoursAgo: 5 * 24 },
	// Agreed to once its 48 hours were over, 20 hours ago: one agreed, one objected, the owner was silent.
	{
		email: 'lead@kairan.test',
		hoursAgo: 68,
		reason: 'Reception opens at 9:30 now, and a call on Friday catches problems early.',
		change: (p) =>
			reword(
				reword(p, 'Meet at reception at 9:00', 'Meet at reception at 9:30'),
				'Ask how the week went on Friday',
				'Ask how the week went, in a short call on Friday afternoon'
			)
	},
	{ email: 'approver@kairan.test', of: 'lead@kairan.test', hoursAgo: 60 },
	{
		email: 'trainer@kairan.test',
		of: 'lead@kairan.test',
		hoursAgo: 51,
		objects: 'The training room is only free until 10:00, so half an hour later is tight.'
	},
	// Still waiting. The owner has since changed the step it is about.
	{
		email: 'editor@kairan.test',
		hoursAgo: 30,
		reason: 'The last two new starters never saw the second floor.',
		change: (p) =>
			reword(p, 'Give a tour of the office', 'Give a tour of both floors of the office')
	},
	{ email: 'approver@kairan.test', of: 'editor@kairan.test', hoursAgo: 26 },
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
	},
	// Still waiting, with one person for it and one against.
	{
		email: 'writer@kairan.test',
		hoursAgo: 4,
		reason: 'A laptop takes ten days to arrive now.',
		change: (p) =>
			reword(
				p,
				'Order the laptop; only the sales team gets a phone',
				'Order the laptop two weeks ahead; only the sales team gets a phone'
			)
	},
	{ email: 'lead@kairan.test', of: 'writer@kairan.test', hoursAgo: 3 },
	{
		email: 'trainer@kairan.test',
		of: 'writer@kairan.test',
		hoursAgo: 2.5,
		objects: 'Two weeks is too early: the start date often still moves.'
	},
	// Who objected says what they want instead: the two clash over the step until one of them is taken.
	{
		email: 'trainer@kairan.test',
		hoursAgo: 2.25,
		reason: 'One week is enough: the supplier keeps two laptops ready for us.',
		change: (p) =>
			reword(
				p,
				'Order the laptop; only the sales team gets a phone',
				'Order the laptop one week ahead; only the sales team gets a phone'
			)
	},
	// Another one that day: like the one before, it waits for the next round to go out.
	{
		email: 'lead@kairan.test',
		hoursAgo: 2,
		reason: 'People park on the wrong side and get a ticket on day one.',
		change: (p) =>
			insertAfter(
				p,
				'Send the welcome email a week ahead, with the start time, the address and who to ask for',
				step('Say where to park, and register the car')
			)
	}
];

/** The steps of a text `fromSections` wrote, so a change is made on whatever is official by then. */
const partsOf = (text: string): Part[] =>
	splitBlocks(text).map((block) => {
		const line = block.text.trim();
		return block.kind === 'heading'
			? heading(line.replace(/^#+ /, ''))
			: step(line.replace(/^\d+\. /, ''));
	});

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
			...sections.map((s, i) => ({
				documentId: spec.id,
				organizationId,
				sectionId: s.id,
				type: 'section.added',
				actorLabel,
				at: now,
				after: s.text,
				place: i === 0 ? 'first' : sections[i - 1]!.id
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
					text,
					reviewedAt: now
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
		const made = new Date(now.getTime() - (spec.madeDaysAgo ?? 0) * 24 * 60 * 60 * 1000);
		if (!(await makeDemoDocument(db, me.organizationId, me.label, spec, made))) continue;
		const ids = spec.departments
			.map((name) => overview.departments.find((d) => d.name === name)?.id)
			.filter((id): id is string => id !== undefined);
		if (ids.length > 0)
			await setDocumentPlacement(
				db,
				ownerId,
				spec.id,
				{ departmentIds: ids, confirmed: true },
				made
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
 * The activity document, once: its people join HR, the owner writes it three weeks back and places it in
 * HR and with the People leads, who approve there. Then everything in ACTIVITY happens to it as it would
 * to any document: drafts submitted with a reason, answers, the owner's own edit, each at its time.
 * Stops quietly at the first thing that does not work; the tests say whether all of it did.
 */
async function seedActivityDocument(db: Db, ownerId: string, now: Date): Promise<void> {
	const id = ACTIVITY_DOCUMENT.id;
	if ((await db.$count(document, eq(document.id, id))) > 0) return;
	const me = await memberOf(db, ownerId);
	const overview = await teamOverview(db, ownerId, now);
	const hr = overview?.departments.find((d) => d.name === 'HR');
	const approver = overview?.roles.find((r) => r.name === PEOPLE_LEADS.role);
	// A local copy whose HR was renamed or removed gets neither the people nor the document.
	if (!me || !hr || !approver) return;
	for (const person of ACTIVITY_PEOPLE) await joinDemoPerson(db, ownerId, person, now);
	const made = await createDepartment(
		db,
		ownerId,
		{ name: PEOPLE_LEADS.name, roleId: approver.id },
		now
	);
	const leads = made.ok
		? made.departmentId
		: overview?.departments.find((d) => d.name === PEOPLE_LEADS.name)?.id;
	if (!leads) return;
	const idOf = async (email: string) =>
		(await db.select({ id: account.id }).from(account).where(eq(account.email, email)))[0]?.id;
	for (const email of PEOPLE_LEADS.members) {
		const who = await idOf(email);
		if (who) await addToDepartment(db, ownerId, leads, who, now);
	}

	const hour = 60 * 60 * 1000;
	const start = new Date(now.getTime() - 21 * 24 * hour);
	const spec = { ...ACTIVITY_DOCUMENT, heading: '', steps: [], departments: [] };
	const written = { ...spec, markdown: fromSections(ACTIVITY_START) };
	if (!(await makeDemoDocument(db, me.organizationId, me.label, written, start))) return;
	await setDocumentPlacement(
		db,
		ownerId,
		id,
		{ departmentIds: [hr.id, leads], confirmed: true },
		start
	);

	for (const m of ACTIVITY) {
		const at = new Date(now.getTime() - m.hoursAgo * hour);
		if ('gate' in m) {
			await setGate(db, ownerId, { departmentId: leads, on: true }, at);
			continue;
		}
		const who = await idOf(m.email);
		if (!who || !(await happens(db, { ownerId, who, id, m }, at))) return;
	}
}

/** One change or answer in ACTIVITY, made the way anyone makes one. False when it did not work. */
async function happens(
	db: Db,
	{
		ownerId,
		who,
		id,
		m
	}: { ownerId: string; who: string; id: string; m: Exclude<Moment, { gate: true }> },
	at: Date
): Promise<boolean> {
	if ('of' in m) {
		const author = await db.select({ id: account.id }).from(account).where(eq(account.email, m.of));
		const change = (await waitingOn(db, id)).find((w) => w.accountId === author[0]?.id);
		if (!change) return false;
		const answer = m.objects === undefined ? 'agree' : 'object';
		const input = { submissionId: change.id, revision: change.revision, answer, reason: m.objects };
		return (await answerChange(db, who, id, input, at)).ok;
	}
	// What was due by then comes first, so the change is made on the text there was.
	await advanceDocument(db, id, at);
	if (who === ownerId) {
		const editor = await openOwnerEditor(db, ownerId, id);
		if (!editor) return false;
		const text = fromSections(m.change(partsOf(editor.text)));
		const input = { text, baseVersion: editor.version, reason: m.reason };
		return (await ownerEdit(db, ownerId, id, input, at)).ok;
	}
	const editor = await openEditor(db, who, id);
	if (!editor) return false;
	const text = fromSections(m.change(partsOf(editor.official)));
	const baseVersion = editor.document.version;
	if (!(await saveDraft(db, who, id, { text, baseVersion }, at)).ok) return false;
	const input = { reason: m.reason, baseVersion, savedAt: at.toISOString() };
	return (await submitDraft(db, who, id, input, at)).ok;
}

/**
 * A gated onboarding document built from three people's submitted versions, for trying the clash checker:
 * the practice checker flags a change that says "Laptop on day 3" against the line Ana wrote ("day 1").
 * Nothing waits on it and no clash is open when seeding ends (ADR-0032).
 */
export const ONBOARDING_DOCUMENT = { id: doc(108), title: 'Day one handover' };
/** The line the demo plays on, and the person who last edited it. */
export const ONBOARDING_LINE = { text: 'Laptop on day 1', editor: 'writer@kairan.test' };
const ONBOARDING_START: Part[] = [
	heading('Day one'),
	step('Welcome the new starter at reception'),
	step('Show the desk')
];
const ONBOARDING_TEAM = {
	name: 'Onboarding',
	role: 'Approver',
	members: [
		'writer@kairan.test',
		'trainer@kairan.test',
		'lead@kairan.test',
		'editor@kairan.test',
		'approver@kairan.test'
	]
};
/** Three people's versions, while nothing is gated: each is official at once. */
const ONBOARDING_HISTORY: Moment[] = [
	{
		email: ONBOARDING_LINE.editor,
		hoursAgo: 12 * 24,
		reason: 'New starters lose a morning without their laptop.',
		change: (p) => insertAfter(p, 'Show the desk', step(ONBOARDING_LINE.text))
	},
	{
		email: 'trainer@kairan.test',
		hoursAgo: 9 * 24,
		reason: 'The training room is booked for the first week.',
		change: (p) => insertAfter(p, ONBOARDING_LINE.text, step('Book the training room'))
	},
	{
		email: 'lead@kairan.test',
		hoursAgo: 7 * 24,
		reason: 'The team eats together on the first Friday.',
		change: (p) => [...p, step('Have lunch with the team')]
	}
];

/**
 * The onboarding document, once: three people write it, then its department turns the approval gate on, so
 * the next change waits. Stops quietly at the first thing that does not work.
 */
async function seedOnboardingDocument(db: Db, ownerId: string, now: Date): Promise<void> {
	const id = ONBOARDING_DOCUMENT.id;
	if ((await db.$count(document, eq(document.id, id))) > 0) return;
	const me = await memberOf(db, ownerId);
	const overview = await teamOverview(db, ownerId, now);
	const approver = overview?.roles.find((r) => r.name === ONBOARDING_TEAM.role);
	if (!me || !approver) return;
	const idOf = async (email: string) =>
		(await db.select({ id: account.id }).from(account).where(eq(account.email, email)))[0]?.id;
	// Its people come from the other demo seeds: without them the document is left out, not half made.
	const members: string[] = [];
	for (const email of ONBOARDING_TEAM.members) {
		const who = await idOf(email);
		if (!who) return;
		members.push(who);
	}
	const made = await createDepartment(
		db,
		ownerId,
		{ name: ONBOARDING_TEAM.name, roleId: approver.id },
		now
	);
	const team = made.ok
		? made.departmentId
		: overview?.departments.find((d) => d.name === ONBOARDING_TEAM.name)?.id;
	if (!team) return;
	for (const who of members) await addToDepartment(db, ownerId, team, who, now);

	const hour = 60 * 60 * 1000;
	const start = new Date(now.getTime() - 14 * 24 * hour);
	const spec = { ...ONBOARDING_DOCUMENT, heading: '', steps: [], departments: [] };
	const written = { ...spec, markdown: fromSections(ONBOARDING_START) };
	if (!(await makeDemoDocument(db, me.organizationId, me.label, written, start))) return;
	await setDocumentPlacement(db, ownerId, id, { departmentIds: [team], confirmed: true }, start);
	for (const m of ONBOARDING_HISTORY) {
		if ('gate' in m || 'of' in m) continue;
		const who = await idOf(m.email);
		const at = new Date(now.getTime() - m.hoursAgo * hour);
		if (!who || !(await happens(db, { ownerId, who, id, m }, at))) return;
	}
	await setGate(
		db,
		ownerId,
		{ departmentId: team, on: true },
		new Date(now.getTime() - 6 * 24 * hour)
	);
}

/** Fay, who reopens a line in the demo: an editor in HR, made up like the rest. */
export const PHASE4_PEOPLE = [
	{ email: 'fay@kairan.test', role: 'Editor', departments: ['HR'] }
] as const;

/** Who approves on the Phase 4 documents: three people in a department of their own, with the gate on. */
const HANDBOOK_APPROVERS = {
	name: 'Handbook approvers',
	role: 'Approver',
	members: ['approver@kairan.test', 'lead@kairan.test', 'trainer@kairan.test']
};

/**
 * A line approved in a December at least 30 days back, so Fay can ask to reopen it after reading why it
 * says that (the roadmap's Phase 4 demo). Its second step was changed by the writer, with a reason, through
 * a real round the three approvers answered.
 */
export const DECEMBER_DOCUMENT = { id: doc(109), title: 'Visitor sign-in' };
export const DECEMBER_LINE = {
	words: 'Give every visitor a badge and collect it at the door',
	editor: 'writer@kairan.test',
	reason: 'Badges kept going home with visitors.'
};
const DECEMBER_START: Part[] = [
	heading('Visitors'),
	step('Visitors sign in at reception'),
	step('Give every visitor a badge'),
	step('Walk visitors to their meeting, never leave them alone')
];

/**
 * A document with an owner and sign-off on: one change agreed by the approvers and now waiting for its
 * owner, and one sent back by an objection (ADR-0037).
 */
export const SIGNED_OFF_DOCUMENT = {
	id: doc(110),
	title: 'Equipment loans',
	owner: 'approver@kairan.test'
};
const SIGNED_OFF_START: Part[] = [
	heading('Borrowing equipment'),
	step('Ask the office manager for the laptop or screen'),
	step('Sign for it when you collect it'),
	step('Bring it back within two weeks')
];

/** A document where one person's draft was overtaken by another's change that became official (ADR-0038). */
export const OVERTAKEN_DOCUMENT = { id: doc(111), title: 'Parking', drafter: 'editor@kairan.test' };
const OVERTAKEN_START: Part[] = [
	heading('Where to park'),
	step('Park in the yard behind the office'),
	step('Visitors use the two spaces by the gate'),
	step('Bikes go in the shed')
];

/** The first of the most recent December whose 10th is at least 30 days before `now`. */
export function lastDecember(now: Date): Date {
	const limit = now.getTime() - 30 * 24 * 60 * 60 * 1000;
	let year = new Date(limit).getUTCFullYear();
	if (Date.UTC(year, 11, 10) > limit) year--;
	return new Date(Date.UTC(year, 11, 1));
}

/** Makes a document of the Phase 4 demo, placed in HR and the approvers, at its own earlier time. */
async function makePhase4Document(
	db: Db,
	ownerId: string,
	spec: { id: string; title: string },
	start: Part[],
	departments: string[],
	at: Date
): Promise<boolean> {
	const me = await memberOf(db, ownerId);
	if (!me) return false;
	const written = {
		...spec,
		heading: '',
		steps: [],
		departments: [],
		markdown: fromSections(start)
	};
	if (!(await makeDemoDocument(db, me.organizationId, me.label, written, at))) return false;
	await setDocumentPlacement(
		db,
		ownerId,
		spec.id,
		{ departmentIds: departments, confirmed: true },
		at
	);
	return true;
}

/**
 * Fay, the approvers' department and the four documents of the Phase 4 demo, each once, all through the
 * services with the earlier time passed in. Stops quietly at the first thing that does not work; the tests
 * say whether all of it did.
 */
async function seedPhase4(db: Db, ownerId: string, now: Date): Promise<void> {
	for (const person of PHASE4_PEOPLE) await joinDemoPerson(db, ownerId, person, now);
	const overview = await teamOverview(db, ownerId, now);
	const hr = overview?.departments.find((d) => d.name === 'HR')?.id;
	const approver = overview?.roles.find((r) => r.name === HANDBOOK_APPROVERS.role);
	if (!hr || !approver) return;
	const idOf = async (email: string) =>
		(await db.select({ id: account.id }).from(account).where(eq(account.email, email)))[0]?.id;
	const day = 24 * 60 * 60 * 1000;
	const hour = 60 * 60 * 1000;
	const ago = (days: number) => new Date(now.getTime() - days * day);
	const by = (email: string, of: string, objects?: string) =>
		({ hoursAgo: 0, email, of, objects }) as const;
	const plain = (email: string, reason: string, change: (p: Part[]) => Part[]) =>
		({ hoursAgo: 0, email, reason, change }) as const;
	const ids = { ownerId };

	let approvers: string | undefined;
	const approversDepartment = async (): Promise<string | undefined> => {
		if (approvers) return approvers;
		const made = await createDepartment(
			db,
			ownerId,
			{ name: HANDBOOK_APPROVERS.name, roleId: approver.id },
			now
		);
		const found = made.ok
			? made.departmentId
			: (await teamOverview(db, ownerId, now))?.departments.find(
					(d) => d.name === HANDBOOK_APPROVERS.name
				)?.id;
		if (!found) return undefined;
		for (const email of HANDBOOK_APPROVERS.members) {
			const who = await idOf(email);
			if (!who) return undefined;
			await addToDepartment(db, ownerId, found, who, now);
		}
		return (approvers = found);
	};

	// A line approved in December: made, then changed by the writer, asked of the approvers, agreed.
	if ((await db.$count(document, eq(document.id, DECEMBER_DOCUMENT.id))) === 0) {
		const team = await approversDepartment();
		const writer = await idOf(DECEMBER_LINE.editor);
		const people = await Promise.all(HANDBOOK_APPROVERS.members.map(idOf));
		if (team && writer && people.every((p) => p !== undefined)) {
			const december = lastDecember(now);
			const on = (d: number, h: number) => new Date(december.getTime() + (d - 1) * day + h * hour);
			if (
				!(await makePhase4Document(
					db,
					ownerId,
					DECEMBER_DOCUMENT,
					DECEMBER_START,
					[hr, team],
					on(1, 10)
				))
			)
				return;
			// Steps of this document must have lapsed by `now` whatever the date: a December at least 30 days back can be
			// only 33 days before the last review, which the default 90 days would not count. A 30-day window always does.
			const window = await setFreshness(db, ownerId, DECEMBER_DOCUMENT.id, 30, on(1, 11));
			if (!window.ok) return;
			await setGate(db, ownerId, { departmentId: team, on: true }, on(2, 10));
			const change = plain(DECEMBER_LINE.editor, DECEMBER_LINE.reason, (p) =>
				reword(p, 'Give every visitor a badge', DECEMBER_LINE.words)
			);
			const id = DECEMBER_DOCUMENT.id;
			if (!(await happens(db, { ...ids, who: writer, id, m: change }, on(3, 9)))) return;
			// The round goes out at once, as the first change of a gated document does; the three answer the next day.
			for (const [i, email] of HANDBOOK_APPROVERS.members.entries()) {
				const m = by(email, DECEMBER_LINE.editor);
				if (!(await happens(db, { ...ids, who: people[i]!, id, m }, on(4, 9 + i)))) return;
			}
			await advanceDocument(db, id, on(6, 12));
		}
	}

	// A document with an owner and sign-off: a change waiting for its owner, one sent back.
	if ((await db.$count(document, eq(document.id, SIGNED_OFF_DOCUMENT.id))) === 0) {
		const team = await approversDepartment();
		const owner = await idOf(SIGNED_OFF_DOCUMENT.owner);
		const people = await Promise.all(HANDBOOK_APPROVERS.members.map(idOf));
		const writer = await idOf('writer@kairan.test');
		const trainer = await idOf('trainer@kairan.test');
		if (team && owner && writer && trainer && people.every((p) => p !== undefined)) {
			const id = SIGNED_OFF_DOCUMENT.id;
			if (
				!(await makePhase4Document(
					db,
					ownerId,
					SIGNED_OFF_DOCUMENT,
					SIGNED_OFF_START,
					[hr, team],
					ago(12)
				))
			)
				return;
			const named = await setOwner(db, ownerId, id, { ownerId: owner }, ago(11));
			if (!named.ok) return;
			const signed = await setSignOff(
				db,
				ownerId,
				id,
				{ on: true, reason: 'Loans need a named person to say yes.' },
				new Date(ago(11).getTime() + hour)
			);
			if (!signed.ok) return;
			const first = plain(
				'writer@kairan.test',
				'Two laptops went missing because nobody noted their numbers.',
				(p) =>
					reword(
						p,
						'Sign for it when you collect it',
						'Sign for it, with the asset number, when you collect it'
					)
			);
			const second = plain(
				'trainer@kairan.test',
				'Training laptops are needed every Monday.',
				(p) => reword(p, 'Bring it back within two weeks', 'Bring it back within one week')
			);
			if (!(await happens(db, { ...ids, who: writer, id, m: first }, ago(6)))) return;
			if (
				!(await happens(
					db,
					{ ...ids, who: trainer, id, m: second },
					new Date(ago(6).getTime() + hour)
				))
			)
				return;
			await advanceDocument(db, id, ago(5));
			const answers: [string, string, string?][] = [
				['approver@kairan.test', 'writer@kairan.test'],
				['lead@kairan.test', 'writer@kairan.test'],
				['trainer@kairan.test', 'writer@kairan.test'],
				[
					'approver@kairan.test',
					'trainer@kairan.test',
					'One week is too short for people who travel.'
				],
				['lead@kairan.test', 'trainer@kairan.test', 'People who are away cannot return it in time.']
			];
			for (const [i, [email, of, objects]] of answers.entries()) {
				const who = await idOf(email);
				const m = by(email, of, objects);
				if (
					!who ||
					!(await happens(db, { ...ids, who, id, m }, new Date(ago(4.5).getTime() + i * hour)))
				)
					return;
			}
			await advanceDocument(db, id, ago(3));
		}
	}

	// A draft overtaken: Ben starts on a step, then the writer's change to the same step becomes official.
	if ((await db.$count(document, eq(document.id, OVERTAKEN_DOCUMENT.id))) === 0) {
		const drafter = await idOf(OVERTAKEN_DOCUMENT.drafter);
		const writer = await idOf('writer@kairan.test');
		if (drafter && writer) {
			const id = OVERTAKEN_DOCUMENT.id;
			if (
				!(await makePhase4Document(db, ownerId, OVERTAKEN_DOCUMENT, OVERTAKEN_START, [hr], ago(10)))
			)
				return;
			const editor = await openEditor(db, drafter, id);
			if (!editor) return;
			const text = fromSections(
				reword(
					partsOf(editor.official),
					'Visitors use the two spaces by the gate',
					'Visitors use the two spaces by the gate, for one hour'
				)
			);
			const started = { text, baseVersion: editor.document.version };
			if (!(await saveDraft(db, drafter, id, started, ago(4))).ok) return;
			const change = plain('writer@kairan.test', 'Visitors keep blocking the gate.', (p) =>
				reword(
					p,
					'Visitors use the two spaces by the gate',
					'Visitors use the two spaces by the gate, and tell reception their number plate'
				)
			);
			await happens(db, { ...ids, who: writer, id, m: change }, ago(2));
		}
	}
}

/**
 * The Phase 5 demo: a document the owner edits directly, four times last month and three times this month,
 * every change checked by the free practice checker at the time it was made, so Costs shows both months. The
 * team's limit is then set a little above this month's estimate, and one member has an open access reset link.
 */
export const COSTS_DOCUMENT = { id: doc(112), title: 'Customer promises' };
/** The member whose reset link is open in the demo. */
export const RESET_MEMBER = 'viewer@kairan.test';
/**
 * What the limit is set to in the demo, in cents, beyond this month's estimate: room for a few hundred practice
 * checks (about a cent each at Claude's price), so the other demos, the browser tests and weeks of trying it
 * never reach it by accident.
 */
export const COSTS_HEADROOM_CENTS = 500;
const COSTS_START: Part[] = [
	heading('Promising a customer something'),
	step('Say plainly what is promised, and what is not part of it'),
	step('Write the promise in the customer record the same day'),
	step('Tell the person who has to deliver it before the customer hears'),
	step('Name one person who answers for the promise until it is kept'),
	step('If the promise cannot be kept, tell the customer before they ask'),
	step('Look at every open promise at the Monday meeting'),
	step('Close the promise in the record when the customer confirms it')
];
const COSTS_EDITS: [string, string][] = [
	[
		'Say plainly what is promised, and what is not part of it',
		"Say plainly what is promised, and what is not part of it, in the customer's own words"
	],
	[
		'Write the promise in the customer record the same day',
		'Write the promise in the customer record the same day, with who asked for it'
	],
	[
		'Tell the person who has to deliver it before the customer hears',
		'Tell the person who has to deliver it, and the team lead, before the customer hears'
	],
	[
		'Name one person who answers for the promise until it is kept',
		'Name one person who answers for the promise until it is kept, and write their name next to it'
	],
	[
		'If the promise cannot be kept, tell the customer before they ask',
		'If the promise cannot be kept, tell the customer before they ask, and say what you will do instead'
	],
	[
		'Look at every open promise at the Monday meeting',
		'Look at every open promise at the Monday meeting, oldest first'
	],
	[
		'Close the promise in the record when the customer confirms it',
		'Close the promise in the record when the customer confirms it, and thank them'
	]
];

/** Has the worker do everything due at `at`, with the free checker whatever the settings say. */
async function checkedAt(db: Db, at: Date): Promise<void> {
	for (let turn = 0; turn < 20; turn++) {
		const done = await drain(db, at, { setting: 'practice', hosted: false, lock: null });
		if (done.taken === 0) return;
	}
}

/**
 * Once: the document and its seven changes through the services at their own times (the first minutes of each
 * month, so nothing else the demo waits on is taken early), each checked then; the team's limit; the reset link.
 */
async function seedPhase5(db: Db, ownerId: string, now: Date): Promise<void> {
	if ((await db.$count(document, eq(document.id, COSTS_DOCUMENT.id))) > 0) return;
	const me = await memberOf(db, ownerId);
	const overview = await teamOverview(db, ownerId, now);
	const hr = overview?.departments.find((d) => d.name === 'HR')?.id;
	if (!me || !hr) return;
	const minute = 60 * 1000;
	const thisStart = monthStart(now);
	const lastStart = monthStart(new Date(thisStart.getTime() - 1));
	const early = (start: Date, n: number) =>
		new Date(Math.min(now.getTime(), start.getTime() + (n + 1) * 10 * minute));
	const made = early(lastStart, -1);
	if (!(await makePhase4Document(db, ownerId, COSTS_DOCUMENT, COSTS_START, [hr], made))) return;
	const when = (i: number) => (i < 4 ? early(lastStart, i) : early(thisStart, i - 4));
	for (const [i, [from, to]] of COSTS_EDITS.entries()) {
		const m = {
			hoursAgo: 0,
			email: DEMO_ACCOUNT.email,
			reason: '',
			change: (p: Part[]) => reword(p, from, to)
		} as const;
		const id = COSTS_DOCUMENT.id;
		if (!(await happens(db, { ownerId, who: ownerId, id, m }, when(i)))) return;
		await checkedAt(db, when(i));
	}
	const spent = await monthUsage(db, me.organizationId, now);
	const cents = Math.ceil(spent.thisMonth.usd * 100) + COSTS_HEADROOM_CENTS;
	await setCheckCap(db, ownerId, cents, now, DEFAULT_CEILINGS);
	const member = (
		await db.select({ id: account.id }).from(account).where(eq(account.email, RESET_MEMBER))
	)[0]?.id;
	if (member) await makeResetLink(db, ownerId, member, now);
}

/** The documents whose steps lapse in the demo, so the owner can try the Fresh page. Only the owner reads the first. */
export const FRESHNESS_DOCUMENT = { id: doc(106), title: 'Board meeting notes' };

/**
 * Has the scheduled job's rule ask about the steps that passed their window, as it would (ADR-0038): the
 * documents were made long enough ago through the services, so nothing is written to them here. Once: it
 * does nothing while both lapsed documents already have an ask, whether open or confirmed since.
 */
async function seedFreshness(db: Db, now: Date): Promise<void> {
	const lapsing = [FRESHNESS_DOCUMENT.id, DECEMBER_DOCUMENT.id];
	let unasked = false;
	for (const id of lapsing) {
		if ((await db.$count(document, eq(document.id, id))) === 0) continue;
		if ((await db.$count(freshnessAsk, eq(freshnessAsk.documentId, id))) === 0) unasked = true;
	}
	if (unasked) await askDue(db, now);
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
	await seedOnboardingDocument(db, ownerId, now);
	await seedPhase4(db, ownerId, now);
	await seedPhase5(db, ownerId, now);
	await seedOtherTeam(db, now);
	await seedFreshness(db, now);
}

/**
 * Adds the demo account unless its email already has one, and gives it the demo team unless it
 * already belongs to a team. Its recovery codes are shown nowhere. True when the account was new.
 */
export async function seedDemoAccount(db: Db, now: Date): Promise<boolean> {
	const existed = (await db.$count(account, eq(account.email, DEMO_ACCOUNT.email))) > 0;
	const id = await demoAccountId(db, DEMO_ACCOUNT.email, now);
	if (id) {
		await seedDemoTeam(db, id, now);
		// The demo owner answers requests for access on a computer (ADR-0044 rule 10). Only here: this runs only
		// against a local database, never the published one, where the mark is made by a command.
		await db.update(account).set({ siteAdmin: true }).where(eq(account.id, id));
	}
	await demoAccountId(db, DEMO_SOLO_ACCOUNT.email, now, DEMO_SOLO_ACCOUNT.password);
	return !existed && id !== null;
}
