import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/**
 * The dashboard's transport: two reads (`state`, `board`) and seventeen writes, JSON in and out
 * (design/API Surface.md). Non-2xx answers carry `{ error: "<a sentence>" }`, which the page shows
 * inline where the action was taken.
 *
 * Development only. The published site answers 404 here and holds none of the code below: the
 * import sits inside the branch that the build removes.
 */

const NO_STORE = { 'cache-control': 'no-store' };

export const GET: RequestHandler = async ({ params }) => {
	if (!__KAIRAN_HOSTED__) {
		const { readManagement, ManagementError } = await import('#lib/server/management/index.ts');
		try {
			const { plan, board, today } = readManagement();
			if (params.op === 'state') return json({ ...plan, today }, { headers: NO_STORE });
			if (params.op === 'board') return json(board, { headers: NO_STORE });
			return json({ error: 'there is no such read' }, { status: 404, headers: NO_STORE });
		} catch (failure) {
			if (failure instanceof ManagementError) {
				return json({ error: failure.message }, { status: failure.status, headers: NO_STORE });
			}
			throw failure;
		}
	}
	error(404, 'Not found');
};

export const POST: RequestHandler = async ({ params, request, url }) => {
	if (!__KAIRAN_HOSTED__) {
		const { writeManagement, ManagementError } = await import('#lib/server/management/index.ts');
		// A page on another site must not be able to write to a developer's board.
		const origin = request.headers.get('origin');
		if (origin !== null && origin !== url.origin) {
			return json(
				{ error: 'that request came from another site' },
				{ status: 403, headers: NO_STORE }
			);
		}
		try {
			const body: unknown = await request.json().catch(() => ({}));
			const payload =
				typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
			return json(writeManagement(params.op, payload) ?? {}, { headers: NO_STORE });
		} catch (failure) {
			if (failure instanceof ManagementError) {
				return json({ error: failure.message }, { status: failure.status, headers: NO_STORE });
			}
			// A refusal we did not write: never a bare stack trace in the page.
			console.error('management write failed:', failure);
			return json(
				{ error: 'that did not save: the database refused it' },
				{ status: 500, headers: NO_STORE }
			);
		}
	}
	error(404, 'Not found');
};
