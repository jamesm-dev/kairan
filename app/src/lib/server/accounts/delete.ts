/**
 * Deleting one's own account (ADR-0021 rules 2 to 4, TSK-0055CE). The account is emptied, never removed:
 * the record points at it, and what the person wrote stays there under their label.
 */
import { and, count, eq, inArray, isNull, ne } from 'drizzle-orm';
import { currentActing } from '#lib/server/agents/acting.ts';
import { withdrawAll } from '#lib/server/agents/tokens.ts';
import { record, type NewEvent } from '#lib/server/db/record.ts';
import {
	accessReset,
	account,
	draft,
	emailOutbox,
	invite,
	inviteUse,
	membership,
	newDraft,
	notice,
	noticeSetting,
	recoveryCode,
	reminderSent,
	session,
	teamKey
} from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { kick } from '#lib/server/checks/kick.ts';
import { removeProviderLinks } from '#lib/server/sign-in/links.ts';
import { stopLinksOf } from '#lib/server/links/index.ts';
import { letGoOfAll, sendBackOnLeaving } from '#lib/server/rounds/leaving.ts';
import { collided } from '#lib/server/errors.ts';
import { endMembership, memberOf, type Member } from '#lib/server/team/index.ts';
import type { Problems } from './index.ts';
import { verifyPassword } from './password.ts';
import { clearFailures, claimFailureTries, counterKey, tooManyTries } from './slowdown.ts';

/** Thrown inside the change to undo all of it, with the words to show instead. */
class Refused extends Error {
	readonly problem: string;
	constructor(problem: string) {
		super(problem);
		this.problem = problem;
	}
}
const GONE = 'Sign in again to delete your account.';
export const SET_PASSWORD_FIRST = 'Set a password first, then delete your account.';
const PERSON_ONLY = 'Only you, signed in with your password, can delete your account.';
const MET = 'Something else in your team changed at the same moment. Please try again.';
const CHANGED = 'Your team changed just now. Please try again.';

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const formProblem = (form: string) => ({ ok: false as const, problems: { form } as Problems });

/** What stands in for the email of a deleted account: never an address, so nobody can sign in with it. */
export const deletedEmail = (accountId: string) => `deleted:${accountId}`;

/** Why a team owner cannot delete their account yet, or null when they can. */
export async function ownerMustWait(
	db: Db,
	accountId: string,
	member: Member | null
): Promise<string | null> {
	if (!member?.isOwner) return null;
	const [others] = await db
		.select({ n: count() })
		.from(membership)
		.where(
			and(
				eq(membership.organizationId, member.organizationId),
				isNull(membership.removedAt),
				ne(membership.accountId, accountId)
			)
		);
	if ((others?.n ?? 0) === 0) return null;
	return `You own the team “${member.teamName}”, and others are in it. Remove them on the Team page first: handing a team to someone else is not built yet.`;
}

/**
 * Deletes the signed-in person's account after checking their password, counted as a sign-in is. Every
 * session ends, this one too: the caller clears the cookie.
 */
export async function deleteAccount(
	db: Db,
	accountId: string,
	input: { password: string },
	now: Date,
	client: string
): Promise<{ ok: true } | { ok: false; problems: Problems }> {
	// An assistant's key reaches nothing that ends an account (ADR-0009): this is the person's own act.
	if (currentActing()) return formProblem(PERSON_ONLY);
	const password = text(input?.password);
	const [row] = await db
		.select()
		.from(account)
		.where(and(eq(account.id, accountId), isNull(account.deletedAt)));
	if (!row) return formProblem(GONE);
	// An account that only signs in with Google or GitHub has no password to ask for: it sets one first (ADR-0045),
	// and the check below is not weakened for it.
	if (!row.passwordHash.startsWith('scrypt$')) return formProblem(SET_PASSWORD_FIRST);
	if (password === '') return { ok: false, problems: { current: 'Enter your password.' } };

	const emailKey = counterKey('fail-email', row.email);
	const clientKey = counterKey('fail-client', text(client));
	// Claimed before any scrypt work: a burst of guesses cannot all get through.
	const wait = await claimFailureTries(db, emailKey, clientKey, now);
	if (wait > 0) return formProblem(tooManyTries(wait));
	if (!(await verifyPassword(password, row.passwordHash))) {
		return { ok: false, problems: { current: 'That is not your password.' } };
	}
	await clearFailures(db, emailKey, clientKey);

	const member = await memberOf(db, accountId);
	const waitFor = await ownerMustWait(db, accountId, member);
	if (waitFor) return formProblem(waitFor);

	// The links of their solo documents stop first, each recorded as its own change (ADR-0044 rule 9): it opens its
	// own record() calls, so it is not given the transaction below. A deletion refused after this leaves them off.
	await stopLinksOf(db, accountId, now);

	const emptied = async (tx: Db) => {
		await tx.delete(draft).where(eq(draft.accountId, accountId));
		await tx.delete(newDraft).where(eq(newDraft.accountId, accountId));
		// Changes that went back to them, and were never picked up, go as their drafts do (ADR-0026).
		await letGoOfAll(tx, accountId, now);
		// Their keys stop working at once, and what was kept for telling them things goes: notices and how
		// they wanted them, the reminders sent, and the emails a computer kept for their address.
		await withdrawAll(tx, accountId, now);
		await tx.delete(notice).where(eq(notice.accountId, accountId));
		await tx.delete(noticeSetting).where(eq(noticeSetting.accountId, accountId));
		await tx.delete(reminderSent).where(eq(reminderSent.accountId, accountId));
		await tx.delete(emailOutbox).where(eq(emailOutbox.toAddress, row.email));
		await tx.delete(session).where(eq(session.accountId, accountId));
		await tx.delete(recoveryCode).where(eq(recoveryCode.accountId, accountId));
		// The Google or GitHub accounts linked to it go too, with the address they held (ADR-0045 rule 10).
		await removeProviderLinks(tx, accountId);
		// Their reset links go as their recovery codes do: a link must never open an emptied account (ADR-0041).
		await tx.delete(accessReset).where(eq(accessReset.accountId, accountId));
		// A personal invite this account used no longer names an address: it keeps a marker that is not one, never
		// null (null would make it a link for anyone). Invites for the address that were not used stay.
		await tx
			.update(invite)
			.set({ email: deletedEmail(accountId) })
			.where(
				inArray(
					invite.id,
					tx
						.select({ id: inviteUse.inviteId })
						.from(inviteUse)
						.where(and(eq(inviteUse.accountId, accountId), eq(inviteUse.once, true)))
				)
			);
		await tx
			.update(account)
			.set({ email: deletedEmail(accountId), passwordHash: '', deletedAt: now })
			.where(eq(account.id, accountId));
	};
	// The account's row, locked and read again: a second request at this moment waits, then finds the
	// account gone and records nothing.
	const stillHere = async (tx: Db) => {
		const [live] = await tx
			.select({ id: account.id })
			.from(account)
			// Also still the password just checked: a reset or recovery that committed meanwhile asks for a new sign-in.
			.where(
				and(
					eq(account.id, accountId),
					eq(account.passwordHash, row.passwordHash),
					isNull(account.deletedAt)
				)
			)
			.for('update');
		if (!live) throw new Refused(GONE);
	};

	try {
		// Someone in no team has no team record: the account is only emptied. Their solo documents (ADR-0044 rule 9) stay
		// as they are: the account's row stays and is marked deleted, which is what makes the access check give nobody
		// a right to them, and the words in them stay in the record. Their public links were stopped above.
		if (!member) {
			await db.transaction(async (tx) => {
				await stillHere(tx);
				// Nor did they join one since: that would need a team of their own, and a record of it.
				if (await memberOf(tx, accountId)) throw new Refused(CHANGED);
				await emptied(tx);
			});
			return { ok: true };
		}

		const said = (type: string, before: string | null, reason: string | null): NewEvent => ({
			type,
			actorLabel: member.label,
			viaAgent: false,
			at: now,
			before,
			after: null,
			reason,
			organizationId: member.organizationId
		});
		// The list grows inside the change, as when the owner removes a member: one entry for every invite
		// link and key a departing owner leaves behind, and for every share withdrawn.
		const events = [said('member.left', member.label, 'Deleted their account.')];
		// A round they leave behind may be over: its wording pass is queued, and the checker started after.
		let passOffered = false;
		await record(db, events, async (tx) => {
			// Their waiting changes go back first (ADR-0026). That locks those documents before the account and
			// the membership, the order a round going out or a share takes them in. Undone if the account is gone.
			const leaving = { accountId, label: member.label };
			passOffered = await sendBackOnLeaving(tx, member.organizationId, leaving, now, events);
			await stillHere(tx);
			// Their membership, locked: if the owner removed them a moment ago, start again from the top.
			const [held] = await tx
				.select({ id: membership.id })
				.from(membership)
				.where(and(eq(membership.accountId, accountId), isNull(membership.removedAt)))
				.for('update');
			if (!held) throw new Refused(CHANGED);
			if (member.isOwner) {
				// The links first, then the count: a join at this very moment either lands before the links
				// are withdrawn, and is counted, or finds its link withdrawn (joinWithInvite locks the link).
				const withdrawn = await tx
					.update(invite)
					.set({ withdrawnAt: now })
					.where(and(eq(invite.organizationId, member.organizationId), isNull(invite.withdrawnAt)))
					.returning({ id: invite.id });
				const waitFor = await ownerMustWait(tx, accountId, member);
				if (waitFor) throw new Refused(waitFor);
				for (let i = 0; i < withdrawn.length; i++)
					events.push(said('invite.withdrawn', null, null));
				// The team's AI key is paid for by its owner: nobody is left to answer for it.
				const [key] = await tx
					.delete(teamKey)
					.where(eq(teamKey.organizationId, member.organizationId))
					.returning({ provider: teamKey.provider });
				if (key) events.push(said('key.removed', key.provider, null));
			}
			await endMembership(tx, member, leaving, now, events);
			await emptied(tx);
		});
		if (passOffered) void kick();
		return { ok: true };
	} catch (error) {
		if (error instanceof Refused) return formProblem(error.problem);
		// A share or a placement changing at this moment can lock in the other order: the database undoes one of the
		// two, and nothing of the deletion itself was written. Public links stopped before it stay stopped, as above.
		if (collided(error)) return formProblem(MET);
		throw error;
	}
}
