import { error, fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { ACTIVITY_COOKIE, activityState } from '#lib/activity.ts';
import { getDb } from '#lib/server/db/index.ts';
import { openDocument } from '#lib/server/access/index.ts';
import { archiveDocument, restoreDocument } from '#lib/server/documents/archive.ts';
import { diffBudget } from '#lib/documents/diff.ts';
import { documentHistory } from '#lib/server/documents/history.ts';
import { lineFrom, lineRecord, lineStart } from '#lib/server/documents/line.ts';
import { openOwnerEditor, ownerEdit } from '#lib/server/editor/owner.ts';
import { setDocumentPlacement, shareDocument, unshareDocument } from '#lib/server/access/manage.ts';
import { catchUp } from '#lib/server/rounds/index.ts';
import { documentPending } from '#lib/server/rounds/pending.ts';
import { actorOf, answer, text } from '../../team/form.ts';
import { limitsNow } from '#lib/server/limits-now.ts';
import { checkerInUse, loadChecks } from './checks.ts';
import { pendingActions } from './pending.ts';
import { NO_CHECKS, soloHistory, soloPending } from './solo.ts';
import type { Actions, PageServerLoad } from './$types';

/** The changes the activity panel names, a line each (ActivityLists.svelte). */
const LATEST_CHANGES = 3;

export const load: PageServerLoad = async ({ params, locals, url, cookies }) => {
	// Signed in is checked once, in hooks.server.ts. Every "no" below is the same 404.
	const db = await getDb();
	// A round may have ended since the schedule last looked: the page shows what is official now.
	await catchUp(db, locals.account?.id, params.id, new Date());
	// `?line=<id>`: the step or block whose record is shown (TSK-B808FA); every block links to its own.
	const lineId = lineFrom(url);
	const page = locals.account
		? await openDocument(db, locals.account.id, params.id, { selected: lineId })
		: null;
	if (!page || !locals.account) error(404, 'There is no document here.');
	// A solo document (ADR-0044): its own page, with no round, record panel or check to load.
	if (page.solo) {
		const title = page.document.title;
		return {
			page,
			pending: soloPending(title, page.document.archivedAt !== null),
			history: soloHistory(title),
			checks: NO_CHECKS,
			editor: url.searchParams.has('edit')
				? await openOwnerEditor(db, locals.account.id, params.id)
				: null,
			lineId: null,
			line: null,
			activity: activityState(cookies.get(ACTIVITY_COOKIE))
		};
	}
	const budget = diffBudget();
	// openDocument has just checked what this person may do here: History and Pending do not ask again.
	// An archived document's list leaves out what it no longer allows, so Pending asks for itself there.
	const held = new Set(page.permissions);
	const pending = await documentPending(db, locals.account.id, params.id, {
		budget,
		known: page.document.archivedAt ? undefined : held
	});
	// One set of limits for the whole load: each team's answer is worked out once.
	const limits = limitsNow();
	// The panel beside the text is an overview: the newest changes only. Every change, and the older ones,
	// are on the activity's own page.
	const newest = await documentHistory(db, locals.account.id, params.id, {
		budget,
		permissions: held,
		checker: await checkerInUse(db, params.id),
		limits
	});
	if (!pending || !newest) error(404, 'There is no document here.');
	const history = { ...newest, entries: newest.entries.slice(0, LATEST_CHANGES) };
	const checks = await loadChecks(db, locals.account.id, params.id, limits);
	// `?edit`: the team owner edits the text in place. For anyone else the page is the page to read.
	const editor = url.searchParams.has('edit')
		? await openOwnerEditor(db, locals.account.id, params.id)
		: null;
	const line = lineId
		? await lineRecord(db, locals.account.id, params.id, lineId, lineStart(url))
		: null;
	return {
		page,
		pending,
		history,
		checks,
		editor,
		lineId,
		line,
		activity: activityState(cookies.get(ACTIVITY_COOKIE))
	};
};

export const actions = {
	...pendingActions,

	/** The team owner's own edit: official at once (ADR-0018). Refused, what they typed comes back. */
	edit: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const input = {
			text: text(data, 'text'),
			baseVersion: Number(text(data, 'baseVersion')),
			title: data.has('title') ? text(data, 'title') : undefined,
			baseTitle: data.has('baseTitle') ? text(data, 'baseTitle') : undefined,
			reason: text(data, 'reason')
		};
		const result = await ownerEdit(await getDb(), actor, event.params.id, input, new Date());
		if (!result.ok)
			return fail(400, {
				where: 'edit',
				problem: result.problem,
				text: input.text,
				reason: input.reason,
				version: result.version ?? input.baseVersion,
				// Someone renamed it meanwhile and this person did not: their next save keeps the new title.
				title:
					result.title !== undefined && input.title === input.baseTitle
						? result.title
						: input.title,
				baseTitle: result.title ?? input.baseTitle,
				movedOn: result.version !== undefined
			});
		// On a document with owner sign-off the edit waits for the owner: the activity page says so, with who and since when.
		redirect(
			303,
			resolve(result.waiting ? '/(app)/documents/[id]/activity' : '/(app)/documents/[id]', {
				id: event.params.id
			})
		);
	},

	/** Someone holding doc:delete takes the document out of every list (TSK-20EB87). */
	archive: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		return answer(
			'archive',
			await archiveDocument(
				await getDb(),
				actor,
				event.params.id,
				{ reason: text(data, 'reason') },
				new Date()
			)
		);
	},

	/** ... and brings it back. */
	restore: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		return answer(
			'restore',
			await restoreDocument(
				await getDb(),
				actor,
				event.params.id,
				{ reason: text(data, 'reason') },
				new Date()
			)
		);
	},

	place: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const departmentIds = data.getAll('department').filter((v) => typeof v === 'string');
		// "I understand" holds only for the departments the warning was about: ticks changed after it
		// bring a new warning, for the new set.
		const warnedFor = data.has('confirmedFor') ? text(data, 'confirmedFor') : null;
		const confirmed =
			text(data, 'confirmed') !== '' && warnedFor === [...new Set(departmentIds)].sort().join(',');
		const result = await setDocumentPlacement(
			await getDb(),
			actor,
			event.params.id,
			{ departmentIds, confirmed },
			new Date()
		);
		if (!result.ok && 'confirm' in result) {
			// Same ticks back, so the person sees what they chose, with the warning and a box to tick.
			return fail(400, {
				where: 'place',
				problem: result.problem,
				confirm: result.confirm,
				ticked: departmentIds
			});
		}
		return answer('place', result);
	},

	share: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		// A role change on one share answers beside that share; a new share answers beside its form.
		const where = text(data, 'change') ? `share:${text(data, 'account')}` : 'share';
		return answer(
			where,
			await shareDocument(
				await getDb(),
				actor,
				event.params.id,
				{ accountId: text(data, 'account'), roleId: text(data, 'role') },
				new Date()
			)
		);
	},

	unshare: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const account = text(data, 'account');
		return answer(
			`share:${account}`,
			await unshareDocument(await getDb(), actor, event.params.id, account, new Date())
		);
	}
} satisfies Actions;
