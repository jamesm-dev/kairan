import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { contentDisposition } from '#lib/documents/files/names.ts';
import { makeFullCopy } from '#lib/server/backup/export.ts';
import { getDb } from '#lib/server/db/index.ts';
import { keyLock } from '#lib/server/team/key-secret.ts';
import type { RequestHandler } from './$types';

/**
 * `POST /team/backup/copy` is the team's full copy as a zip (ADR-0039). Only the team owner, only from a form
 * that asks for their password again, never a GET: a link or a prefetch cannot pull it. Everyone who is not the
 * team owner gets the same 404 as a page that is not there. A refusal goes back to the page with a short word,
 * and the page says it in its own fixed sentences.
 */
export const POST: RequestHandler = async ({ locals, request, getClientAddress }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const data = await request.formData();
	const typed = data.get('password');
	const result = await makeFullCopy(
		await getDb(),
		locals.account.id,
		typeof typed === 'string' ? typed : '',
		new Date(),
		{ lock: await keyLock(), client: getClientAddress() }
	);
	if (!result.ok) {
		if (result.reason === 'not_owner') error(404);
		const word = result.reason === 'wait' && result.limit ? `copy_${result.limit}` : result.reason;
		redirect(303, `${resolve('/(app)/team/backup')}?refused=${word}`);
	}
	return new Response(result.body as BodyInit, {
		headers: {
			'content-type': 'application/zip',
			'content-disposition': contentDisposition(result.name),
			'x-content-type-options': 'nosniff',
			// The file holds every member's email and the whole record: nothing may keep a copy of it.
			'cache-control': 'private, no-store'
		}
	});
};
