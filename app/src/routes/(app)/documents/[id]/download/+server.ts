import { error } from '@sveltejs/kit';
import { contentDisposition } from '#lib/documents/files/names.ts';
import { getDb } from '#lib/server/db/index.ts';
import { downloadDocument } from '#lib/server/documents/download/index.ts';
import {
	claimDownload,
	isHeavyFormat,
	tooManyDownloads
} from '#lib/server/documents/download/limit.ts';
import { catchUp } from '#lib/server/rounds/index.ts';
import type { RequestHandler } from './$types';
import { siteOrigin } from '#lib/server/sign-in/live.ts';

/**
 * `GET /documents/<id>/download?format=md|html|pdf|docx&look=kairan|plain`. Signed out is a redirect
 * to /signin, made once in hooks.server.ts. Every "no" below is the same 404 as a missing document: a
 * document this person cannot read, one that does not exist, and a `format` that is not one of four.
 * PDF and Word share a limit with the team zip: 30 in 15 minutes, then a 429 with Retry-After.
 * `look` is for HTML, PDF and Word, and is the house style when missing or unknown.
 */
export const GET: RequestHandler = async ({ params, locals, url }) => {
	const db = await getDb();
	// PDF and Word are built fresh, so they are counted first: over the limit, nothing is read or built.
	if (locals.account && isHeavyFormat(url.searchParams.get('format'))) {
		const wait = await claimDownload(db, locals.account.id, new Date());
		if (wait > 0) return tooManyDownloads(wait);
	}
	// A round may have ended since the schedule last looked: the file holds what is official now.
	await catchUp(db, locals.account?.id, params.id, new Date());
	const file = locals.account
		? await downloadDocument(
				db,
				locals.account.id,
				params.id,
				url.searchParams.get('format'),
				url.searchParams.get('look'),
				siteOrigin(url.origin)
			)
		: null;
	if (!file) error(404, 'There is no document here.');
	return new Response(file.body as BodyInit, {
		headers: {
			'content-type': file.type,
			// An attachment, so even the HTML file is saved and never drawn on Kairan's own site.
			'content-disposition': contentDisposition(file.name),
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, no-store'
		}
	});
};
