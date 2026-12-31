import { json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { loggable } from '#lib/server/errors.ts';
import { CHECK, TICK } from '#lib/server/jobs/jobs.ts';
import { lastSuccess } from '#lib/server/jobs/run.ts';
import type { RequestHandler } from './$types';

/** Is the site up, can it reach its database, and are the background jobs still running? */
export const GET: RequestHandler = async () => {
	const headers = { 'cache-control': 'no-store' };
	try {
		const db = await getDb();
		const jobs = { [TICK]: await lastSuccess(db, TICK), [CHECK]: await lastSuccess(db, CHECK) };
		return json({ ok: true, jobs }, { headers });
	} catch (error) {
		console.error('health: the database did not answer:', loggable(error));
		return json({ ok: false }, { status: 503, headers });
	}
};
