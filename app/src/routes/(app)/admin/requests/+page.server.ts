import { error, fail, redirect } from '@sveltejs/kit';
import { EMAIL_API_KEY, EMAIL_FROM } from '$app/env/private';
import { resolve } from '$app/paths';
import { isSiteAdmin } from '#lib/server/access-requests/admin.ts';
import {
	approvalMail,
	approveRequest,
	declineRequest,
	listRequests,
	makeNewLink,
	type Done,
	type NewLink
} from '#lib/server/access-requests/index.ts';
import { getDb } from '#lib/server/db/index.ts';
import { mailerFor } from '#lib/server/email/mailer.ts';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { siteOrigin } from '#lib/server/sign-in/live.ts';

/**
 * The Access requests page (ADR-0044, TSK-50F90E). For anyone who is not a site admin it does not exist: the same
 * 404 as any page that is not there, for the page and for every action. The mark is read from the database on
 * every request.
 */
async function adminOnly(event: RequestEvent) {
	if (!event.locals.account) redirect(303, resolve('/signin'));
	const db = await getDb();
	if (!(await isSiteAdmin(db, event.locals.account.id))) error(404, 'Not found');
	return { db, actorId: event.locals.account.id };
}

export const load: PageServerLoad = async (event) => {
	const { db, actorId } = await adminOnly(event);
	const lists = await listRequests(db, actorId, new Date());
	if (!lists) error(404, 'Not found');
	return lists;
};

const requestId = (data: FormData) => {
	const value = data.get('id');
	return typeof value === 'string' ? value : '';
};

/**
 * Shows the link once, and sends it by email: on a computer to the outbox, published through the email service
 * when it is set. A failure to send never loses the link: it is still shown to copy and send by hand.
 */
async function linkAnswer(
	event: RequestEvent,
	db: Awaited<ReturnType<typeof getDb>>,
	made: NewLink
) {
	const link = `${siteOrigin(event.url.origin)}/join/${made.token}`;
	let mailed: 'sent' | 'not sent' | 'failed' = 'not sent';
	try {
		const mailer = mailerFor(db, {
			hosted: __KAIRAN_HOSTED__,
			apiKey: EMAIL_API_KEY,
			from: EMAIL_FROM
		});
		if (mailer) {
			await mailer.send(
				approvalMail({
					to: made.email,
					link,
					expiresAt: made.expiresAt,
					requestId: made.requestId
				}),
				new Date()
			);
			mailed = 'sent';
		}
	} catch {
		mailed = 'failed';
		// A fixed line: the mailer's own words can repeat the address.
	}
	return {
		shown: { email: made.email, link, expiresAt: made.expiresAt.toISOString(), mailed }
	};
}

const problem = (result: Extract<Done, { ok: false }>) => fail(400, { problem: result.problem });

export const actions = {
	approve: async (event) => {
		const { db, actorId } = await adminOnly(event);
		const data = await event.request.formData();
		// What the admin read, so a request changed since is not approved on it (ADR-0049 rule 10).
		const result = await approveRequest(db, actorId, requestId(data), new Date(), {
			role: data.get('role') ?? '',
			teamName: data.get('teamName') ?? ''
		});
		return result.ok ? linkAnswer(event, db, result) : problem(result);
	},

	newLink: async (event) => {
		const { db, actorId } = await adminOnly(event);
		const id = requestId(await event.request.formData());
		const result = await makeNewLink(db, actorId, id, new Date());
		return result.ok ? linkAnswer(event, db, result) : problem(result);
	},

	decline: async (event) => {
		const { db, actorId } = await adminOnly(event);
		const id = requestId(await event.request.formData());
		const result = await declineRequest(db, actorId, id, new Date());
		return result.ok ? { declined: true as const } : problem(result);
	}
} satisfies Actions;
