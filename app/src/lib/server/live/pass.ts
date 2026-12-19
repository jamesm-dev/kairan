/**
 * The pass (ADR-0024, TSK-E4C688): what lets one person's page or assistant listen to their own live
 * channel and nothing else. Five minutes, one topic. Code only until the spike (TSK-B9F038).
 *
 * Which key signs it is the owner's decision (see the ADR-0024 amendment draft): Supabase has no key that
 * can sign for Realtime alone. This file signs HS256 with LIVE_SIGNING_KEY because that is the one form a
 * single secret setting can take; a custom issuer with an asymmetric key would replace `signPass` and
 * nothing else. The channel is bound by a claim, `kairan_topic`, that the policy on realtime.messages compares
 * with the topic being joined.
 */
import { createHmac } from 'node:crypto';
import type { Db } from '#lib/server/db/types.ts';
import { authenticate } from '#lib/server/agents/tokens.ts';
import { loggable } from '#lib/server/errors.ts';
import { topicFor, type LiveSettings } from './supabase.ts';

export const PASS_LASTS_SECONDS = 5 * 60;

const b64 = (value: string | Buffer) => Buffer.from(value).toString('base64url');

/**
 * A signed pass for one topic. Claims: `role` authenticated (what the policy's `to authenticated` needs),
 * `aud` authenticated (as Supabase's own tokens carry), `kairan_topic`, `iat`, `exp`. No `sub`: the sources
 * read call it optional, and a policy here never needs it. UNKNOWN until the spike: whether Realtime wants
 * `iss`, `kid` or `sub`.
 */
export function signPass(args: { key: string; topic: string; now: Date; seconds?: number }): {
	pass: string;
	expiresAt: Date;
} {
	const iat = Math.floor(args.now.getTime() / 1000);
	const exp = iat + (args.seconds ?? PASS_LASTS_SECONDS);
	const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
	const body = b64(
		JSON.stringify({
			role: 'authenticated',
			aud: 'authenticated',
			kairan_topic: args.topic,
			iat,
			exp
		})
	);
	const signature = createHmac('sha256', args.key).update(`${head}.${body}`).digest();
	return { pass: `${head}.${body}.${b64(signature)}`, expiresAt: new Date(exp * 1000) };
}

const HEADERS = { 'cache-control': 'no-store', 'content-type': 'application/json' };
const answer = (status: number, body: unknown, more: HeadersInit = {}) =>
	new Response(body === null ? null : JSON.stringify(body), {
		status,
		headers: { ...HEADERS, ...more }
	});

export type PassDeps = {
	/** Null when the live service is not set up: the address then does not exist. */
	settings: LiveSettings | null;
	/** Opened only when a key has to be looked up. */
	db: () => Promise<Db>;
	now: Date;
	client: string;
	/** The person the session cookie names, from the hooks; null signed out. */
	sessionAccountId: string | null;
};

/**
 * POST /notices/pass. The person is the session or, when an `Authorization` header is present, that key and
 * nothing else (the cookie is then ignored): never anything the request says about who. The answer is for
 * that person only, `{ url, topic, pass, expiresAt, lastsMs }`, and is never kept. `lastsMs` is how long the
 * pass lasts, so a browser times its renewal from when the answer arrived, not by its own clock against ours.
 */
export async function handlePass(request: Request, deps: PassDeps): Promise<Response> {
	const { settings } = deps;
	if (!settings) return answer(404, null);
	let accountId: string;
	try {
		if (request.headers.has('authorization')) {
			const signed = await authenticate(
				await deps.db(),
				request.headers.get('authorization'),
				deps.client,
				deps.now
			);
			if (!signed.ok)
				return answer(
					signed.status,
					{ error: signed.message },
					signed.retryAfter ? { 'retry-after': String(signed.retryAfter) } : {}
				);
			accountId = signed.acting.accountId;
		} else {
			// A page of another site could make a browser send this: the answer is not for it.
			const origin = request.headers.get('origin');
			if (origin !== null && origin !== new URL(request.url).origin)
				return answer(403, { error: 'This address is for Kairan’s own pages.' });
			if (!deps.sessionAccountId) return answer(401, { error: 'Sign in first.' });
			accountId = deps.sessionAccountId;
		}
		const topic = topicFor(accountId, settings.key);
		const { pass, expiresAt } = signPass({ key: settings.key, topic, now: deps.now });
		return answer(200, {
			url: settings.wss,
			topic,
			pass,
			expiresAt: expiresAt.toISOString(),
			// How long it lasts, so the page times its renewal from when the pass arrives, not from any clock.
			lastsMs: PASS_LASTS_SECONDS * 1000
		});
	} catch (error) {
		console.error('live: a pass could not be made:', loggable(error));
		return answer(500, { error: 'Something went wrong on Kairan’s side.' });
	}
}
