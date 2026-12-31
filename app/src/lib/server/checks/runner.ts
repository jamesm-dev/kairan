/**
 * The ways the worker is started (ADR-0023 rule 2, ADR-0031 rule 5). On the published site it is the
 * `check-background` function, started by a post carrying `JOB_SECRET`, whose address and secret come from
 * the site's own settings and never from a request. On a computer it runs inside the dev server: a submit
 * kicks it after its change has committed, and a timer picks up what is due later. Unit tests never start
 * either.
 *
 * Packaged into the Netlify functions: nothing here may import `$app/*` or the in-process database.
 */
import type { Db } from '#lib/server/db/types.ts';
import { check } from '#lib/server/jobs/check.ts';
import { mayStartJob } from '#lib/server/jobs/jobs.ts';
import { lockFrom } from '#lib/server/team/key.ts';
import { setKicker } from './kick.ts';
import { ceilingsOf, postToBackground, settingOf } from './settings.ts';
import { drainAll, type Deps } from './worker.ts';

export { postToBackground, settingOf };

type Env = Record<string, string | undefined>;

/** The worker's settings in the Netlify function, which is always the published site. */
export function depsFromEnv(env: Env): Deps {
	return {
		setting: settingOf(env.MEDIATOR),
		hosted: true,
		ownerKey: env.ANTHROPIC_API_KEY?.trim() || undefined,
		lock: lockFrom(env.TEAM_KEY_SECRET?.trim()),
		// Not a whole number of dollars: the function stops rather than guess (ADR-0040 rule 6).
		ceilings: ceilingsOf(env)
	};
}

const REFUSED = 'check: refused, the caller did not show the job secret';

/**
 * What `check-background` does: only for a caller who shows the secret, it drains the waiting line.
 * Netlify answers the caller at once, and nobody sees a refusal, so it is written to the log.
 */
export async function checkBackground(
	request: Request,
	a: {
		env: Env;
		open: () =>
			{ db: Db; close: () => Promise<void> } | Promise<{ db: Db; close: () => Promise<void> }>;
		clock?: () => Date;
	}
): Promise<void> {
	if (!mayStartJob(request.headers.get('authorization'), a.env.JOB_SECRET)) {
		console.warn(REFUSED);
		return;
	}
	const { db, close } = await a.open();
	try {
		await check(db, a.clock, depsFromEnv(a.env));
	} catch {
		// A driver error repeats the values it was sent: one fixed line, nothing of it. The timer tries again.
		console.error(FAILED);
	} finally {
		await close();
	}
}

/** On the published site, a kick starts the background function. Nothing waits for its answer. */
export function registerPublishedRunner(a: { url: string; secret: string; fetch?: typeof fetch }) {
	setKicker(() => postToBackground(a));
}

const FAILED = 'The clash checker run failed; it will try again on the timer.';

/**
 * The runner on a computer. One drain at a time: a kick while one runs makes it go round once more, so
 * nothing that committed in the meantime is missed. A failure logs one fixed line, never the error, which
 * could carry document text or a key. Returns what stops it.
 */
export function startLaptopRunner(a: {
	db: () => Promise<Db>;
	deps: () => Promise<Deps> | Deps;
	clock?: () => Date;
	/** How often the timer looks for what is due later: about every 10 seconds. */
	everyMs?: number;
}): () => void {
	const clock = a.clock ?? (() => new Date());
	let running: Promise<void> | null = null;
	let again = false;
	const run = (): Promise<void> => {
		if (running) {
			again = true;
			return running;
		}
		running = (async () => {
			do {
				again = false;
				try {
					await drainAll(await a.db(), await a.deps(), clock, { budgetMs: 5 * 60 * 1000 });
				} catch {
					console.error(FAILED);
				}
			} while (again);
		})().finally(() => {
			running = null;
		});
		return running;
	};
	setKicker(run);
	const timer = setInterval(() => void run(), a.everyMs ?? 10_000);
	timer.unref();
	return () => {
		clearInterval(timer);
		setKicker(null);
	};
}
