import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { noticePath } from '#lib/notices.ts';
import { recoveryCodesLeft } from '#lib/server/accounts/index.ts';
import { limitOn } from '#lib/server/checks/costs.ts';
import { limitsNow } from '#lib/server/limits-now.ts';
import { getDb } from '#lib/server/db/index.ts';
import { listDocumentsFor, listOwnDocumentsFor } from '#lib/server/access/index.ts';
import {
	documentsWorkedOn,
	markManyRead,
	markPickedUp,
	markRead,
	noticesFor
} from '#lib/server/notices/read.ts';
import { activityFor } from '#lib/server/notices/activity.ts';
import { ownerOf } from '#lib/server/team/index.ts';
import { checkedInScores } from '#lib/server/mediator/scores.ts';
import { keyView } from '#lib/server/team/key-view.ts';
import { teamKeyStatus } from '#lib/server/team/key.ts';
import { ownerDecisions } from '#lib/server/rounds/owner-decisions.ts';
import { waitingFor } from '#lib/server/rounds/pending.ts';
import { TIME_ZONE_COOKIE, zoneOf } from '#lib/time-zone.ts';
import { groupByDocument } from './groups.ts';
import type { Actions, PageServerLoad } from './$types';

/** The most notices the page reads at once: far more than anyone has to look through. */
const READ = 100;
/** How many documents the person works on have their updates shown, one row each, before the rest. */
const SHOWN = 8;
/** The most notices one opened row marks read along with its newest: every notice the page reads. */
const ALSO = READ;

export const load: PageServerLoad = async ({ locals, depends, url, cookies }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	// A signal that something is new runs this again, so the list changes while the page is open.
	depends('kairan:notices');
	const db = await getDb();
	const now = new Date();
	// One query after another: each process holds one connection.
	const documents = await listDocumentsFor(db, locals.account.id);
	// Their own solo documents, listed apart from the team's (ADR-0044 rule 7).
	const ownDocuments = await listOwnDocumentsFor(db, locals.account.id);
	const waiting = await waitingFor(db, locals.account.id, now);
	// Changes that wait for this person's yes or no as an owner: the same bounded lookup get_pending uses.
	const decide = await ownerDecisions(db, locals.account.id);
	const { items, unread, more } = await noticesFor(db, locals.account.id, { limit: READ, now });
	const mine = await documentsWorkedOn(
		db,
		locals.account.id,
		items.map((i) => i.documentId)
	);

	// What needs the person and still waits is first, with its deadline. The "Waiting for you" block above
	// already shows a round, a clash or a return per document: that notice is not shown twice.
	const covered = (n: (typeof items)[number]) =>
		(n.kind === 'needs_answer' && waiting.answer.some((d) => d.id === n.documentId)) ||
		(n.kind === 'clash_with_yours' && waiting.settle.some((d) => d.id === n.documentId)) ||
		(n.kind === 'returned_to_you' && waiting.back.some((d) => d.id === n.documentId)) ||
		(n.kind === 'owner_decision' && decide.some((d) => d.id === n.documentId));
	const needing = items.filter((n) => n.needsYou && n.stillWaits);
	const needs = needing.filter((n) => !covered(n));
	const rest = items.filter((n) => !(n.needsYou && n.stillWaits));
	// What happened on documents the person works on: one row a document, the busiest few, newest first.
	const own = rest.filter((n) => mine.has(n.documentId));
	const updates = groupByDocument(own).slice(0, SHOWN);
	const onShown = new Set(updates.map((g) => g.documentId));
	const later = [
		...own.filter((n) => !onShown.has(n.documentId)),
		...rest.filter((n) => !mine.has(n.documentId))
	].sort((a, b) => b.id - a.id);
	const others = groupByDocument(later);
	const showOthers = url.searchParams.get('others') === '1';
	const shown = [
		...needs,
		...own.filter((n) => onShown.has(n.documentId)),
		...(showOthers ? later : [])
	];

	// Shown here: picked up. What the "Waiting for you" block shows is seen too, so it stops counting as new.
	const above = needing.filter(covered);
	await markPickedUp(
		db,
		locals.account.id,
		[...shown, ...above].filter((n) => !n.pickedUp).map((n) => n.id),
		now
	);
	await markManyRead(
		db,
		locals.account.id,
		above.filter((n) => n.unread).map((n) => n.id),
		now
	);
	// A team's limit on checks is shown to its owner, not sent: a notice always belongs to a document (ADR-0040 rule 7).
	const owner = await ownerOf(db, locals.account.id);
	const { ceilings, teamKeys } = limitsNow();
	const checksHeld = owner
		? await limitOn(db, owner.organizationId, now, ceilings, teamKeys)
		: null;
	// A team key that failed is shown to its owner the same way: a fixed sentence and the time (ADR-0040 rule 10).
	const keyStatus = owner ? (await teamKeyStatus(db, locals.account.id))?.status : null;
	const keyFailing = keyView(checkedInScores, keyStatus ?? null).failing;
	// The chart of the last two weeks, in the reader's own days: only for a team's member, who gets notices.
	const activity = locals.member
		? await activityFor(db, locals.account.id, zoneOf(cookies.get(TIME_ZONE_COOKIE)), now)
		: null;
	return {
		documents,
		activity,
		own: ownDocuments,
		waiting,
		checksHeld,
		keyFailing,
		decide,
		codesLeft: await recoveryCodesLeft(db, locals.account.id),
		notices: {
			needs,
			updates,
			others: showOthers ? others : [],
			otherCount: others.length,
			unread,
			more,
			showOthers
		}
	};
};

export const actions: Actions = {
	/**
	 * Opening a notice marks it read, for this person and only their own, and goes to the document. A row of
	 * one document's notices sends the rest as `also`: those of the person's own about the same document are marked read with it.
	 */
	open: async ({ locals, request }) => {
		if (!locals.account) redirect(303, resolve('/signin'));
		const form = await request.formData();
		const raw = form.get('notice');
		const id = typeof raw === 'string' && /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
		const found = id ? await markRead(await getDb(), locals.account.id, id, new Date()) : null;
		if (!found) return fail(404, { problem: 'That notice is not here any more.' });
		const also = form
			.getAll('also')
			.slice(0, ALSO)
			.flatMap((v) => (typeof v === 'string' && /^\d{1,15}$/.test(v) ? [Number(v)] : []));
		await markManyRead(await getDb(), locals.account.id, also, new Date(), found.documentId);
		if (!found.readable)
			return fail(404, { problem: 'That document is gone, or you can no longer read it.' });
		// Some kinds are best opened on a page of their own (a freshness check goes to the Fresh page).
		const { items } = await noticesFor(await getDb(), locals.account.id, {
			after: id - 1,
			oldestFirst: true,
			limit: 1,
			withWaiting: false
		});
		const kind = items[0]?.id === id ? items[0].kind : undefined;
		const own = kind ? noticePath(kind, found.documentId) : null;
		if (own) redirect(303, own);
		redirect(303, resolve('/(app)/documents/[id]/activity', { id: found.documentId }));
	}
};
