/**
 * Makes or unmakes a site admin, the person who answers requests for access (ADR-0044 rule 3, TSK-50F90E):
 *   node --env-file=.env.supabase scripts/site-admin.ts grant <email>
 *   node --env-file=.env.supabase scripts/site-admin.ts revoke <email>
 *
 * Run by whoever runs Kairan, against the database in `DATABASE_URL`. On a computer, `DATABASE_URL` is the folder
 * of its in-process database, as for `pnpm restore`. This is the only way to make a site admin: no page, no setting.
 * The account must exist already. Nothing here prints a value of the environment.
 *
 * Plain Node runs this file as it is (type stripping), so imports carry their .ts extension.
 */
import { siteAdminCommand } from '#lib/server/access-requests/admin.ts';
import { isPostgresUrl, openPostgres } from '#lib/server/db/postgres.ts';
import type { Opened } from '#lib/server/db/types.ts';

const stop: (message: string) => never = (message) => {
	console.error(message);
	process.exit(1);
};

const url = process.env.DATABASE_URL?.trim();
// Never repeat a value: an address holds a password.
if (!url) stop('Refusing to run: DATABASE_URL is not set.');
// A real address typed wrong would otherwise open as a folder on this computer named after it, password and all.
if (!isPostgresUrl(url) && /@|:\/\//.test(url))
	stop(
		'Refusing to run: DATABASE_URL looks like an address but does not start with postgres:// or postgresql://.'
	);

let opened: Opened;
try {
	if (isPostgresUrl(url)) {
		opened = openPostgres(url);
	} else {
		const { openLocal } = await import('#lib/server/db/local.ts');
		opened = await openLocal(url);
	}
} catch {
	stop('Could not open the database named by DATABASE_URL.');
}

try {
	const result = await siteAdminCommand(opened.db, process.argv.slice(2));
	(result.ok ? console.log : console.error)(result.message);
	if (!result.ok) process.exitCode = 1;
} catch {
	// The error's own words may hold an address or a value.
	console.error('The command stopped on an unexpected error. Nothing was changed.');
	process.exitCode = 1;
} finally {
	await opened.close();
}
