import { makeResetLink, resetLinkFor, withdrawResetLink } from '#lib/server/accounts/reset.ts';
import { TIME_ZONE_COOKIE, formatMoment, zoneOf } from '#lib/time-zone.ts';
import {
	createInvite,
	removeMember,
	renameTeam,
	setMemberRole,
	withdrawInvite
} from '#lib/server/team/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { fail } from '@sveltejs/kit';
import { actorOf, answer, text, type Answer } from './form.ts';
import type { Actions, PageServerLoad } from './$types';
import { siteOrigin } from '#lib/server/sign-in/live.ts';

/** Each member's open reset link: when it ends, never the link (only its hash is kept). */
export const load: PageServerLoad = async ({ locals, cookies }) => {
	if (!locals.account) return { resets: {} };
	const now = new Date();
	const zone = zoneOf(cookies.get(TIME_ZONE_COOKIE));
	const open = (await resetLinkFor(await getDb(), locals.account.id, now)) ?? [];
	return {
		resets: Object.fromEntries(
			open.map((link) => [
				link.accountId,
				{ until: formatMoment(link.expiresAt, zone), expired: link.expired }
			])
		)
	};
};

export const actions = {
	rename: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		return answer('rename', await renameTeam(await getDb(), actor, text(data, 'name'), new Date()));
	},

	role: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'account');
		return answer(
			`role:${id}`,
			await setMemberRole(await getDb(), actor, id, text(data, 'role'), new Date())
		);
	},

	remove: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'account');
		return answer('remove:' + id, await removeMember(await getDb(), actor, id, new Date()));
	},

	invite: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const result = await createInvite(await getDb(), actor, text(data, 'role'), new Date());
		if (!result.ok) return fail(400, { where: 'invite', problem: result.problem } satisfies Answer);
		// The address is shown once, here: only its hash is kept.
		return {
			where: 'invite',
			saved: true,
			link: `${siteOrigin(event.url.origin)}/invite/${result.token}`
		};
	},

	/** A reset link for one member (ADR-0041). The address is shown once, here: only its hash is kept. */
	resetAccess: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'account');
		const result = await makeResetLink(await getDb(), actor, id, new Date());
		if (!result.ok)
			return fail(400, { where: 'reset:' + id, problem: result.problem } satisfies Answer);
		event.setHeaders({ 'cache-control': 'no-store' });
		return {
			where: 'reset:' + id,
			saved: true,
			link: `${siteOrigin(event.url.origin)}/reset/${result.token}`
		};
	},

	withdrawReset: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'account');
		return answer('reset:' + id, await withdrawResetLink(await getDb(), actor, id, new Date()));
	},

	withdraw: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'invite');
		return answer('withdraw:' + id, await withdrawInvite(await getDb(), actor, id, new Date()));
	}
} satisfies Actions;
