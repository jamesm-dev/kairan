import { checkBackground } from '#lib/server/checks/runner.ts';
import { openPostgres } from '#lib/server/db/postgres.ts';
import { required } from '#lib/server/jobs/required.ts';

/**
 * Netlify answers the caller at once and lets this run for up to 15 minutes. It drains the clash check's
 * waiting line, for a caller who shows the job secret and nobody else. The caller never sees a refusal, so
 * it is written to the log.
 */
export default (request: Request) =>
	checkBackground(request, {
		env: process.env,
		open: () => openPostgres(required('DATABASE_URL'))
	});

export const config = { background: true };
