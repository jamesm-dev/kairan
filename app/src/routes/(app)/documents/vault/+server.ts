import { error } from '@sveltejs/kit';
import { contentDisposition } from '#lib/documents/files/names.ts';
import { getDb } from '#lib/server/db/index.ts';
import { claimDownload, tooManyDownloads } from '#lib/server/documents/download/limit.ts';
import { downloadVault, isTooBig } from '#lib/server/documents/download/vault.ts';
import { catchUpTeam } from '#lib/server/rounds/index.ts';
import type { RequestHandler } from './$types';
import { siteOrigin } from '#lib/server/sign-in/live.ts';

/**
 * `GET /documents/vault` is the whole team as a zip that opens as an Obsidian vault;
 * `GET /documents/vault?department=<id>` is one department. It holds only what this person can read.
 * Signed out is a redirect to /signin, made once in hooks.server.ts. Every "no" below is the same 404:
 * no team, another team's department, a department this person cannot see, an id that is not an id.
 * A person over 30 heavy downloads in 15 minutes (this and PDF or Word files) gets a 429 and a Retry-After.
 * A vault too big to send at once is a 413 with words saying to download one department at a time.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
	const wanted = url.searchParams.get('department');
	const db = await getDb();
	// Counted first: over the limit, nothing is read or built.
	if (locals.account) {
		const wait = await claimDownload(db, locals.account.id, new Date());
		if (wait > 0) return tooManyDownloads(wait);
	}
	// A round may have ended since the schedule last looked: the zip holds what is official now.
	await catchUpTeam(db, locals.account?.id, new Date());
	const file = locals.account
		? await downloadVault(
				db,
				locals.account.id,
				// A form sends an empty choice for the whole team.
				wanted === null || wanted === '' ? null : wanted,
				siteOrigin(url.origin)
			)
		: null;
	if (!file) error(404, 'There is no document here.');
	if (isTooBig(file)) {
		// A plain page, so a person without script reads the words too.
		return new Response(
			`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="robots" content="noindex"><title>Too big · Kairan</title><body><h1>Too big to download</h1><p>${file.words}</p><p><a href="/documents">Back to documents</a></p></body></html>`,
			{
				status: 413,
				headers: {
					'content-type': 'text/html; charset=utf-8',
					'cache-control': 'private, no-store',
					'x-content-type-options': 'nosniff'
				}
			}
		);
	}
	return new Response(file.body as BodyInit, {
		headers: {
			'content-type': file.type,
			'content-disposition': contentDisposition(file.name),
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, no-store'
		}
	});
};
