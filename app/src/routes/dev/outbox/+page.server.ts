import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

/** The outbox belongs to the in-process database: next to a real one it would hold emails nothing sends. */
async function localOnly() {
	const { databaseUrl } = await import('#lib/server/db/index.ts');
	const { isPostgresUrl } = await import('#lib/server/db/postgres.ts');
	const url = databaseUrl();
	if (!url || isPostgresUrl(url)) error(404, 'Not found');
}

/** The longest "as if" the page offers: a week. */
const MOST_MINUTES = 7 * 24 * 60;

/**
 * Development only (TSK-2A0386, ADR-0024): the emails a computer would have sent. On the published site every
 * request here answers 404: this page's own code runs only inside a check that `__KAIRAN_HOSTED__` is false,
 * which the build removes (as for /management). The outbox's code is still in the published bundle, through
 * the email job's mailer.ts, but there the mailer is never the outbox.
 */
export const load: PageServerLoad = async ({ setHeaders }) => {
	if (!__KAIRAN_HOSTED__) {
		await localOnly();
		setHeaders({ 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store' });
		const { getDb } = await import('#lib/server/db/index.ts');
		const { listOutbox } = await import('#lib/server/email/outbox.ts');
		const rows = await listOutbox(await getDb());
		return { emails: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
	}
	error(404, 'Not found');
};

export const actions: Actions = {
	/** "Run the email job now", or "as if N minutes later": the same job, with the clock moved on. */
	run: async ({ request }) => {
		if (!__KAIRAN_HOSTED__) {
			await localOnly();
			const given = (await request.formData()).get('minutes');
			const raw = typeof given === 'string' ? given.trim() : '0';
			const minutes = /^\d{1,5}$/.test(raw) ? Number(raw) : NaN;
			if (!Number.isInteger(minutes) || minutes < 0 || minutes > MOST_MINUTES)
				return fail(400, { problem: 'Give a whole number of minutes, from 0 to 10080.' });
			const { getDb } = await import('#lib/server/db/index.ts');
			const { mailerFor } = await import('#lib/server/email/mailer.ts');
			const { emailRun } = await import('#lib/server/email/sweep.ts');
			const db = await getDb();
			const mailer = mailerFor(db, { hosted: false })!;
			// The clock is moved, never the data: only the emails and the reminders look at it here.
			const now = new Date(Date.now() + minutes * 60_000);
			const run = await emailRun(db, now, mailer);
			return {
				done: {
					sent: run.sent,
					failed: run.failed,
					minutesLater: minutes
				}
			};
		}
		error(404, 'Not found');
	}
};
