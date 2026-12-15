/**
 * Applies the checked-in migrations in drizzle/ to the real database:  pnpm db:migrate
 *
 * The deploy runs this before the new version goes live. A failed migration exits with an error,
 * which fails the deploy, so the old version keeps serving.
 *
 * Plain Node runs this file as it is (type stripping), so imports carry their .ts extension.
 */
import { chooseMigrationUrl } from '#lib/server/db/migrationUrl.ts';
import { migratePostgres } from '#lib/server/db/postgres.ts';

const target = chooseMigrationUrl(process.env);
if (!target.ok) {
	console.error(target.message);
	process.exit(1);
}
try {
	await migratePostgres(target.url);
	console.log(`Migrations applied to the database named by ${target.source}.`);
} catch (error) {
	console.error('Migration failed:', error instanceof Error ? error.message : error);
	process.exit(1);
}
