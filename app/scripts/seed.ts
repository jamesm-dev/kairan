/**
 * Adds the example SOP to the real database, if it holds no document yet:  pnpm db:seed
 * Local databases do this themselves when they open.
 */
import { chooseMigrationUrl } from '#lib/server/db/migrationUrl.ts';
import { openPostgres } from '#lib/server/db/postgres.ts';
import { seedDemo } from '#lib/server/documents/demo.ts';

const target = chooseMigrationUrl(process.env);
if (!target.ok) {
	console.error(target.message);
	process.exit(1);
}
const { db, close } = openPostgres(target.url);
try {
	const added = await seedDemo(db, new Date());
	console.log(added ? 'Example SOP added.' : 'Nothing added: the database already has a document.');
} catch (error) {
	console.error('Seeding failed:', error instanceof Error ? error.message : error);
	process.exitCode = 1;
} finally {
	await close();
}
