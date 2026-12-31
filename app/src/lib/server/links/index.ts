/**
 * A solo document's public, read-only link (ADR-0044 rule 8; epic "Public Links For Solo Documents",
 * TSK-692F6B, TSK-C027E4, TSK-A6EA78). Whoever has the link reads the title and the official text, with no
 * account and nothing else. Only the owner of a solo document (no team, and it names them) turns one on or off,
 * and the module checks that itself: a page is never the only guard. A team's document can never have one: this
 * refuses it, and so does the database (trigger `document_link_solo_only`, migration 0021).
 *
 * The token is 256 random bits, shown once to the owner. Only its SHA-256 is stored, and neither the token nor
 * the hash goes into any entry of the record. At most one link is live per document: a new one stops the old
 * one in the same transaction. Turning on and off is one `record()` call each, on the document.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { render, type SafeHtml } from '#lib/documents/markdown/index.ts';
import { clientNetwork, countLookup } from '#lib/server/accounts/slowdown.ts';
import { permissionsOn } from '#lib/server/access/index.ts';
import { record } from '#lib/server/db/record.ts';
import { account, document, documentLink } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { readDocument } from '#lib/server/documents/read.ts';
import { SOLO_LABEL } from '#lib/server/editor/index.ts';
import type { Done } from '#lib/server/team/index.ts';

export const LINK_ON = 'document.link_on';
export const LINK_OFF = 'document.link_off';

/** The same words for a document that is not there and one that is not the person's own: no hint which. */
export const NOT_YOURS = 'That document could not be found.';
const CLOSED = 'This document is archived. Bring it back before sharing it.';
const NONE_ON = 'There is no link to turn off.';

const isId = (value: unknown): value is string =>
	typeof value === 'string' &&
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/** 256 random bits as 43 characters of base64url. */
const newToken = () => randomBytes(32).toString('base64url');
/** What a token looks like: anything else is not looked up at all. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

// Written out, not as a parameter property: the restore command runs this file under plain Node, which strips types
// but cannot rewrite `constructor(readonly words)`.
class Refused extends Error {
	readonly words: string;
	constructor(words: string) {
		super(words);
		this.words = words;
	}
}
const refuse = (words: string) => ({ ok: false as const, problem: words });

/** The document, when it is a solo document of this live account: the module's own ownership check. */
async function ownedSolo(db: Db, accountId: unknown, documentId: unknown) {
	if (!isId(accountId) || !isId(documentId)) return null;
	const [row] = await db
		.select({
			id: document.id,
			title: document.title,
			archivedAt: document.archivedAt
		})
		.from(document)
		.innerJoin(account, eq(account.id, document.ownerAccountId))
		.where(
			and(
				eq(document.id, documentId),
				isNull(document.organizationId),
				eq(document.ownerAccountId, accountId),
				isNull(account.deletedAt)
			)
		);
	if (!row) return null;
	// The access rules too (ADR-0044 rule 6): the owner of a solo document holds every permission, nobody else any.
	if (!(await permissionsOn(db, accountId, documentId)).has('doc:read')) return null;
	return row;
}

/**
 * For the owner's page: whether a link is on and since when, never the token. Null when the document is not
 * the person's own solo document (the page then answers 404).
 */
export async function liveLinkOf(
	db: Db,
	accountId: string,
	documentId: string
): Promise<{ title: string; archived: boolean; on: boolean; since: Date | null } | null> {
	const doc = await ownedSolo(db, accountId, documentId);
	if (!doc) return null;
	const [live] = await db
		.select({ madeAt: documentLink.madeAt })
		.from(documentLink)
		.where(and(eq(documentLink.documentId, doc.id), isNull(documentLink.stoppedAt)));
	return {
		title: doc.title,
		archived: doc.archivedAt !== null,
		on: !!live,
		since: live?.madeAt ?? null
	};
}

const entry = (documentId: string, type: string, now: Date, after?: string) => ({
	documentId,
	organizationId: null,
	type,
	actorLabel: SOLO_LABEL,
	viaAgent: false,
	at: now,
	after: after ?? null
});

/**
 * Turns a link on, stopping any live one first, so a new link replaces the old at once. Returns the token, this
 * once. Refused with the same words for a document that is not there, is a team's, or is someone else's.
 */
export async function turnOn(
	db: Db,
	input: { accountId: string; documentId: string; now: Date }
): Promise<Done<{ token: string }>> {
	const { accountId, documentId, now } = input;
	const found = await ownedSolo(db, accountId, documentId);
	if (!found) return refuse(NOT_YOURS);
	if (found.archivedAt) return refuse(CLOSED);
	const token = newToken();
	// Set inside the transaction, read by the entry written with it.
	let replaced = false;
	try {
		await record(
			db,
			() => [entry(found.id, LINK_ON, now, replaced ? 'replaced' : undefined)],
			async (tx) => {
				// Under the document's row lock, ask again: it may have changed hands or been archived meanwhile.
				await tx
					.select({ id: document.id })
					.from(document)
					.where(eq(document.id, found.id))
					.for('update');
				const again = await ownedSolo(tx, accountId, documentId);
				if (!again) throw new Refused(NOT_YOURS);
				if (again.archivedAt) throw new Refused(CLOSED);
				const stopped = await tx
					.update(documentLink)
					.set({ stoppedAt: now })
					.where(and(eq(documentLink.documentId, found.id), isNull(documentLink.stoppedAt)))
					.returning({ id: documentLink.id });
				replaced = stopped.length > 0;
				await tx
					.insert(documentLink)
					.values({ documentId: found.id, tokenHash: hashOf(token), madeAt: now });
			}
		);
	} catch (error) {
		if (error instanceof Refused) return refuse(error.words);
		throw error;
	}
	return { ok: true, token };
}

/** Stops the live link of a document the person owns. Refused when none is on. */
export async function turnOff(
	db: Db,
	input: { accountId: string; documentId: string; now: Date }
): Promise<Done> {
	const { accountId, documentId, now } = input;
	const found = await ownedSolo(db, accountId, documentId);
	if (!found) return refuse(NOT_YOURS);
	try {
		await record(db, [entry(found.id, LINK_OFF, now)], async (tx) => {
			await tx
				.select({ id: document.id })
				.from(document)
				.where(eq(document.id, found.id))
				.for('update');
			const again = await ownedSolo(tx, accountId, documentId);
			if (!again) throw new Refused(NOT_YOURS);
			const stopped = await tx
				.update(documentLink)
				.set({ stoppedAt: now })
				.where(and(eq(documentLink.documentId, found.id), isNull(documentLink.stoppedAt)))
				.returning({ id: documentLink.id });
			if (stopped.length === 0) throw new Refused(NONE_ON);
		});
	} catch (error) {
		if (error instanceof Refused) return refuse(error.words);
		throw error;
	}
	return { ok: true };
}

/**
 * The document a token names, only while the link is live, the document is a solo document whose owner's account
 * is not deleted, and it is not archived. Anything else is null, with no hint which. Carries the title and the
 * official text drawn as safe HTML, and nothing else: no id, version, record, owner or draft. `[[links]]` are
 * drawn as plain text (no link resolver is given).
 */
export async function findByToken(
	db: Db,
	token: unknown
): Promise<{ title: string; html: SafeHtml } | null> {
	if (typeof token !== 'string' || !TOKEN_SHAPE.test(token)) return null;
	const [found] = await db
		.select({ id: document.id })
		.from(documentLink)
		.innerJoin(document, eq(document.id, documentLink.documentId))
		.innerJoin(account, eq(account.id, document.ownerAccountId))
		.where(
			and(
				eq(documentLink.tokenHash, hashOf(token)),
				isNull(documentLink.stoppedAt),
				isNull(document.organizationId),
				isNull(document.archivedAt),
				isNull(account.deletedAt)
			)
		);
	if (!found) return null;
	const read = await readDocument(db, found.id);
	if (!read || read.archivedAt) return null;
	return { title: read.title, html: render(read.markdown) };
}

/**
 * Stops every live link of the solo documents an account owns, for account deletion (rule 9): its documents are
 * read by nobody afterwards, and the links must not outlive it. One entry per document, one `record()`. Returns
 * how many it stopped.
 */
export async function stopLinksOf(db: Db, accountId: string, now: Date): Promise<number> {
	if (!isId(accountId)) return 0;
	const live = await db
		.select({ documentId: documentLink.documentId })
		.from(documentLink)
		.innerJoin(document, eq(document.id, documentLink.documentId))
		.where(and(isNull(documentLink.stoppedAt), eq(document.ownerAccountId, accountId)));
	if (live.length === 0) return 0;
	const ids = live.map((l) => l.documentId);
	return record(
		db,
		() => ids.map((id) => entry(id, LINK_OFF, now)),
		async (tx) => {
			const stopped = await tx
				.update(documentLink)
				.set({ stoppedAt: now })
				.where(and(inArray(documentLink.documentId, ids), isNull(documentLink.stoppedAt)))
				.returning({ id: documentLink.id });
			return stopped.length;
		}
	);
}

/** Only the hash of the client's network is ever stored, never the address (TSK-C027E4). */
export const linkClientKey = (address: string) => `link-client:${hashOf(clientNetwork(address))}`;

/**
 * Counts one look at a shared link for this client, in the same 15-minute window as sign-in lookups. Returns how
 * long to wait in milliseconds: 0 means it was allowed. Counted whether or not the token is right, so guessing is
 * slowed.
 */
export const slowLinkLook = (db: Db, address: string, now: Date): Promise<number> =>
	countLookup(db, linkClientKey(address), now);
