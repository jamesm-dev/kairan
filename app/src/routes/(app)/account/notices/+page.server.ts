import { error, fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { needsYou } from '#lib/notices.ts';
import { getDb } from '#lib/server/db/index.ts';
import { changeSetting, SettingRefused, settingsOf } from '#lib/server/notices/settings.ts';
import type { Actions, PageServerLoad } from './$types';

/** What saving answers: that the choices are saved, or why not. */
export type Answer = { problem?: string; saved?: true };

/**
 * How each kind of notice reaches this person (TSK-2A0386, TSK-FAADCB). An account in no team has no notices to
 * set up (ADR-0044 rule 5), so for it the page does not exist.
 */
export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	if (!locals.member) error(404);
	return { settings: await settingsOf(await getDb(), locals.account.id) };
};

export const actions = {
	/**
	 * Every kind's choices in one form post, so it works without script. Only the choices a kind allows are
	 * read: a locked one is shown disabled and is never sent, and the service refuses it again if it is.
	 */
	default: async ({ locals, request }) => {
		const account = locals.account;
		if (!account) redirect(303, resolve('/signin'));
		if (!locals.member) error(404);
		const data = await request.formData();
		const db = await getDb();
		try {
			for (const lock of await settingsOf(db, account.id)) {
				const kind = lock.kind;
				const choice: { daily?: boolean; email?: boolean } = {};
				if (lock.dailyLocked === null && data.has(`when:${kind}`)) {
					const daily = data.get(`when:${kind}`) === 'daily';
					if (daily !== lock.daily) choice.daily = daily;
				}
				// An unticked box is not sent, so a hidden mark says the box was on the page.
				if (lock.emailLocked === null && needsYou(kind) && data.has(`shown:${kind}`)) {
					const email = data.has(`email:${kind}`);
					if (email !== lock.email) choice.email = email;
				}
				if (choice.daily !== undefined || choice.email !== undefined)
					await changeSetting(db, account.id, kind, choice);
			}
		} catch (error) {
			if (error instanceof SettingRefused)
				return fail(400, { problem: error.message } satisfies Answer);
			throw error;
		}
		return { saved: true } satisfies Answer;
	}
} satisfies Actions;
