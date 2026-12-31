import { asKairan } from '#lib/server/agents/acting.ts';

/**
 * Tells the worker that the waiting line has something in it (ADR-0023). The worker is registered by
 * whatever runs it; until then, and whenever it fails, nothing happens: the line is also drained on a
 * timer, so a missed kick only makes a check later.
 */
let kicker: (() => unknown) | null = null;

export function setKicker(fn: (() => unknown) | null): void {
	kicker = fn;
}

const FAILED = 'The waiting line could not be kicked; it will be drained on the timer.';

/**
 * Never throws and never rejects. Nobody has to wait for the result; a test may. A failure logs one
 * fixed line: no document text, no key, not even the error, which could carry either.
 */
export function kick(): Promise<void> {
	const p = send();
	pending.add(p);
	void p.then(() => pending.delete(p));
	return p;
}

function send(): Promise<void> {
	const fn = kicker;
	if (!fn) return Promise.resolve();
	try {
		// The checker's work is Kairan's, even when a person's agent asked for it.
		return Promise.resolve(asKairan(fn)).then(
			() => undefined,
			() => {
				console.error(FAILED);
			}
		);
	} catch {
		// A failed kick is not a failed change.
		console.error(FAILED);
		return Promise.resolve();
	}
}

/** Kicks that have not answered yet. */
const pending = new Set<Promise<void>>();

/**
 * Waits for the kicks still in flight, for at most about two seconds, and never rejects. A request calls it
 * after its response is made: on the published site the function may freeze once the answer is sent, and a
 * start that has not left would only come with the timer.
 */
export async function settleKicks(boundMs = 2_000): Promise<void> {
	if (pending.size === 0) return;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const bound = new Promise<void>((resolve) => {
		timer = setTimeout(resolve, boundMs);
	});
	try {
		await Promise.race([Promise.all([...pending]).then(() => undefined), bound]);
	} finally {
		clearTimeout(timer);
	}
}
