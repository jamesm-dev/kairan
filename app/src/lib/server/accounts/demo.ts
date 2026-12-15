import { eq } from 'drizzle-orm';
import { account } from '#lib/server/db/schema.ts';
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

/** An account's id, making the account (and dropping its session) when the email has none. */
async function demoAccountId(db: Db, email: string, now: Date): Promise<string | null> {
	const found = await db.select({ id: account.id }).from(account).where(eq(account.email, email));
	if (found[0]) return found[0].id;
	const result = await createAccount(
		db,
		{ email, password: DEMO_ACCOUNT.password, confirm: DEMO_ACCOUNT.password },
		now,
		`seed-${email}`
	);
	if (!result.ok) return null;
	await signOut(db, result.session.token);
	return result.account.id;
}

/** Gives the demo owner a team with three roles, four people and two departments, once. */
async function seedDemoTeam(db: Db, ownerId: string, now: Date): Promise<void> {
	if (await memberOf(db, ownerId)) return;
	const made = await createTeam(db, ownerId, 'Demo team', now);
	if (!made.ok) return;
	const overview = await teamOverview(db, ownerId, now);
	if (!overview) return;
	const roleId = (name: string) => overview.roles.find((r) => r.name === name)?.id ?? '';

	const departments = new Map<string, string>();
	for (const d of DEPARTMENTS) {
		const done = await createDepartment(db, ownerId, { name: d.name, roleId: roleId(d.role) }, now);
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
