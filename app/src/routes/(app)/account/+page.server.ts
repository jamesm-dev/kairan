import { error, fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { providerOf, type ProviderId } from '#lib/ai-providers.ts';
import { deleteAccount, ownerMustWait } from '#lib/server/accounts/delete.ts';
import {
	changePassword,
	recoveryCodesLeft,
	SESSION_COOKIE,
	type Problems
} from '#lib/server/accounts/index.ts';
import { lastReset } from '#lib/server/accounts/reset.ts';
import { needsYou } from '#lib/notices.ts';
import { createToken, listTokens, withdrawToken } from '#lib/server/agents/tokens.ts';
import { getDb } from '#lib/server/db/index.ts';
import { changeSetting, SettingRefused, settingsOf } from '#lib/server/notices/settings.ts';
import { clearSessionCookie } from '#lib/server/session-cookie.ts';
import { memberOf } from '#lib/server/team/index.ts';
import { checkedInScores } from '#lib/server/mediator/scores.ts';
import { methodsOf } from '#lib/server/sign-in/links.ts';
import { limitsNow } from '#lib/server/limits-now.ts';
import { keyView } from '#lib/server/team/key-view.ts';
import { keyLock } from '#lib/server/team/key-secret.ts';
import { removeTeamKey, setTeamKey, teamKeyStatus } from '#lib/server/team/key.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * What an action answers. It never carries a password or a key back: only where it was and what to
 * fix, or what was done. A refused key brings back the company chosen, so the sheet opens on it again.
 */
export type Answer =
	| { where: 'password'; problems?: Problems; saved?: true }
	| { where: 'delete'; problems: Problems }
	| { where: 'key'; problem?: string; chosen?: ProviderId; saved?: true }
	| { where: 'removeKey'; problem?: string; removed?: true }
	// The new assistant key is in this one answer and nowhere else: it is shown once, and never kept.
	| { where: 'assistantKey'; problem?: string; name?: string; token?: string }
	| { where: 'withdrawAssistantKey'; problem?: string; withdrawn?: true }
	| { where: 'notices'; problem?: string; saved?: true };

const field = (data: FormData, name: string) => {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
};
/** A slowed request is a 429; anything else the person can fix is a 400. */
const statusOf = (problems: Problems) => (problems.form?.startsWith('Too many') ? 429 : 400);

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const db = await getDb();
	const id = locals.account.id;
	const key = await teamKeyStatus(db, id);
	const ready = (await keyLock()) !== null;
	// An account in no team (ADR-0044 rule 5) has no assistant keys, no notices to set up and no team key.
	const solo = !locals.member;
	return {
		solo,
		// Whether it has a password: one that signs in only with Google or GitHub sets one first, to delete the account.
		hasPassword: (await methodsOf(db, id)).hasPassword,
		codesLeft: await recoveryCodesLeft(db, id),
		// For a team owner only: whose key, its last four, and whether this site can save one at all.
		// Also the models a team's key may be used for: only those that passed the clash test, each with its score and
		// date (ADR-0040 rule 9), and the one this team's key would run, if any.
		key: key && {
			...key,
			ready,
			...keyView(checkedInScores, key.status, ready && limitsNow().teamKeys)
		},
		ownerMustWait: await ownerMustWait(db, id, await memberOf(db, id)),
		// Keys for an AI assistant: name, made, last used. Never the key itself: only its hash is stored.
		assistantKeys: solo ? [] : await listTokens(db, id),
		// When an owner's reset link was last used on this account, and by whom (ADR-0041 rule 4).
		lastReset: await lastReset(db, id),
		// How each kind of notice reaches this person (TSK-2A0386, TSK-FAADCB).
		noticeSettings: solo ? [] : await settingsOf(db, id)
	};
};

export const actions = {
	password: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		const data = await event.request.formData();
		const result = await changePassword(
			await getDb(),
			account.id,
			event.cookies.get(SESSION_COOKIE) ?? '',
			{
				current: field(data, 'current'),
				password: field(data, 'password'),
				confirm: field(data, 'confirm'),
				// An unticked box is not sent: a hidden mark says the choice was on the page.
				withdrawKeys: data.has('shown') ? data.has('withdraw') : true
			},
			new Date(),
			event.getClientAddress()
		);
		if (!result.ok) {
			return fail(statusOf(result.problems), {
				where: 'password',
				problems: result.problems
			} satisfies Answer);
		}
		return { where: 'password', saved: true } satisfies Answer;
	},

	delete: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		const data = await event.request.formData();
		const result = await deleteAccount(
			await getDb(),
			account.id,
			{ password: field(data, 'password') },
			new Date(),
			event.getClientAddress()
		);
		if (!result.ok) {
			return fail(statusOf(result.problems), {
				where: 'delete',
				problems: result.problems
			} satisfies Answer);
		}
		// Every session ended with the account; this browser forgets its own too.
		clearSessionCookie(event.cookies);
		redirect(303, resolve('/'));
	},

	key: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		if (!event.locals.member) error(404);
		const data = await event.request.formData();
		const result = await setTeamKey(
			await getDb(),
			account.id,
			{ provider: field(data, 'provider'), key: field(data, 'key') },
			await keyLock(),
			new Date()
		);
		if (!result.ok) {
			const chosen = providerOf(field(data, 'provider'))?.id;
			return fail(400, { where: 'key', problem: result.problem, chosen } satisfies Answer);
		}
		return { where: 'key', saved: true } satisfies Answer;
	},

	/** A key for an AI assistant (ADR-0009). Its words are in the answer once; a reload does not bring them back. */
	assistantKey: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		if (!event.locals.member) error(404);
		const data = await event.request.formData();
		const result = await createToken(
			await getDb(),
			account.id,
			{ name: field(data, 'name') },
			new Date()
		);
		if (!result.ok)
			return fail(400, { where: 'assistantKey', problem: result.problem } satisfies Answer);
		return { where: 'assistantKey', name: result.name, token: result.token } satisfies Answer;
	},

	withdrawAssistantKey: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		const data = await event.request.formData();
		const result = await withdrawToken(await getDb(), account.id, field(data, 'key'), new Date());
		if (!result.ok)
			return fail(400, { where: 'withdrawAssistantKey', problem: result.problem } satisfies Answer);
		return { where: 'withdrawAssistantKey', withdrawn: true } satisfies Answer;
	},

	/**
	 * Every kind's choices in one form post, so it works without script. Only the choices a kind allows are
	 * read: a locked one is shown disabled and is never sent, and the service refuses it again if it is.
	 */
	notices: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		if (!event.locals.member) error(404);
		const data = await event.request.formData();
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
				return fail(400, { where: 'notices', problem: error.message } satisfies Answer);
			throw error;
		}
		return { where: 'notices', saved: true } satisfies Answer;
	},

	removeKey: async (event) => {
		const account = event.locals.account;
		if (!account) redirect(303, resolve('/signin'));
		const result = await removeTeamKey(await getDb(), account.id, new Date());
		if (!result.ok)
			return fail(400, { where: 'removeKey', problem: result.problem } satisfies Answer);
		return { where: 'removeKey', removed: true } satisfies Answer;
	}
} satisfies Actions;
