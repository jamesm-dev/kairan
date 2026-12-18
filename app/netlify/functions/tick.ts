import { checkerIsOff, postToBackground } from '#lib/server/checks/settings.ts';
import { openPostgres } from '#lib/server/db/postgres.ts';
import { tick } from '#lib/server/jobs/jobs.ts';
import { required } from '#lib/server/jobs/required.ts';

/** Netlify runs this by itself, on the published site only. It has 30 seconds. */
export default async () => {
	const { db, close } = openPostgres(required('DATABASE_URL'));
	try {
		await tick(
			db,
			// The address and the secret are the site's own settings, never anything a request said.
			() => postToBackground({ url: required('URL'), secret: required('JOB_SECRET') }),
			() => new Date(),
			{ off: checkerIsOff(process.env) }
		);
	} finally {
		await close();
	}
};

export const config = { schedule: '*/15 * * * *' };
