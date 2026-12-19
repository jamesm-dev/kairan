/**
 * The live signal (ADR-0024), in this process. A signal says only that a person has something new: it
 * carries no text and no kind, and the person's list is how they find out what. On a computer, a test and
 * the preview, this is all there is. A later adapter (Supabase Realtime) hangs on with `addSink`.
 *
 * It lives on `globalThis`: the dev server loads modules again on a change, and a second copy would lose
 * everyone listening.
 */
type Listener = () => void;
type Sink = (accountIds: string[]) => void | Promise<void>;
type Hub = { listeners: Map<string, Set<Listener>>; sinks: Set<Sink> };

const KEY = Symbol.for('kairan.live.hub');
const holder = globalThis as unknown as Record<symbol, Hub | undefined>;
const hub: Hub = (holder[KEY] ??= { listeners: new Map(), sinks: new Set() });

/** Hears every signal for one person, until the returned function is called. */
export function listen(accountId: string, fn: Listener): () => void {
	const set = hub.listeners.get(accountId) ?? new Set<Listener>();
	set.add(fn);
	hub.listeners.set(accountId, set);
	return () => {
		set.delete(fn);
		if (set.size === 0 && hub.listeners.get(accountId) === set) hub.listeners.delete(accountId);
	};
}

/** Hears every signal for everyone: where a service outside this process is told. Returns how to stop. */
export function addSink(fn: Sink): () => void {
	hub.sinks.add(fn);
	return () => {
		hub.sinks.delete(fn);
	};
}

/**
 * Tells these people they have something new. Never throws and never waits: it returns at once, and the
 * listeners and sinks run a moment later, each on its own, so one that fails changes nothing for the rest.
 * Call it only after the transaction that made the news has committed.
 */
export function publish(accountIds: Iterable<string>): void {
	try {
		const ids = [...new Set(accountIds)];
		if (ids.length === 0) return;
		queueMicrotask(() => {
			for (const id of ids) {
				for (const fn of [...(hub.listeners.get(id) ?? [])]) {
					try {
						fn();
					} catch {
						// A listener that fails is its own business.
					}
				}
			}
			for (const sink of [...hub.sinks]) {
				try {
					Promise.resolve(sink(ids)).catch(() => undefined);
				} catch {
					// Nor does a sink stop the others.
				}
			}
		});
	} catch {
		// A signal is never worth a failed change.
	}
}
