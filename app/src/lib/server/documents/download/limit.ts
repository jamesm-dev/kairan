/**
 * How often one person may ask for the heavy downloads (TSK-78C2C6): the whole-team zip and a document as PDF
 * or Word, which are built fresh each time. They share one count per person, in the attempt counters, in
 * fixed 15-minute windows, the way a key's requests are counted (ADR-0034). Markdown and HTML stay free.
 * The count is claimed before anything is read or built.
 */
import { claimRequest } from '#lib/server/agents/tokens.ts';
import type { Db } from '#lib/server/db/types.ts';
import { parseFormat } from './index.ts';

/** Heavy downloads one person may make in one window, the zip and the PDF and Word files together. */
export const HEAVY_DOWNLOADS_PER_WINDOW = 30;

/** Whether a `format` asks for a file that is built fresh: PDF or Word. */
export const isHeavyFormat = (format: string | null): boolean => {
	const kind = parseFormat(format);
	return kind === 'pdf' || kind === 'docx';
};

/** Counts one heavy download for the person, and says how long to wait in milliseconds: 0 allows it. */
export const claimDownload = (db: Db, accountId: string, now: Date): Promise<number> =>
	claimRequest(db, accountId, now, HEAVY_DOWNLOADS_PER_WINDOW, 'download');

/** The answer to a person over the limit: 429, when to come back, and one plain sentence. */
export function tooManyDownloads(waitMs: number): Response {
	return new Response(
		'You have downloaded a lot in a short time, so please wait a few minutes and try again.',
		{
			status: 429,
			headers: {
				'retry-after': String(Math.max(1, Math.ceil(waitMs / 1000))),
				'content-type': 'text/plain; charset=utf-8',
				'cache-control': 'private, no-store',
				'x-content-type-options': 'nosniff'
			}
		}
	);
}
