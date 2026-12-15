import { openPostgres } from '#lib/server/db/postgres.ts';
import { tick } from '#lib/server/jobs/jobs.ts';
import { required } from '#lib/server/jobs/required.ts';

/** Netlify runs this by itself, on the published site only. It has 30 seconds. */
export default async () => {
	const { db, close } = openPostgres(required('DATABASE_URL'));
	try {
		await tick(db, async () => {
			const response = await fetch(
				new URL('/.netlify/functions/check-background', required('URL')),
				{
					method: 'POST',
					headers: { authorization: `Bearer ${required('JOB_SECRET')}` }
				}
			);
			if (!response.ok) throw new Error(`The background job answered ${response.status}.`);
		});
	} finally {
		await close();
	}
};

export const config = { schedule: '*/15 * * * *' };
