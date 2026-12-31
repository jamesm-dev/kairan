import { redirect } from '@sveltejs/kit';
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import {
	ANTHROPIC_API_KEY,
	CHECKS_SITE_CEILING,
	CHECKS_TEAM_CEILING,
	JOB_SECRET,
	LIVE_SIGNING_KEY,
	LIVE_WSS_URL,
	MEDIATOR,
	URL as SITE_URL
} from '$app/env/private';
import { resolve as routeTo } from '$app/paths';
import { settleKicks } from '#lib/server/checks/kick.ts';
import { ceilingsOf } from '#lib/server/checks/settings.ts';
import {
	registerPublishedRunner,
	settingOf,
	startLaptopRunner
} from '#lib/server/checks/runner.ts';
import { countLookupsAsOnAComputer } from '#lib/server/accounts/slowdown.ts';
import { databaseUrl, getDb } from '#lib/server/db/index.ts';
import { isPostgresUrl } from '#lib/server/db/postgres.ts';
import { loggable, shownFor } from '#lib/server/errors.ts';
import { startLaptopTick } from '#lib/server/jobs/jobs.ts';
import { flushLive, liveSettings, registerLiveSink } from '#lib/server/live/supabase.ts';
import { sessionFromCookie } from '#lib/server/session-cookie.ts';
import { memberOf } from '#lib/server/team/index.ts';
import { keyLock } from '#lib/server/team/key-secret.ts';

/**
 * Starts what runs the clash checker's worker (ADR-0023, ADR-0031). Published, a submit starts the
 * background function, at the site's own address and with its own secret from its settings. On a computer
 * (`pnpm dev` and a preview) the worker runs inside this process. Neither is started by the build or a test.
 */
export const init: ServerInit = () => {
	if (building || process.env.VITEST) return;
	if (__KAIRAN_HOSTED__) {
		// Published with both live settings: each person's signals also go to the live service (ADR-0024).
		const live = liveSettings({ LIVE_SIGNING_KEY, LIVE_WSS_URL }, true);
		if (live) registerLiveSink({ db: getDb, settings: live });
		if (SITE_URL && JOB_SECRET) registerPublishedRunner({ url: SITE_URL, secret: JOB_SECRET });
		return;
	}
	startLaptopRunner({
		db: getDb,
		deps: async () => ({
			setting: settingOf(MEDIATOR),
			hosted: false,
			ownerKey: ANTHROPIC_API_KEY,
			lock: await keyLock(),
			ceilings: ceilingsOf({
				CHECKS_TEAM_CEILING: CHECKS_TEAM_CEILING?.toString(),
				CHECKS_SITE_CEILING: CHECKS_SITE_CEILING?.toString()
			})
		})
	});
	// The schedule's own run, every minute: rounds, emails to the outbox, reminders and the daily summary. Only
	// with the in-process database: on a real one, real notices would be marked as emailed into an outbox
	// nothing sends from.
	const url = databaseUrl();
	if (url && !isPostgresUrl(url)) {
		startLaptopTick({ db: getDb });
		// Every visitor here is one address: lookups are counted, but not held to the published site's limit.
		countLookupsAsOnAComputer();
	}
};

/**
 * Every page in the app needs someone signed in, checked once here so no page can forget it. The
 * public example SOP lives outside the app group, at /example.
 */
const needsSignIn = (routeId: string | null) => !!routeId?.startsWith('/(app)/');

/** On every response. The Content-Security-Policy is in vite.config.ts: it differs per page. */
const SECURITY_HEADERS = {
	'strict-transport-security': 'max-age=63072000; includeSubDomains',
	'x-content-type-options': 'nosniff',
	'referrer-policy': 'same-origin',
	'x-frame-options': 'DENY',
	'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
};

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.requestId = crypto.randomUUID();
	const started = performance.now();
	event.locals.account = null;
	event.locals.member = null;
	// No cookie, no database: the landing page must stay up when the database is away.
	try {
		event.locals.account = await sessionFromCookie(event.cookies, new Date(), getDb);
		if (event.locals.account)
			event.locals.member = await memberOf(await getDb(), event.locals.account.id);
	} catch (error) {
		// Treated as signed out, and the cookie stays: the person may be fine once the database is back.
		console.error(`${event.locals.requestId} session lookup failed:`, loggable(error));
	}
	// After signing in, the person comes back to the page they asked for. A data request's address is
	// already the page's own here, without SvelteKit's suffix and markers. SvelteKit builds this
	// redirect's response outside the hook, so it leaves without the headers added below: accepted, as
	// a 303 with no body has nothing for them to protect, and every other response renews HSTS.
	if (!event.locals.account && needsSignIn(event.route.id)) {
		const to = encodeURIComponent(event.url.pathname + event.url.search);
		redirect(303, `${routeTo('/signin')}?to=${to}`);
	}
	const response = await resolve(event);
	// Published, a request that kicked the checker waits (about 100 ms) for the start to leave: the function
	// may freeze once the answer is sent. On a computer the worker runs in this process and nothing freezes,
	// and a kick there lasts as long as the check, so nobody waits for it.
	if (__KAIRAN_HOSTED__) {
		await settleKicks();
		// Likewise signals sent after a commit: a few at most, and never more than two seconds.
		await flushLive();
	}
	// The time spent here, without the network: what `pnpm perf` reads on the live site.
	response.headers.set('server-timing', `app;dur=${(performance.now() - started).toFixed(1)}`);
	// An access reset link's page and its answer, whether it came as a page or as JSON, are never stored: the
	// JSON answer skips the page's load, which sets the header for the page. Likewise an approval's link and a
	// public link (ADR-0044), whose page also never tells the next site its address.
	const publicLink = event.route.id === '/s/[token]';
	if (
		(event.locals.account ||
			event.route.id === '/reset/[token]' ||
			event.route.id === '/join/[token]' ||
			publicLink) &&
		!response.headers.has('cache-control')
	)
		response.headers.set('cache-control', 'private, no-store');
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
	if (publicLink) response.headers.set('referrer-policy', 'no-referrer');
	response.headers.set('x-request-id', event.locals.requestId);
	return response;
};

/** The person gets plain words and a reference; the log gets the reference and the reason. */
export const handleError: HandleServerError = ({ error, event, kind }) => {
	const { requestId } = event.locals;
	// Anything but an unknown error (a missing page, for example) already has words meant for people.
	if (kind !== 'unknown') return { requestId };
	const { method } = event.request;
	console.error(`${requestId} ${method} ${event.route.id ?? 'no route'}:`, loggable(error));
	// Two changes that met, where nothing answered it itself, still say what happened (errors.ts).
	return { message: shownFor(error), requestId };
};
