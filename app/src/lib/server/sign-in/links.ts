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
	signedInRecently,
	startSession,
	takeOverUnverified,
	RECENT_SIGN_IN_MINUTES,
	type Account,
	type NewSession,
	type Problems,
	type TakenOver
} from '#lib/server/accounts/index.ts';
import { hashPassword } from '#lib/server/accounts/password.ts';
import {
	claimTry,
	counterKey,
	FREE_FAILURES_PER_CLIENT,
	releaseTry,
	tooManyTries
} from '#lib/server/accounts/slowdown.ts';
import { stopLinksOf } from '#lib/server/links/index.ts';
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
	| { ok: false; reason: 'exists' | 'unverified' | 'again' };

/**
 * A first sign-in whose verified email has no account: a new account with no password, its email marked shown, its
 * recovery codes (shown once, never kept), the link and a session, in one transaction. An email that already has an
 * account is never joined to the provider (ADR-0045 rule 5): it is refused, as 'unverified' when nobody ever showed
 * that account to own it, which the person may then claim after a confirmation (ADR-0049 rule 4).
 */
export async function createThroughProvider(
	db: Db,
	provider: Provider,
	identity: Identity,
	now: Date
): Promise<Made> {
	const holder = async () => {
		const [row] = await db
			.select({ deletedAt: account.deletedAt, emailVerifiedAt: account.emailVerifiedAt })
			.from(account)
			.where(eq(account.email, identity.email));
		if (!row) return null;
		return !row.deletedAt && !row.emailVerifiedAt ? ('unverified' as const) : ('exists' as const);
	};
	const held = await holder();
	if (held) return { ok: false, reason: held };
	try {
		return await db.transaction(async (tx) => {
			const [row] = await tx
				.insert(account)
				.values({ email: identity.email, passwordHash: '', createdAt: now, emailVerifiedAt: now })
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
		return { ok: false, reason: (await holder()) ?? 'again' };
	}
}

export type Connected = 'connected' | 'already' | 'taken' | 'other' | 'gone';

/**
 * Links a provider account to the signed-in person's account (rule 6). Refused when that provider account is
 * linked to another account ('taken'), or this account already has another one of the same provider ('other').
 * A provider whose checked email is the account's own marks that email shown (ADR-0049 rule 4).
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
				.select({ id: account.id, email: account.email, emailVerifiedAt: account.emailVerifiedAt })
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
			if (!row.emailVerifiedAt && row.email === identity.email)
				await tx.update(account).set({ emailVerifiedAt: now }).where(eq(account.id, accountId));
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

const ALREADY = 'You already have a password. Change it from your Account page.';

/**
 * A first password for an account that has none (rule 6), checked and hashed as at sign-up. Only while there
 * is none: an account that has a password changes it on Account, with the current one. A password is a new way
 * in, so it needs a sign-in in the last RECENT_SIGN_IN_MINUTES (ADR-0049 rule 1), and the client is counted
 * before the hashing, as a sign-in is.
 */
export async function setFirstPassword(
	db: Db,
	accountId: string,
	token: string,
	input: { password: string; confirm: string },
	now: Date,
	client: string
): Promise<{ ok: true } | { ok: false; problems: Problems }> {
	const problems = checkNewPassword(input?.password, input?.confirm);
	if (Object.keys(problems).length > 0) return { ok: false, problems };
	const form = (text: string) => ({ ok: false as const, problems: { form: text } as Problems });
	const [row] = await db
		.select({ passwordHash: account.passwordHash })
		.from(account)
		.where(and(eq(account.id, accountId), isNull(account.deletedAt)));
	if (!row) return form('Sign in again.');
	// Looked at before any hashing: an account that has a password costs nothing to refuse.
	if (row.passwordHash !== '') return form(ALREADY);
	if (!(await signedInRecently(db, token, accountId, now)))
		return form(
			`For your safety, this needs a fresh sign-in. Sign out, sign in again, then set it within ${RECENT_SIGN_IN_MINUTES} minutes.`
		);
	const clientKey = counterKey('fail-client', client);
	const wait = await claimTry(db, clientKey, FREE_FAILURES_PER_CLIENT, now);
	if (wait > 0) return form(tooManyTries(wait));
	const passwordHash = await hashPassword(input.password);
	// Only while the hash is still empty, so it cannot replace a password set meanwhile.
	const set = await db
		.update(account)
		.set({ passwordHash })
		.where(and(eq(account.id, accountId), eq(account.passwordHash, ''), isNull(account.deletedAt)))
		.returning({ id: account.id });
	if (set.length === 0) return form(ALREADY);
	await releaseTry(db, clientKey);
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

/**
 * Takes over the account that holds an email nobody ever showed to own, for the person a provider has just shown
 * to own it (ADR-0049 rule 4), then stops the public links of that account's own documents: whatever its earlier
 * holder shared is not left open. The person confirmed it first, on the claim page.
 */
export async function claimUnverified(
	db: Db,
	provider: Provider,
	identity: Identity,
	now: Date
): Promise<TakenOver> {
	const taken = await takeOverUnverified(db, provider, identity, now);
	if (taken.ok) await stopLinksOf(db, taken.account.id, now);
	return taken;
}
