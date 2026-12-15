import { redirect } from '@sveltejs/kit';
import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import { resolve as routeTo } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { loggable } from '#lib/server/errors.ts';
import { sessionFromCookie } from '#lib/server/session-cookie.ts';
import { memberOf } from '#lib/server/team/index.ts';

/**
 * Every page in the app needs someone signed in, checked once here so no page can forget it. The
 * one exception, until the example SOP gets a page of its own: a document page, which the landing
 * page's "See an example SOP" opens for anyone, and which today holds only that example.
 */
const needsSignIn = (routeId: string | null) =>
	!!routeId?.startsWith('/(app)/') && routeId !== '/(app)/documents/[id]';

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
	// The time spent here, without the network: what `pnpm perf` reads on the live site.
	response.headers.set('server-timing', `app;dur=${(performance.now() - started).toFixed(1)}`);
	if (event.locals.account && !response.headers.has('cache-control'))
		response.headers.set('cache-control', 'private, no-store');
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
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
	return { message: 'Something went wrong on our side. Please try again in a moment.', requestId };
};
