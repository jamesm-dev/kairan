import { AsyncLocalStorage } from 'node:async_hooks';

/** Who an agent is acting as, for one request: the person, how the record names them, and the key used. */
export type Acting = {
	accountId: string;
	/** The team they act in: an entry is theirs only in that team. */
	organizationId: string;
	/** The person's label in their team: the actor of every entry they make (never a name or an address). */
	label: string;
	tokenId: string;
	tokenName: string;
};

type Frame = { acting: Acting; evidence: string | null };

const frames = new AsyncLocalStorage<Frame>();

/**
 * Runs `fn` as an agent acting for a person. Everything `fn` does is the person's own: `record()` reads this
 * once and marks their entries "via agent" with the key's name (ADR-0009). Nothing else changes.
 */
export function actingThrough<T>(acting: Acting, fn: () => T): T {
	return frames.run({ acting, evidence: null }, fn);
}

/**
 * Inside `actingThrough`: the words the person said that made the agent act, kept with the entries. Outside
 * it nothing is acting, and the words go nowhere.
 */
export function withEvidence<T>(words: string, fn: () => T): T {
	const frame = frames.getStore();
	if (!frame) return fn();
	return frames.run({ acting: frame.acting, evidence: words.trim() || null }, fn);
}

/**
 * Runs `fn` as Kairan itself, outside any agent: a round closing, a catch-up, the checker's start. These
 * run inside a person's request and write entries under that person's label, but they are not the person's
 * doing, and the record is append-only, so a wrong mark could never be taken back.
 */
export function asKairan<T>(fn: () => T): T {
	return frames.exit(fn);
}

/** The agent acting right now, if any. Read once by `record()`, before its transaction opens. */
export function currentActing(): Frame | null {
	return frames.getStore() ?? null;
}

/** An entry as far as marking goes. */
type Markable = {
	actorLabel: string;
	organizationId?: string | null;
	viaAgent?: boolean;
	agentName?: string | null;
	evidence?: string | null;
};

/**
 * The entries with the agent's mark on those the person made: only an entry whose actor is the acting
 * person's label. Kairan's and the checker's entries, and other people's, are never marked.
 */
export function markedFor<T extends Markable>(entries: T[], frame: Frame | null): T[] {
	if (!frame) return entries;
	const { acting, evidence } = frame;
	return entries.map((e) =>
		e.actorLabel === acting.label && e.organizationId === acting.organizationId
			? { ...e, viaAgent: true, agentName: acting.tokenName, evidence }
			: e
	);
}
