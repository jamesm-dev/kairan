import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import { loggable } from '#lib/server/errors.ts';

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
	const response = await resolve(event);
	// The time spent here, without the network: what `pnpm perf` reads on the live site.
	response.headers.set('server-timing', `app;dur=${(performance.now() - started).toFixed(1)}`);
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
	console.error(`${requestId} ${method} ${event.url.pathname}:`, loggable(error));
	return { message: 'Something went wrong on our side. Please try again in a moment.', requestId };
};
