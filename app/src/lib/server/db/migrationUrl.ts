import { isPostgresUrl } from './postgres.ts';

type Target = { ok: true; url: string; source: string } | { ok: false; message: string };

/**
 * Which database the deploy scripts change. Migrations need a connection that holds its session, so
 * they use `DATABASE_MIGRATION_URL` (Supabase's session pooler); the running app uses `DATABASE_URL`
 * (the transaction pooler), which is also the fallback here.
 *
 * A value that is set but is not a postgres address is refused, not skipped: guessing which database
 * was meant is worse than failing the deploy. Messages never repeat a value, because it holds a
 * password and a build log is not private.
 */
export function chooseMigrationUrl(env: Record<string, string | undefined>): Target {
	// Only a production deploy may touch the real database. netlify.toml stops previews before they
	// start; this is the second lock.
	if (env.NETLIFY === 'true' && env.CONTEXT !== 'production') {
		return { ok: false, message: 'Refusing to run: this is not a production deploy.' };
	}
	const source = env.DATABASE_MIGRATION_URL?.trim() ? 'DATABASE_MIGRATION_URL' : 'DATABASE_URL';
	const url = env[source]?.trim();
	if (!url) {
		return {
			ok: false,
			message: 'Refusing to run: neither DATABASE_MIGRATION_URL nor DATABASE_URL is set.'
		};
	}
	if (!isPostgresUrl(url)) {
		return {
			ok: false,
			message:
				`Refusing to run: ${source} is not a postgres:// address. ` +
				'(Local databases migrate and fill themselves when they open.)'
		};
	}
	return { ok: true, url, source };
}
