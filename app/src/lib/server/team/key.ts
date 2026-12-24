/**
 * A team's own AI key, from one of the companies in `PROVIDERS` (ADR-0021 rules 5 to 7, ADR-0022,
 * TSK-78D964). Set, replaced and removed by the team owner only; locked with AES-256-GCM under a secret
 * the database does not hold, with the team's id and the company bound in, so a copy of the database
 * opens nothing, a sealed key moved to another team does not open, and a key marked as another
 * company's does not open either. The key itself never leaves this file except to whoever opens it: not
 * to a page, a log, an error or the record. Only the clash checker opens it (`teamKeyFor`).
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { keyName, providerOf, type ProviderId } from '#lib/ai-providers.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { membership, teamKey } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ownerOf, type Done, type Member } from './index.ts';

/** The secret the keys are locked under: at least this long, so that it cannot be guessed. */
export const SECRET_MIN_LENGTH = 32;
/** v2 binds in the team and the company; v1, before there was a choice, the team alone (Anthropic). */
const VERSION = 'v2';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type KeyStatus = {
	provider: ProviderId;
	lastFour: string;
	setAt: Date;
	/** When the key last failed and why, as one of four fixed codes (key-health.ts); both null while it works. */
	failedAt: Date | null;
	failure: 'refused' | 'no_credit' | 'gone' | 'other' | null;
} | null;

/** What is bound into a sealed key: it opens only for the same team and the same company. */
const boundTo = (organizationId: string, provider: ProviderId) => `${organizationId}/${provider}`;

/** The 32-byte key AES-256-GCM needs, drawn from the secret; null when there is no usable secret. */
export function lockFrom(secret: string | null | undefined): Buffer | null {
	if (!secret || secret.length < SECRET_MIN_LENGTH) return null;
	return Buffer.from(hkdfSync('sha256', secret, '', 'kairan team key v1', 32));
}

/** Locks `key` for one team and company: `v2:` and the nonce, tag and locked key, in base64url. */
export function seal(
	lock: Buffer,
	organizationId: string,
	provider: ProviderId,
	key: string
): string {
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv('aes-256-gcm', lock, iv);
	cipher.setAAD(Buffer.from(boundTo(organizationId, provider), 'utf8'));
	const body = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
	return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}

/**
 * The key, or null when it was locked under another secret, for another team or company, or was changed.
 * A v1 key, saved before there was a choice, was always Anthropic's.
 */
export function unseal(
	lock: Buffer,
	organizationId: string,
	provider: ProviderId,
	sealed: string
): string | null {
	const [version, packed] = sealed.split(':');
	const bound =
		version === VERSION
			? boundTo(organizationId, provider)
			: version === 'v1' && provider === 'anthropic'
				? organizationId
				: null;
	if (bound === null || !packed) return null;
	const raw = Buffer.from(packed, 'base64url');
	if (raw.length <= IV_BYTES + TAG_BYTES) return null;
	try {
		const decipher = createDecipheriv('aes-256-gcm', lock, raw.subarray(0, IV_BYTES));
		decipher.setAAD(Buffer.from(bound, 'utf8'));
		decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
		return Buffer.concat([
			decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
			decipher.final()
		]).toString('utf8');
	} catch {
		return null;
	}
}

/**
 * Beginnings that give a key away as one company's, so that a key pasted under the wrong name is caught
 * and the owner told which name to choose. Only beginnings no other company's keys share.
 */
const TELLTALES: [string, ProviderId][] = [
	['sk-ant-', 'anthropic'],
	['sk-proj-', 'openai'],
	['AIza', 'google'],
	['xai-', 'xai']
];

/**
 * An API key as the chosen company's console gives it, or a problem in words. The words never repeat
 * what was pasted: a key pasted into the wrong box is still a key.
 */
export function checkKey(
	providerValue: unknown,
	value: unknown
): { provider: ProviderId; key: string } | { problem: string } {
	const provider = providerOf(providerValue);
	if (!provider) return { problem: 'Choose the company the key is from.' };
	const key = typeof value === 'string' ? value.trim() : '';
	if (key === '') return { problem: 'Paste the key first.' };
	const other = TELLTALES.find(([start, id]) => key.startsWith(start) && id !== provider.id);
	const looksLike = other && providerOf(other[1]);
	if (looksLike) {
		return {
			problem: `That looks like ${keyName(looksLike, false)}. Choose ${looksLike.label}, or paste your ${provider.name} key.`
		};
	}
	if (
		(provider.starts && !key.startsWith(provider.starts)) ||
		!/^[A-Za-z0-9_-]{20,300}$/.test(key)
	) {
		const starts = provider.starts ? `: it starts with ${provider.starts}` : '';
		return {
			problem: `That does not look like ${keyName(provider, false)}. Copy it again from ${provider.console}${starts}.`
		};
	}
	return { provider: provider.id, key };
}

/** The record says what happened to the key and whose it was, never which key: not even its last four. */
const said = (
	owner: Member,
	now: Date,
	type: string,
	before: ProviderId | null,
	after: ProviderId | null
): NewEvent => ({
	type,
	actorLabel: owner.label,
	viaAgent: false,
	at: now,
	before,
	after,
	reason: null,
	organizationId: owner.organizationId
});

const NOT_OWNER = 'Only the team owner can do that.';

/** Thrown inside a change to undo it, with the words to show instead. */
class Refused extends Error {
	readonly problem: string;
	constructor(problem: string) {
		super(problem);
		this.problem = problem;
	}
}

/**
 * The owner's membership, locked and read again inside the change. Deleting the account takes the same
 * lock, so a key saved at that moment either lands first and leaves with the owner, or is refused.
 */
async function stillOwner(tx: Db, actorId: string, owner: Member): Promise<void> {
	const [held] = await tx
		.select({ id: membership.id })
		.from(membership)
		.where(
			and(
				eq(membership.organizationId, owner.organizationId),
				eq(membership.accountId, actorId),
				isNull(membership.removedAt)
			)
		)
		.for('update');
	if (!held) throw new Refused(NOT_OWNER);
}
/** On the published site before TEAM_KEY_SECRET is set. Plain words: the reader owns a team, not the site. */
export const NOT_SET_UP = 'Saving a key is not switched on for this site yet.';

/** A company the code knows, as the database gives it back (its check allows no other). */
const knownProvider = (value: string): ProviderId => {
	const provider = providerOf(value);
	if (!provider) throw new Error('team_key.provider holds a company that is not in PROVIDERS.');
	return provider.id;
};

/** A failure code the database holds (its check allows no other). */
const knownFailure = (value: string): NonNullable<NonNullable<KeyStatus>['failure']> => {
	if (value !== 'refused' && value !== 'no_credit' && value !== 'gone' && value !== 'other')
		throw new Error('team_key.failure holds a code that is not known.');
	return value;
};

/** The team's key as the owner sees it: whose, its last four characters, and when. Owners only. */
export async function teamKeyStatus(
	db: Db,
	actorId: string
): Promise<{ status: KeyStatus } | null> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return null;
	const [row] = await db
		.select({
			provider: teamKey.provider,
			lastFour: teamKey.lastFour,
			setAt: teamKey.setAt,
			failedAt: teamKey.failedAt,
			failure: teamKey.failure
		})
		.from(teamKey)
		.where(eq(teamKey.organizationId, owner.organizationId));
	return {
		status: row
			? {
					...row,
					provider: knownProvider(row.provider),
					failure: row.failure === null ? null : knownFailure(row.failure)
				}
			: null
	};
}

/** Adds the team's key, or replaces it. Refused when `lock` is null: the site has no secret yet. */
export async function setTeamKey(
	db: Db,
	actorId: string,
	input: { provider: string; key: string },
	lock: Buffer | null,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return { ok: false, problem: NOT_OWNER };
	if (!lock) return { ok: false, problem: NOT_SET_UP };
	const checked = checkKey(input?.provider, input?.key);
	if ('problem' in checked) return { ok: false, problem: checked.problem };

	const row = {
		organizationId: owner.organizationId,
		provider: checked.provider,
		sealed: seal(lock, owner.organizationId, checked.provider, checked.key),
		lastFour: checked.key.slice(-4),
		setAt: now,
		// A new key is a new start: whatever the old one did is not held against it.
		failedAt: null,
		failure: null
	};
	let entry = said(owner, now, 'key.added', null, checked.provider);
	try {
		await record(
			db,
			() => [entry],
			async (tx) => {
				await stillOwner(tx, actorId, owner);
				// Added when there was none, replaced when there was: decided by the write, not by a look first.
				const added = await tx
					.insert(teamKey)
					.values(row)
					.onConflictDoNothing()
					.returning({ id: teamKey.organizationId });
				if (added.length === 0) {
					const [was] = await tx
						.select({ provider: teamKey.provider })
						.from(teamKey)
						.where(eq(teamKey.organizationId, owner.organizationId))
						.for('update');
					await tx.update(teamKey).set(row).where(eq(teamKey.organizationId, owner.organizationId));
					const before = was ? knownProvider(was.provider) : null;
					entry = said(owner, now, 'key.replaced', before, checked.provider);
				}
			}
		);
	} catch (error) {
		if (error instanceof Refused) return { ok: false, problem: error.problem };
		throw error;
	}
	return { ok: true };
}

/** Thrown inside the change to undo it: there was no key, so there is nothing to record. */
class NothingToRemove extends Error {}

/** Removes the team's key. */
export async function removeTeamKey(db: Db, actorId: string, now: Date): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return { ok: false, problem: NOT_OWNER };
	let gone: ProviderId | null = null;
	try {
		await record(
			db,
			() => [said(owner, now, 'key.removed', gone, null)],
			async (tx) => {
				await stillOwner(tx, actorId, owner);
				const [removed] = await tx
					.delete(teamKey)
					.where(eq(teamKey.organizationId, owner.organizationId))
					.returning({ provider: teamKey.provider });
				// Only a removal that happened is in the record: a second click finds nothing and says so.
				if (!removed) throw new NothingToRemove();
				gone = knownProvider(removed.provider);
			}
		);
	} catch (error) {
		if (error instanceof NothingToRemove)
			return { ok: false, problem: 'There is no key to remove.' };
		if (error instanceof Refused) return { ok: false, problem: error.problem };
		throw error;
	}
	return { ok: true };
}

/**
 * A team's key, opened for the clash checker (ADR-0031): the one place the key leaves this file. Null when
 * the team has none, when there is no secret to open it with, or when it does not open (another secret,
 * another team, a changed value): the checker then falls back as if the team had saved nothing. The
 * caller keeps it in memory for one call and never writes it anywhere.
 */
export async function teamKeyFor(
	db: Db,
	lock: Buffer | null,
	organizationId: string
): Promise<{ provider: ProviderId; key: string; setAt: Date } | null> {
	if (!lock) return null;
	const [row] = await db
		.select({ provider: teamKey.provider, sealed: teamKey.sealed, setAt: teamKey.setAt })
		.from(teamKey)
		.where(eq(teamKey.organizationId, organizationId));
	if (!row) return null;
	const provider = providerOf(row.provider);
	if (!provider) return null;
	const key = unseal(lock, organizationId, provider.id, row.sealed);
	return key === null ? null : { provider: provider.id, key, setAt: row.setAt };
}
