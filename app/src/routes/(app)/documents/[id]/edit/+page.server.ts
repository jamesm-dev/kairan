import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import {
	OFFERED_COOKIE,
	draftKey,
	looksFinished,
	wasOffered,
	withOffered
} from '#lib/documents/finished.ts';
import { getDb } from '#lib/server/db/index.ts';
import {
	discardDraft,
	draftSince,
	NOT_STALE,
	OLDER_PAGE,
	openEditor,
	rebaseDraft,
	saveDraft
} from '#lib/server/editor/index.ts';
import { catchUp, draftRevises } from '#lib/server/rounds/index.ts';
import { actorOf, text } from '../../../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	// No doc:edit, no document, not signed in: all the same 404 (the contract answers null).
	const db = await getDb();
	// A round may have ended since the schedule last looked: a draft starts from what is official now.
	await catchUp(db, locals.account?.id, params.id, new Date());
	const editor = locals.account ? await openEditor(db, locals.account.id, params.id) : null;
	if (!editor || !locals.account) error(404, 'There is no document here.');
	return {
		editor,
		revises: await draftRevises(db, locals.account.id, params.id),
		// What became official since the draft started, and the steps both changed (null: no base, or not stale).
		since: editor.stale ? await draftSince(db, locals.account.id, params.id) : null
	};
};

/** What the form sent: the text and the version the editor was opened on. Saving never moves a draft's own base. */
function sent(data: FormData) {
	return {
		text: text(data, 'text'),
		baseVersion: Number(text(data, 'baseVersion')),
		// When the saved draft was last saved, as this page saw it: a page older than the stored draft is refused.
		seen: data.has('savedAt') ? text(data, 'savedAt') : undefined
	};
}

/** What a refusal sends back of the typed words: nothing when they came from a page older than the saved draft. */
const typedBack = (problem: string, typed: string) =>
	problem === OLDER_PAGE || problem === NOT_STALE ? {} : { text: typed };

/** The choices of a page without script: one radio group for each step both changed, named `choice-<step id>`. */
const PREFIX = 'choice-';
function choicesSent(data: FormData): Record<string, string> {
	const out: Record<string, string> = {};
	let n = 0;
	for (const [name, value] of data.entries()) {
		if (!name.startsWith(PREFIX) || typeof value !== 'string' || ++n > 2000) continue;
		out[name.slice(PREFIX.length)] = value;
	}
	return out;
}

/**
 * After a save: does this draft look finished, and has this browser not yet been asked about it? Asking
 * is remembered at once (a cookie per document and base version), so the offer comes once whatever the
 * answer. A draft that started on an older version is not offered: its page asks about that first.
 */
async function offerFor(event: RequestEvent<{ id: string }>, actor: string): Promise<boolean> {
	const editor = await openEditor(await getDb(), actor, event.params.id);
	if (!editor?.draft || editor.stale) return false;
	const key = draftKey(editor.document.id, editor.draft.baseVersion);
	const before = event.cookies.get(OFFERED_COOKIE);
	if (wasOffered(before, key) || !looksFinished(editor.official, editor.draft.text)) return false;
	event.cookies.set(OFFERED_COOKIE, withOffered(before, key), {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		maxAge: 60 * 60 * 24 * 90
	});
	return true;
}

export const actions = {
	save: async (event) => {
		const actor = actorOf(event);
		const input = sent(await event.request.formData());
		const result = await saveDraft(await getDb(), actor, event.params.id, input, new Date());
		return result.ok
			? { where: 'save', saved: true, offer: await offerFor(event, actor) }
			: fail(400, {
					where: 'save',
					problem: result.problem,
					...typedBack(result.problem, input.text)
				});
	},

	/** "No" to the offer, for a browser without script: the text is saved again and the offer is not repeated. */
	decline: async (event) => {
		const actor = actorOf(event);
		const input = sent(await event.request.formData());
		const result = await saveDraft(await getDb(), actor, event.params.id, input, new Date());
		return result.ok
			? { where: 'save', saved: true, offer: false }
			: fail(400, {
					where: 'save',
					problem: result.problem,
					...typedBack(result.problem, input.text)
				});
	},

	/**
	 * The one way a draft that started on an older version is moved onto the newer one: asked for by name. A draft
	 * that knows its base is put together with the newer text (newer words stay where it did not change them, and a
	 * step both changed needs a choice); one saved before that has no base and is moved as it always was.
	 */
	rebase: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const input = sent(data);
		// One locked step on the server: a draft with a base that is not behind is refused, writing nothing.
		const choices = choicesSent(data);
		const result = await rebaseDraft(
			await getDb(),
			actor,
			event.params.id,
			{ ...input, choices },
			new Date()
		);
		return result.ok
			? { where: 'rebase', saved: true }
			: fail(400, {
					where: 'rebase',
					problem: result.problem,
					...typedBack(result.problem, input.text),
					choices
				});
	},

	review: async (event) => {
		const actor = actorOf(event);
		const input = sent(await event.request.formData());
		const result = await saveDraft(await getDb(), actor, event.params.id, input, new Date());
		if (!result.ok)
			return fail(400, {
				where: 'save',
				problem: result.problem,
				...typedBack(result.problem, input.text)
			});
		redirect(303, resolve('/(app)/documents/[id]/edit/review', { id: event.params.id }));
	},

	discard: async (event) => {
		const actor = actorOf(event);
		const result = await discardDraft(await getDb(), actor, event.params.id);
		return result.ok
			? { where: 'discard', saved: true }
			: fail(400, { where: 'discard', problem: result.problem });
	}
} satisfies Actions;
