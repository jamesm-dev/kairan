/**
 * The provider links of an account (ADR-0045 rules 4 to 6 and 10): who a provider's account is, the rules for a
 * first sign-in, connecting, disconnecting and setting a first password. A link holds the provider, its stable
 * id, the verified email and when it was made; never a token, a name or a picture. Like sign-in, none of it
 * writes to the record: an account in no team has none (accounts/index.ts createAccount is the same).
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import {
	checkNewPassword,
	newRecoveryCodes,
	startSession,
	type Account,
	type NewSession,
	type Problems
} from '#lib/server/accounts/index.ts';
import { hashPassword } from '#lib/server/accounts/password.ts';
import { account, recoveryCode, signInLink } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import type { Identity } from './exchange.ts';
import type { Provider } from './providers.ts';

const uniqueViolation = (error: unknown) => {
	const cause = (error as { cause?: { code?: string } })?.cause ?? (error as { code?: string });
	return cause?.code === '23505';
};

/** Only a stored scrypt hash is a password: '' (no password yet, as for a provider-only account) is not. */
const hasPassword = (hash: string) => hash.startsWith('scrypt$');

/** A person whose provider account is linked to an account that is not deleted: a new session, or null. */
export async function signInThroughLink(
	db: Db,
	provider: Provider,
	subject: string,
	now: Date
): Promise<{ account: Account; session: NewSession } | null> {
	const [found] = await db
		.select({ id: account.id, email: account.email })
		.from(signInLink)
		.innerJoin(account, eq(account.id, signInLink.accountId))
		.where(
			and(
				eq(signInLink.provider, provider),
				eq(signInLink.subject, subject),
				isNull(account.deletedAt)
			)
		);
	if (!found) return null;
	const session = await startSession(db, found.id, now);
	return session ? { account: { id: found.id, email: found.email }, session } : null;
}

export type Made =
	| { ok: true; account: Account; session: NewSession; recoveryCodes: string[] }
	| { ok: false; reason: 'exists' | 'again' };

/**
 * A first sign-in whose verified email has no account: a new account with no password, its recovery codes
 * (shown once, never kept), the link and a session, in one transaction. An email that already has an account is
 * never joined to the provider (rule 5): it is refused.
 */
export async function createThroughProvider(
	db: Db,
	provider: Provider,
	identity: Identity,
	now: Date
): Promise<Made> {
	const exists = async () => (await db.$count(account, eq(account.email, identity.email))) > 0;
	if (await exists()) return { ok: false, reason: 'exists' };
	try {
		return await db.transaction(async (tx) => {
			const [row] = await tx
				.insert(account)
				.values({ email: identity.email, passwordHash: '', createdAt: now })
				.returning();
			if (!row) throw new Error('The account was not created.');
			const { codes, rows } = newRecoveryCodes(row.id);
			await tx.insert(recoveryCode).values(rows);
			await tx.insert(signInLink).values({
				provider,
				subject: identity.subject,
				accountId: row.id,
				email: identity.email,
				linkedAt: now
			});
			const session = await startSession(tx, row.id, now);
			if (!session) throw new Error('The session was not made.');
			return {
				ok: true as const,
				account: { id: row.id, email: row.email },
				session,
				recoveryCodes: codes
			};
		});
	} catch (error) {
		if (!uniqueViolation(error)) throw error;
		// The same email or the same provider account arrived twice at once.
		return { ok: false, reason: (await exists()) ? 'exists' : 'again' };
	}
}

export type Connected = 'connected' | 'already' | 'taken' | 'other' | 'gone';

/**
 * Links a provider account to the signed-in person's account (rule 6). Refused when that provider account is
 * linked to another account ('taken'), or this account already has another one of the same provider ('other').
 */
export async function connectProvider(
	db: Db,
	accountId: string,
	provider: Provider,
	identity: Identity,
	now: Date
): Promise<Connected> {
	try {
		return await db.transaction(async (tx) => {
			// Locked: a deletion under way finishes first, and the account is then gone.
			const [row] = await tx
				.select({ id: account.id })
				.from(account)
				.where(and(eq(account.id, accountId), isNull(account.deletedAt)))
				.for('update');
			if (!row) return 'gone' as const;
			const [held] = await tx
				.select({ accountId: signInLink.accountId })
				.from(signInLink)
				.where(and(eq(signInLink.provider, provider), eq(signInLink.subject, identity.subject)));
			if (held) return held.accountId === accountId ? ('already' as const) : ('taken' as const);
			if (
				await tx.$count(
					signInLink,
					and(eq(signInLink.accountId, accountId), eq(signInLink.provider, provider))
				)
			)
				return 'other' as const;
			await tx.insert(signInLink).values({
				provider,
				subject: identity.subject,
				accountId,
				email: identity.email,
				linkedAt: now
			});
			return 'connected' as const;
		});
	} catch (error) {
		// Linked by another request between the look and the insert.
		if (uniqueViolation(error)) return 'taken';
		throw error;
	}
}

/**
 * Takes a provider off the account, unless that would leave no way in: no password and no other provider
 * (rule 6). Locked on the account, so two disconnects at once cannot each see the other provider still there.
 */
export async function disconnectProvider(
	db: Db,
	accountId: string,
	provider: Provider
): Promise<'disconnected' | 'no-way-in' | 'not-linked'> {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.select({ passwordHash: account.passwordHash })
			.from(account)
			.where(and(eq(account.id, accountId), isNull(account.deletedAt)))
			.for('update');
		if (!row) return 'not-linked' as const;
		const links = await tx
			.select({ provider: signInLink.provider })
			.from(signInLink)
			.where(eq(signInLink.accountId, accountId));
		if (!links.some((l) => l.provider === provider)) return 'not-linked' as const;
		if (!hasPassword(row.passwordHash) && links.every((l) => l.provider === provider))
			return 'no-way-in' as const;
		await tx
			.delete(signInLink)
			.where(and(eq(signInLink.accountId, accountId), eq(signInLink.provider, provider)));
		return 'disconnected' as const;
	});
}

/**
 * A first password for an account that has none (rule 6), checked and hashed as at sign-up. Only while there
 * is none: an account that has a password changes it on Account, with the current one.
 */
export async function setFirstPassword(
	db: Db,
	accountId: string,
	input: { password: string; confirm: string }
): Promise<{ ok: true } | { ok: false; problems: Problems }> {
	const problems = checkNewPassword(input?.password, input?.confirm);
	if (Object.keys(problems).length > 0) return { ok: false, problems };
	const passwordHash = await hashPassword(input.password);
	// Only while the hash is still empty, so it cannot replace a password set meanwhile.
	const set = await db
		.update(account)
		.set({ passwordHash })
		.where(and(eq(account.id, accountId), eq(account.passwordHash, ''), isNull(account.deletedAt)))
		.returning({ id: account.id });
	if (set.length === 0)
		return {
			ok: false,
			problems: { form: 'You already have a password. Change it from your Account page.' }
		};
	return { ok: true };
}

export type Methods = {
	hasPassword: boolean;
	links: { provider: Provider; linkedAt: Date }[];
};

/** How this account can sign in: whether it has a password, and each provider linked with when. */
export async function methodsOf(db: Db, accountId: string): Promise<Methods> {
	const [row] = await db
		.select({ passwordHash: account.passwordHash })
		.from(account)
		.where(eq(account.id, accountId));
	const links = await db
		.select({ provider: signInLink.provider, linkedAt: signInLink.linkedAt })
		.from(signInLink)
		.where(eq(signInLink.accountId, accountId))
		.orderBy(asc(signInLink.linkedAt));
	return {
		hasPassword: hasPassword(row?.passwordHash ?? ''),
		links: links.flatMap((l) =>
			l.provider === 'google' || l.provider === 'github'
				? [{ provider: l.provider, linkedAt: l.linkedAt }]
				: []
		)
	};
}

/** Deleting an account deletes its provider links, and with them the address they held (rule 10). Run inside the deletion. */
export async function removeProviderLinks(db: Db, accountId: string): Promise<void> {
	await db.delete(signInLink).where(eq(signInLink.accountId, accountId));
}
