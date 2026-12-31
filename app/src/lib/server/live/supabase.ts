/**
 * The published live signal (ADR-0024, TSK-B3DBC5), code only until the spike (TSK-B9F038) has run it against
 * the real service. After a change commits, each person who has something new gets one `realtime.send` over
 * Kairan's own database connection: no text at all (the payload is `{}`), on a private channel whose name only
 * that person's pass can open. A lost signal loses nothing: the list catches up when the page looks.
 *
 * No `$app` import and no local database in here: the Netlify functions use this file too.
 */
import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { liveAddress } from '#lib/live/address.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { addSink } from './signals.ts';

/** Like JOB_SECRET: long enough that guessing it is out of the question. */
export const MIN_LIVE_KEY = 32;

export type LiveSettings = { key: string; wss: string };

/**
 * The two settings, if the published site has both and both are well formed; otherwise null, and nothing
 * live is used. Never repeats a value.
 */
export function liveSettings(
	env: { LIVE_SIGNING_KEY?: string | undefined; LIVE_WSS_URL?: string | undefined },
	hosted: boolean
): LiveSettings | null {
	if (!hosted) return null;
	const key = env.LIVE_SIGNING_KEY?.trim();
	const wss = liveAddress(env.LIVE_WSS_URL);
	return key && key.length >= MIN_LIVE_KEY && wss ? { key, wss } : null;
}

/**
 * The private channel of one person: `kairan:` and a keyed hash of their account id. Whoever does not hold
 * the key cannot work out anyone's channel, and nobody can work out an account id from it.
 */
export function topicFor(accountId: string, key: string): string {
	return 'kairan:' + createHmac('sha256', key).update(accountId).digest('hex');
}

/** Signals being sent right now, so a function that is about to end (or freeze) can wait for them. */
const pending = new Set<Promise<void>>();

/** Waits for the signals in flight, but never more than `ms`: a slow live service holds nobody up. */
export async function flushLive(ms = 2000): Promise<void> {
	if (pending.size === 0) return;
	let timer: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([
		Promise.allSettled([...pending]),
		new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))
	]);
	clearTimeout(timer);
}

/** What may be said about a failure: the database's code or the kind of error, never a topic or an id. */
function reason(error: unknown): string {
	const inner = (error as { cause?: unknown } | null)?.cause ?? error;
	const code = (inner as { code?: unknown } | null)?.code;
	if (typeof code === 'string') return code;
	return inner instanceof Error ? inner.name : 'unknown';
}

/**
 * Sends one signal to one person. `realtime.send(payload, event, topic, private)` with named arguments, as
 * the Supabase docs show it; the payload is `{}`. Fails (with a warning in Supabase) until a client has
 * connected that day, which is harmless here: a signal lost loses nothing.
 */
async function sendTo(db: Db, topic: string): Promise<void> {
	await db.execute(
		sql`select realtime.send(payload => '{}'::jsonb, event => 'new', topic => ${topic}::text, private => true)`
	);
}

/**
 * Hangs on to the in-process signals (`addSink`) and sends each person's own on to Supabase. Errors are
 * swallowed and logged without the channel's name or anyone's id. Returns how to stop.
 */
export function registerLiveSink(deps: {
	db: Db | (() => Promise<Db>);
	settings: LiveSettings;
}): () => void {
	const { db, settings } = deps;
	return addSink(async (accountIds) => {
		const run = (async () => {
			let handle: Db;
			try {
				handle = typeof db === 'function' ? await db() : db;
			} catch (error) {
				console.error('live: the live service could not be reached:', reason(error));
				return;
			}
			// One at a time: the database connection runs one query after another anyway.
			for (const id of accountIds) {
				try {
					await sendTo(handle, topicFor(id, settings.key));
				} catch (error) {
					console.error('live: a signal could not be sent:', reason(error));
				}
			}
		})();
		pending.add(run);
		try {
			await run;
		} finally {
			pending.delete(run);
		}
	});
}

/**
 * For a Netlify function: signals made while it runs go out on its own database connection, and closing
 * waits for them (briefly). Without both settings it changes nothing.
 */
export function withLiveSignals(
	opened: Opened,
	env: { LIVE_SIGNING_KEY?: string | undefined; LIVE_WSS_URL?: string | undefined }
): Opened {
	const settings = liveSettings(env, true);
	if (!settings) return opened;
	const stop = registerLiveSink({ db: opened.db, settings });
	return {
		db: opened.db,
		close: async () => {
			await flushLive();
			stop();
			await opened.close();
		}
	};
}
