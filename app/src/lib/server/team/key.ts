/**
 * A team's own Claude key (ADR-0021 rules 5 to 7, TSK-78D964). Set, replaced and removed by the team
 * owner only; locked with AES-256-GCM under a secret the database does not hold, with the team's id bound
 * in, so a copy of the database opens nothing and a sealed key moved to another team does not open
 * either. The key itself never leaves this file except to whoever opens it: not to a page, a log, an
 * error or the record. Nothing uses it yet.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import { membership, teamKey } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { ownerOf, type Done, type Member } from './index.ts';

/** The secret the keys are locked under: at least this long, so that it cannot be guessed. */
export const SECRET_MIN_LENGTH = 32;
const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type KeyStatus = { lastFour: string; setAt: Date } | null;

/** The 32-byte key AES-256-GCM needs, drawn from the secret; null when there is no usable secret. */
export function lockFrom(secret: string | null | undefined): Buffer | null {
	if (!secret || secret.length < SECRET_MIN_LENGTH) return null;
	return Buffer.from(hkdfSync('sha256', secret, '', 'kairan team key v1', 32));
}

/** Locks `key` for one team: what is stored is `v1:` and the nonce, tag and locked key, in base64url. */
export function seal(lock: Buffer, organizationId: string, key: string): string {
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv('aes-256-gcm', lock, iv);
	cipher.setAAD(Buffer.from(organizationId, 'utf8'));
	const body = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
	return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}

/** The key, or null when it was locked under another secret, for another team, or was changed. */
export function unseal(lock: Buffer, organizationId: string, sealed: string): string | null {
	const [version, packed] = sealed.split(':');
	if (version !== VERSION || !packed) return null;
	const raw = Buffer.from(packed, 'base64url');
	if (raw.length <= IV_BYTES + TAG_BYTES) return null;
	try {
		const decipher = createDecipheriv('aes-256-gcm', lock, raw.subarray(0, IV_BYTES));
		decipher.setAAD(Buffer.from(organizationId, 'utf8'));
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
 * A Claude API key as Anthropic's console gives it, or a problem in words. The words never repeat what
 * was pasted: a key pasted into the wrong box is still a key.
 */
export function checkKey(value: unknown): { key: string } | { problem: string } {
	const key = typeof value === 'string' ? value.trim() : '';
	if (key === '') return { problem: 'Paste the key first.' };
	if (!key.startsWith('sk-ant-') || !/^[A-Za-z0-9_-]{20,300}$/.test(key)) {
		return {
			problem:
				'That does not look like a Claude API key. Copy it again from console.anthropic.com: it starts with sk-ant-.'
		};
	}
	return { key };
}

const said = (owner: Member, now: Date, type: string): NewEvent => ({
	type,
	actorLabel: owner.label,
	viaAgent: false,
	at: now,
	// The record says what happened to the key, never which key: not even its last four.
	before: null,
	after: null,
	reason: null,
	organizationId: owner.organizationId
});

const NOT_OWNER = 'Only the team owner can do that.';

/** Thrown inside a change to undo it, with the words to show instead. */
class Refused extends Error {
	constructor(readonly problem: string) {
		super(problem);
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

/** The team's key as the owner sees it: its last four characters and when it was set. Owners only. */
export async function teamKeyStatus(
	db: Db,
	actorId: string
): Promise<{ status: KeyStatus } | null> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return null;
	const [row] = await db
		.select({ lastFour: teamKey.lastFour, setAt: teamKey.setAt })
		.from(teamKey)
		.where(eq(teamKey.organizationId, owner.organizationId));
	return { status: row ?? null };
}

/** Adds the team's key, or replaces it. Refused when `lock` is null: the site has no secret yet. */
export async function setTeamKey(
	db: Db,
	actorId: string,
	input: { key: string },
	lock: Buffer | null,
	now: Date
): Promise<Done> {
	const owner = await ownerOf(db, actorId);
	if (!owner) return { ok: false, problem: NOT_OWNER };
	if (!lock) return { ok: false, problem: NOT_SET_UP };
	const checked = checkKey(input?.key);
	if ('problem' in checked) return { ok: false, problem: checked.problem };

	const row = {
		organizationId: owner.organizationId,
		sealed: seal(lock, owner.organizationId, checked.key),
		lastFour: checked.key.slice(-4),
		setAt: now
	};
	let type = 'key.added';
	try {
		await record(
			db,
			() => [said(owner, now, type)],
			async (tx) => {
				await stillOwner(tx, actorId, owner);
				// Added when there was none, replaced when there was: decided by the write, not by a look first.
				const added = await tx
					.insert(teamKey)
					.values(row)
					.onConflictDoNothing()
					.returning({ id: teamKey.organizationId });
				if (added.length === 0) {
					await tx.update(teamKey).set(row).where(eq(teamKey.organizationId, owner.organizationId));
					type = 'key.replaced';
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
	try {
		await record(db, [said(owner, now, 'key.removed')], async (tx) => {
			await stillOwner(tx, actorId, owner);
			const gone = await tx
				.delete(teamKey)
				.where(eq(teamKey.organizationId, owner.organizationId))
				.returning({ id: teamKey.organizationId });
			// Only a removal that happened is in the record: a second click finds nothing and says so.
			if (gone.length === 0) throw new NothingToRemove();
		});
	} catch (error) {
		if (error instanceof NothingToRemove)
			return { ok: false, problem: 'There is no key to remove.' };
		if (error instanceof Refused) return { ok: false, problem: error.problem };
		throw error;
	}
	return { ok: true };
}
