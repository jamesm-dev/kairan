import { openPostgres } from '#lib/server/db/postgres.ts';
import { check, mayStartJob } from '#lib/server/jobs/jobs.ts';
import { required } from '#lib/server/jobs/required.ts';

/**
 * Netlify answers the caller at once and lets this run for up to 15 minutes. The caller never sees
 * a refusal, so it is written to the log.
 */
export default async (request: Request) => {
	if (!mayStartJob(request.headers.get('authorization'), process.env.JOB_SECRET)) {
		console.warn('check: refused, the caller did not show the job secret');
		return;
	}
	const { db, close } = openPostgres(required('DATABASE_URL'));
	try {
		await check(db);
	} finally {
		await close();
	}
};

export const config = { background: true };
