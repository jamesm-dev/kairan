import {
	ceilingsOf,
	checkerIsOff,
	postToBackground,
	settingOf
} from '#lib/server/checks/settings.ts';
import { usesTeamKey } from '#lib/server/mediator/choose.ts';
import { loggable } from '#lib/server/errors.ts';
import { openPostgres } from '#lib/server/db/postgres.ts';
import { mailerFor } from '#lib/server/email/mailer.ts';
import { withLiveSignals } from '#lib/server/live/supabase.ts';
import { tick } from '#lib/server/jobs/jobs.ts';
import { required } from '#lib/server/jobs/required.ts';

/** Netlify runs this by itself, on the published site only. It has 30 seconds. */
export default async () => {
	const { db, close } = withLiveSignals(openPostgres(required('DATABASE_URL')), process.env);
	try {
		await tick(
			db,
			// The address and the secret are the site's own settings, never anything a request said.
			() => postToBackground({ url: required('URL'), secret: required('JOB_SECRET') }),
			() => new Date(),
			{
				off: checkerIsOff(process.env),
				// Kairan's own ceilings: a held entry is not worth starting the worker for (ADR-0040).
				ceilings: ceilingsOf(process.env),
				// Published: a team's own key runs under the same settings the worker reads.
				teamKeys: usesTeamKey(settingOf(process.env.MEDIATOR), true),
				// Published, so the outbox is never used; without EMAIL_API_KEY and EMAIL_FROM nothing is sent.
				mailer: mailerFor(db, {
					hosted: true,
					apiKey: process.env.EMAIL_API_KEY,
					from: process.env.EMAIL_FROM
				}),
				base: process.env.URL?.trim() ?? ''
			}
		);
	} catch (error) {
		// A failed query's own message repeats what it was sent: the log gets the database's answer only.
		console.error('The tick failed:', loggable(error));
		// The cause stays out on purpose: Netlify would print it whole.
		// eslint-disable-next-line preserve-caught-error
		throw new Error('The tick failed. The log line before this says why.');
	} finally {
		await close();
	}
};

export const config = { schedule: '*/15 * * * *' };
