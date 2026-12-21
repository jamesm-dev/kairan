/**
 * Who is a site admin (ADR-0044 rule 3, TSK-50F90E). A site admin is whoever runs Kairan, and is made only by a
 * command run against the database (`scripts/site-admin.ts`): never by a page, and never by a setting that
 * names an address, because an email address is not checked and whoever signed up with it first would be
 * admin. Every function that acts for a site admin reads the mark again here, on every call.
 *
 * Plain Node runs `scripts/site-admin.ts`, which imports this file: no `$app/*` here, and imports carry `.ts`.
 * The mark sits on the account and belongs to no team, so there is no entry for it in the record, which
 * names a team or a document; the command says on screen what it did.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { account } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

const isId = (value: unknown): value is string =>
	typeof value === 'string' &&
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** Is this live account marked as a site admin? Asked again on every request, never taken from a page. */
export async function isSiteAdmin(db: Db, accountId: unknown): Promise<boolean> {
	if (!isId(accountId)) return false;
	return (
		(await db.$count(
			account,
			and(eq(account.id, accountId), eq(account.siteAdmin, true), isNull(account.deletedAt))
		)) > 0
	);
}

/**
 * Marks or unmarks the account with this email, for the command. `unknown` when no live account has it. The
 * email is read as accounts keep it (trimmed, lower-case).
 */
export async function setSiteAdmin(
	db: Db,
	email: string,
	on: boolean
): Promise<'changed' | 'already' | 'unknown'> {
	const address = email.trim().toLowerCase();
	const [row] = await db
		.select({ id: account.id, siteAdmin: account.siteAdmin })
		.from(account)
		.where(and(eq(account.email, address), isNull(account.deletedAt)));
	if (!row) return 'unknown';
	if (row.siteAdmin === on) return 'already';
	await db.update(account).set({ siteAdmin: on }).where(eq(account.id, row.id));
	return 'changed';
}

const USAGE = 'Use: node --env-file=.env.supabase scripts/site-admin.ts grant|revoke <email>';

/**
 * What the command does with its arguments (`grant <email>` or `revoke <email>`), and what it says: `ok` is false
 * for a mistake the person must fix, such as an address no account has. Says no value of the environment.
 */
export async function siteAdminCommand(
	db: Db,
	args: string[]
): Promise<{ ok: boolean; message: string }> {
	const [verb, email, ...extra] = args;
	if ((verb !== 'grant' && verb !== 'revoke') || !email || extra.length > 0)
		return { ok: false, message: USAGE };
	const on = verb === 'grant';
	const done = await setSiteAdmin(db, email, on);
	const who = email.trim().toLowerCase();
	if (done === 'unknown')
		return { ok: false, message: `No account has the address ${who}. It must sign up first.` };
	if (done === 'already')
		return { ok: true, message: `${who} was already ${on ? 'a site admin' : 'not a site admin'}.` };
	return { ok: true, message: `${who} is ${on ? 'now' : 'no longer'} a site admin.` };
}
