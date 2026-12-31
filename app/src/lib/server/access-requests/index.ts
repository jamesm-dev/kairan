/**
 * Requests for access (ADR-0044 rules 2 and 4; TSK-25FB86, TSK-50F90E, TSK-8FA1B2). Anyone may ask for a team with
 * an email, a role and a team name. A site admin approves or declines; an approval makes a one-time link, open
 * 7 days, that lets that address sign up or sign in and then starts a new team named from the request, with
 * that account as its owner. Only the SHA-256 of the link's token is kept, as invite links and access reset
 * links do (ADR-0003, ADR-0041); the token comes back once, to the admin who made it.
 *
 * A request belongs to no team until its link is used, so its changes have no entry in the record (every entry
 * names a team or a document). The team it starts does: its first entry names the request. Who decided and when
 * stay on the request itself. Times are passed in, never read here.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gt, isNull } from 'drizzle-orm';
import { escapeHtml } from '#lib/email.ts';
import { checkEmail } from '#lib/server/accounts/index.ts';
import {
	claimTry,
	counterKey,
	countLookup,
	FREE_ASKS_PER_CLIENT,
	tooManyTries
} from '#lib/server/accounts/slowdown.ts';
import { accessRequest, account } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import type { Mail } from '#lib/server/email/mailer.ts';
import { createTeam, isId, memberOf, uniqueViolation } from '#lib/server/team/index.ts';
import { isSiteAdmin } from './admin.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long an approval's link works (ADR-0044 rule 4). */
export const LINK_DAYS = 7;
export const MOST_CHARACTERS = 100;

const NOT_ADMIN = 'Only a site admin can do that.';
const NOT_VALID =
	'This link does not work. It may have been used or have run out. Ask for access again, or ask whoever sent it for a new one.';
const WRONG_ADDRESS =
	'This link is for another email address. Sign out, then open the link again and use the address it names.';
const IN_A_TEAM =
	'You already belong to a team. Leave that team first (the Account page says how), then open this link again.';
const ANSWERED = 'That request was already answered.';
const NOT_OPEN = 'That request has no link waiting to be used.';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Thrown inside a change to undo all of it, with the words to show instead. */
// No parameter property: plain Node may run code that imports this, and strips types only.
class Refused extends Error {
	readonly problem: string;
	constructor(problem: string) {
		super(problem);
		this.problem = problem;
	}
}

export type Done<T = object> = ({ ok: true } & T) | { ok: false; problem: string };
export type AskProblems = Partial<Record<'email' | 'role' | 'teamName' | 'form', string>>;

/** One line: control characters and runs of spaces become one space, as a typed name is kept everywhere. */
const oneLine = (value: unknown) =>
	text(value)
		.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();

/**
 * Asks for access. Nothing in the answer says whether the address has an account or a request already: a valid
 * form always gets the same `ok`. One waiting request per address: asking again changes what it says and keeps
 * its place in the queue. A request asked again after a decline waits again, as a new one. Slowed per client with
 * the same counters sign-in uses.
 */
export async function askForAccess(
	db: Db,
	input: { email: unknown; role: unknown; teamName: unknown },
	now: Date,
	client: string,
	free: number = FREE_ASKS_PER_CLIENT
): Promise<{ ok: true } | { ok: false; problems: AskProblems }> {
	const checked = checkEmail(input?.email);
	const role = oneLine(input?.role);
	const teamName = oneLine(input?.teamName);
	const problems: AskProblems = {};
	if ('problem' in checked) problems.email = checked.problem;
	if (role === '') problems.role = 'Say what your role is.';
	else if (role.length > MOST_CHARACTERS)
		problems.role = `Use a shorter role (${MOST_CHARACTERS} letters at most).`;
	if (teamName === '') problems.teamName = 'Say the name of your company or team.';
	else if (teamName.length > MOST_CHARACTERS)
		problems.teamName = `Use a shorter name (${MOST_CHARACTERS} letters at most).`;
	if (Object.keys(problems).length > 0 || 'problem' in checked) return { ok: false, problems };

	// Claimed before anything is written: a burst cannot all get through.
	const wait = await claimTry(db, counterKey('ask-client', text(client)), free, now);
	if (wait > 0) return { ok: false, problems: { form: tooManyTries(wait) } };

	// Two asks from one address at once: the second meets the first's row, and changes it instead.
	for (let tries = 0; tries < 2; tries++) {
		try {
			await db.transaction(async (tx) => {
				const [waiting] = await tx
					.select({
						id: accessRequest.id,
						role: accessRequest.role,
						teamName: accessRequest.teamName
					})
					.from(accessRequest)
					.where(and(eq(accessRequest.email, checked.email), eq(accessRequest.status, 'waiting')))
					.for('update');
				if (waiting) {
					// Only a real change is marked, so the admin sees that what they read is not what was first asked.
					if (waiting.role !== role || waiting.teamName !== teamName)
						await tx
							.update(accessRequest)
							.set({ role, teamName, changedAt: now })
							.where(eq(accessRequest.id, waiting.id));
				} else {
					await tx
						.insert(accessRequest)
						.values({ email: checked.email, role, teamName, askedAt: now, status: 'waiting' });
				}
			});
			return { ok: true };
		} catch (error) {
			if (!uniqueViolation(error) || tries === 1) throw error;
		}
	}
	return { ok: true };
}

export type WaitingRequest = {
	id: string;
	email: string;
	role: string;
	teamName: string;
	askedAt: Date;
	/** When asking again changed what the request says, if it did. */
	changedAt: Date | null;
	/** When an earlier request from the same address was declined, if one was: the admin sees it. */
	earlierDeclineAt: Date | null;
};

export type ApprovedRequest = {
	id: string;
	email: string;
	teamName: string;
	decidedAt: Date;
	linkExpiresAt: Date;
	expired: boolean;
};

/**
 * What the Access requests page shows: waiting requests, oldest first, and approved ones whose link is not yet
 * used. Null for anyone but a site admin, who then gets the page that does not exist.
 */
export async function listRequests(
	db: Db,
	actorId: string,
	now: Date
): Promise<{ waiting: WaitingRequest[]; approved: ApprovedRequest[] } | null> {
	if (!(await isSiteAdmin(db, actorId))) return null;
	const waitingRows = await db
		.select()
		.from(accessRequest)
		.where(eq(accessRequest.status, 'waiting'))
		.orderBy(asc(accessRequest.askedAt), asc(accessRequest.id));
	const waiting: WaitingRequest[] = [];
	for (const row of waitingRows) {
		const [declined] = await db
			.select({ at: accessRequest.decidedAt })
			.from(accessRequest)
			.where(and(eq(accessRequest.email, row.email), eq(accessRequest.status, 'declined')))
			.orderBy(desc(accessRequest.decidedAt))
			.limit(1);
		waiting.push({
			id: row.id,
			email: row.email,
			role: row.role,
			teamName: row.teamName,
			askedAt: row.askedAt,
			changedAt: row.changedAt,
			earlierDeclineAt: declined?.at ?? null
		});
	}
	const approvedRows = await db
		.select()
		.from(accessRequest)
		.where(and(eq(accessRequest.status, 'approved'), isNull(accessRequest.usedAt)))
		.orderBy(asc(accessRequest.decidedAt), asc(accessRequest.id));
	const approved: ApprovedRequest[] = approvedRows.flatMap((row) =>
		row.decidedAt && row.linkExpiresAt
			? [
					{
						id: row.id,
						email: row.email,
						teamName: row.teamName,
						decidedAt: row.decidedAt,
						linkExpiresAt: row.linkExpiresAt,
						expired: row.linkExpiresAt.getTime() <= now.getTime()
					}
				]
			: []
	);
	return { waiting, approved };
}

/** The admin is still one, read again inside the change; the request row is locked. */
async function lockedRequest(tx: Db, actorId: string, requestId: unknown) {
	if (!(await isSiteAdmin(tx, actorId))) throw new Refused(NOT_ADMIN);
	if (!isId(requestId)) throw new Refused(ANSWERED);
	const [row] = await tx
		.select()
		.from(accessRequest)
		.where(eq(accessRequest.id, requestId))
		.for('update');
	if (!row) throw new Refused(ANSWERED);
	return row;
}

const newToken = (now: Date) => {
	const token = randomBytes(32).toString('base64url');
	return { token, hash: sha256(token), expiresAt: new Date(now.getTime() + LINK_DAYS * DAY_MS) };
};

export type NewLink = { token: string; expiresAt: Date; requestId: string; email: string };

const CHANGED_SINCE = 'This request changed since you read it. Read it again, then decide.';

/**
 * Approves a waiting request: the link's token comes back once, here, and only its hash is kept. Who approved
 * and when stay on the request. `seen` is the role and team name the admin read: a request asked again with
 * other words since is not approved on what they read (ADR-0049 rule 10), since its team is named from it.
 */
export async function approveRequest(
	db: Db,
	actorId: string,
	requestId: string,
	now: Date,
	seen?: { role: unknown; teamName: unknown }
): Promise<Done<NewLink>> {
	const made = newToken(now);
	try {
		return await db.transaction(async (tx) => {
			const row = await lockedRequest(tx, actorId, requestId);
			if (row.status !== 'waiting') throw new Refused(ANSWERED);
			if (seen && (oneLine(seen.role) !== row.role || oneLine(seen.teamName) !== row.teamName))
				throw new Refused(CHANGED_SINCE);
			await tx
				.update(accessRequest)
				.set({
					status: 'approved',
					decidedAt: now,
					decidedBy: actorId,
					linkHash: made.hash,
					linkExpiresAt: made.expiresAt
				})
				.where(eq(accessRequest.id, row.id));
			return {
				ok: true as const,
				token: made.token,
				expiresAt: made.expiresAt,
				requestId: row.id,
				email: row.email
			};
		});
	} catch (error) {
		if (error instanceof Refused) return { ok: false, problem: error.problem };
		throw error;
	}
}

/** A new link for an approved request nobody has used yet: it replaces the old one, which stops working. */
export async function makeNewLink(
	db: Db,
	actorId: string,
	requestId: string,
	now: Date
): Promise<Done<NewLink>> {
	const made = newToken(now);
	try {
		return await db.transaction(async (tx) => {
			const row = await lockedRequest(tx, actorId, requestId);
			if (row.status !== 'approved' || row.usedAt !== null) throw new Refused(NOT_OPEN);
			await tx
				.update(accessRequest)
				.set({ linkHash: made.hash, linkExpiresAt: made.expiresAt })
				.where(eq(accessRequest.id, row.id));
			return {
				ok: true as const,
				token: made.token,
				expiresAt: made.expiresAt,
				requestId: row.id,
				email: row.email
			};
		});
	} catch (error) {
		if (error instanceof Refused) return { ok: false, problem: error.problem };
		throw error;
	}
}

/** Declines a waiting request. Asking again later makes a new waiting request; the admin sees this decline. */
export async function declineRequest(
	db: Db,
	actorId: string,
	requestId: string,
	now: Date
): Promise<Done> {
	try {
		return await db.transaction(async (tx) => {
			const row = await lockedRequest(tx, actorId, requestId);
			if (row.status !== 'waiting') throw new Refused(ANSWERED);
			await tx
				.update(accessRequest)
				.set({ status: 'declined', decidedAt: now, decidedBy: actorId })
				.where(eq(accessRequest.id, row.id));
			return { ok: true as const };
		});
	} catch (error) {
		if (error instanceof Refused) return { ok: false, problem: error.problem };
		throw error;
	}
}

/** The email an approval sends. It holds the link and nothing a person typed. */
export function approvalMail(a: {
	to: string;
	link: string;
	expiresAt: Date;
	requestId: string;
}): Mail {
	const days = LINK_DAYS;
	const message = `Your request for access to Kairan was approved. Open this link to finish signing up and start your team. It works once, and for ${days} days.`;
	return {
		to: a.to,
		subject: 'Kairan: your request for access was approved',
		text: `${message}\n\n${a.link}\n`,
		html: `<p>${message}</p><p><a href="${escapeHtml(a.link)}">Open the link</a></p>`,
		link: a.link,
		// One email for one link: a new link has a new expiry, so it is sent again.
		key: `access-request-${a.requestId}-${a.expiresAt.getTime()}`
	};
}

export type LinkPreview =
	{ ok: true; email: string; teamName: string; role: string } | { ok: false; problem: string };

/** The request behind a link that still works, or null. Unknown, expired and used are all just null. */
async function openRequestFor(db: Db, token: unknown, now: Date) {
	const raw = text(token);
	if (raw === '') return null;
	const [row] = await db
		.select()
		.from(accessRequest)
		.where(eq(accessRequest.linkHash, sha256(raw)));
	if (!row || row.status !== 'approved' || row.usedAt !== null) return null;
	if (!row.linkExpiresAt || row.linkExpiresAt.getTime() <= now.getTime()) return null;
	return row;
}

/**
 * What the join page says about a link: whose address it is for and the team it starts. Every link that does not
 * work answers in the same words. Counted per client like a lookup, so a client cannot try links without limit.
 */
export async function previewLink(
	db: Db,
	token: string,
	now: Date,
	client: string
): Promise<LinkPreview> {
	const wait = await countLookup(db, counterKey('lookup-client', text(client)), now);
	if (wait > 0) return { ok: false, problem: tooManyTries(wait) };
	const row = await openRequestFor(db, token, now);
	if (!row) return { ok: false, problem: NOT_VALID };
	return { ok: true, email: row.email, teamName: row.teamName, role: row.role };
}

/**
 * Starts the team the link is for, owned by the signed-in account (ADR-0044 rule 4). The account must be the
 * request's own address and in no team. The request is marked used in the same transaction as the team's start,
 * and only one of two requests with the same link can do it.
 */
export async function useLink(
	db: Db,
	token: string,
	accountId: string,
	now: Date,
	client: string
): Promise<Done<{ teamName: string }>> {
	const wait = await countLookup(db, counterKey('lookup-client', text(client)), now);
	if (wait > 0) return { ok: false, problem: tooManyTries(wait) };
	const row = await openRequestFor(db, token, now);
	if (!row) return { ok: false, problem: NOT_VALID };
	if (!isId(accountId)) return { ok: false, problem: 'Sign in first.' };
	const [who] = await db
		.select({ email: account.email })
		.from(account)
		.where(and(eq(account.id, accountId), isNull(account.deletedAt)));
	if (!who) return { ok: false, problem: 'Sign in first.' };
	if (who.email !== row.email) return { ok: false, problem: WRONG_ADDRESS };
	if (await memberOf(db, accountId)) return { ok: false, problem: IN_A_TEAM };
	const hash = sha256(text(token));
	try {
		const made = await createTeam(db, accountId, row.teamName, now, {
			reason: `Started from the approved request for access ${row.id}.`,
			alsoWrite: async (tx, organizationId) => {
				// One statement: of two requests with this link, only one gets the row back.
				const spent = await tx
					.update(accessRequest)
					.set({ usedAt: now, organizationId })
					.where(
						and(
							eq(accessRequest.id, row.id),
							eq(accessRequest.linkHash, hash),
							eq(accessRequest.status, 'approved'),
							isNull(accessRequest.usedAt),
							gt(accessRequest.linkExpiresAt, now)
						)
					)
					.returning({ id: accessRequest.id });
				if (spent.length === 0) throw new Refused(NOT_VALID);
			}
		});
		if (!made.ok) return made;
		return { ok: true, teamName: made.member.teamName };
	} catch (error) {
		if (error instanceof Refused) return { ok: false, problem: error.problem };
		throw error;
	}
}
