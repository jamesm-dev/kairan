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
	const fn = kicker;
	if (!fn) return Promise.resolve();
	try {
		return Promise.resolve(fn()).then(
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
