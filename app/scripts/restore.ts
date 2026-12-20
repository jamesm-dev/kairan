/**
 * Puts a full copy of a team back into a database nobody uses yet:  pnpm restore <file> [--check]
 * Makes a new one-time link for the team owner again:               pnpm restore --link <team id>
 *
 * Run by whoever runs Kairan (ADR-0039 rules 5 to 7). The database is `DATABASE_URL` and the secret that signed
 * the copy is `TEAM_KEY_SECRET`, both from the environment only: a value typed on the command line would stay in
 * the shell's history, so they go in a git-ignored env file (`app/.env.restore`, which `pnpm restore` loads). Nothing here prints either, or a password hash. `--check` does every check and writes nothing.
 * The owner's link is printed once, on the screen: pipe nothing that keeps it.
 *
 * Plain Node runs this file as it is (type stripping), so imports carry their .ts extension.
 */
import { readFileSync, statSync } from 'node:fs';
import {
	COPY_FILE_MAX,
	ownerLink,
	printable,
	restoreFullCopy,
	type MakeLink
} from '#lib/server/backup/restore.ts';
import { isPostgresUrl, openPostgres } from '#lib/server/db/postgres.ts';
import type { Opened } from '#lib/server/db/types.ts';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const rest = args.filter((a) => !a.startsWith('--'));
const target = rest[0] ?? '';
const known = new Set(['--check', '--link']);
const stop: (message: string) => never = (message) => {
	console.error(message);
	process.exit(1);
};
for (const f of flags)
	if (!known.has(f)) stop(`Unknown option ${f}. Use: pnpm restore <file> [--check]`);
if (flags.has('--link') && (flags.has('--check') || rest.length !== 1))
	stop('Use: pnpm restore --link <team id>');
if (!flags.has('--link') && rest.length !== 1) stop('Use: pnpm restore <file> [--check]');

const url = process.env.DATABASE_URL?.trim();
// Never repeat a value: an address holds a password.
if (!url) stop('Refusing to run: DATABASE_URL is not set.');
// A real address typed wrong would otherwise open as a folder on this computer named after it, password and all.
if (!isPostgresUrl(url) && /@|:\/\//.test(url))
	stop(
		'Refusing to run: DATABASE_URL looks like an address but does not start with postgres:// or postgresql://.'
	);
const secret = process.env.TEAM_KEY_SECRET?.trim() || undefined;
// No stand-in: a copy is signed under the secret of the site that made it, and only that secret checks it.
if (!flags.has('--link') && !secret)
	stop('Refusing to run: TEAM_KEY_SECRET is not set, so the signature cannot be checked.');

/** The one-time link of the team owner, made by the access-link service (ADR-0041), which S4 builds. */
const makeLink: MakeLink = async (db, input) => {
	// A variable, so that the type check does not need the file; the restore runs on the version that has it.
	const service = '#lib/server/accounts/reset.ts';
	const loaded = (await import(service)) as {
		makeRestoreLink?: (
			db: unknown,
			input: { organizationId: string; accountId: string; now: Date }
		) => Promise<string>;
	};
	if (!loaded.makeRestoreLink) throw new Error('This version has no access links yet.');
	return loaded.makeRestoreLink(db, input);
};

/** The address the link opens on, from the site's own settings, or the path alone to be added to it. */
const linkText = (link: string) => {
	if (/^https?:\/\//.test(link)) return link;
	const site = process.env.ORIGIN?.trim().replace(/\/+$/, '');
	const path = link.startsWith('/') ? link : `/reset/${link}`;
	return site ? `${site}${path}` : path;
};

let opened: Opened;
try {
	if (isPostgresUrl(url)) {
		opened = openPostgres(url);
	} else {
		// A computer's own database, for trying a restore: it is migrated when it opens, and holds nothing else.
		const { openLocal } = await import('#lib/server/db/local.ts');
		opened = await openLocal(url);
	}
} catch {
	stop('Could not open the database named by DATABASE_URL.');
}

try {
	if (flags.has('--link')) {
		const made = await ownerLink(opened.db, target, new Date(), makeLink);
		if (!made.link) stop(made.linkProblem ?? 'No link was made.');
		console.log('One-time link for the team owner. It is shown once and not kept anywhere:');
		console.log(linkText(made.link));
	} else {
		let bytes: Uint8Array;
		try {
			// The size first: a file is not read into memory to find out it is too big.
			if (statSync(target).size > COPY_FILE_MAX) stop('That file is too big to be a full copy.');
			bytes = readFileSync(target);
		} catch {
			stop('Could not read that file.');
		}
		const check = flags.has('--check');
		const result = await restoreFullCopy(opened.db, bytes, {
			secret,
			check,
			now: new Date(),
			makeLink
		});
		if (!result.ok) {
			console.error(result.problem);
			process.exitCode = 1;
		} else {
			const rows = Object.values(result.counts).reduce((a, b) => a + b, 0);
			console.log(
				check
					? `Checked: the copy of “${printable(result.team.name)}” is whole and would restore (${rows} rows). Nothing was written.`
					: `Restored “${printable(result.team.name)}”: ${rows} rows in ${Object.keys(result.counts).length} tables.`
			);
			if (result.kept > 0)
				console.log(`${result.kept} account(s) were already here and were kept as they are.`);
			if (!check) {
				if (result.link) {
					console.log('One-time link for the team owner. It is shown once and not kept anywhere:');
					console.log(linkText(result.link));
				} else {
					console.error(result.linkProblem ?? 'No link was made.');
					process.exitCode = 1;
				}
			}
		}
	}
} catch {
	// The error's own words may hold an address or a value.
	console.error('The restore stopped on an unexpected error. Nothing more was written.');
	process.exitCode = 1;
} finally {
	await opened.close();
}
