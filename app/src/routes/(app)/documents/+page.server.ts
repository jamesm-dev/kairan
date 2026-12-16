import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { listDocumentsFor } from '#lib/server/access/index.ts';
import { IMPORT_ACCEPT, IMPORT_MAX_BYTES } from '#lib/server/documents/import.ts';
import { createPlaces } from '#lib/server/editor/index.ts';
import { discardNewDraft, importNewDraft, listNewDrafts } from '#lib/server/editor/new-drafts.ts';
import { actorOf, text } from '../team/form.ts';
import type { Actions, PageServerLoad } from './$types';

/** In words, the size a file may be: "5 MB". */
const MAX_SIZE = `${IMPORT_MAX_BYTES / 1024 / 1024} MB`;
const TOO_BIG = `This file is too big. Kairan reads files up to ${MAX_SIZE}: split it or remove what it does not need.`;
/** Room for the form's own fields around the file. */
const FORM_ROOM = 64 * 1024;

/**
 * The request's form, read only up to `max` bytes: a body that says nothing of its length, or says
 * less than it sends, stops being read there. Null when it is not a form.
 */
async function formUpTo(request: Request, max: number): Promise<FormData | 'too-big' | null> {
	const declared = request.headers.get('content-length');
	if (declared !== null && Number(declared) > max) return 'too-big';
	if (request.body === null) return null;
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > max) {
			await reader.cancel().catch(() => {});
			return 'too-big';
		}
		chunks.push(value);
	}
	try {
		return await new Response(Buffer.concat(chunks), {
			headers: { 'content-type': request.headers.get('content-type') ?? '' }
		}).formData();
	} catch {
		return null;
	}
}

export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const db = await getDb();
	const places = await createPlaces(db, locals.account.id);
	return {
		documents: await listDocumentsFor(db, locals.account.id),
		// Only whether the person may create: the page needs no names.
		canCreate: places.team || places.departments.length > 0,
		// The person's own drafts of new documents (ADR-0017): nobody else sees them.
		drafts: await listNewDrafts(db, locals.account.id),
		importing: { accept: IMPORT_ACCEPT, maxBytes: IMPORT_MAX_BYTES, maxSize: MAX_SIZE },
		// The search box's words. The page narrows the list itself, so the same filter runs with and
		// without script.
		query: (url.searchParams.get('q') ?? '').slice(0, 200)
	};
};

export const actions = {
	/**
	 * A file becomes a draft of a new document, opened on the new-document page (ADR-0017). Word
	 * files, PDFs and web pages arrive already read into Markdown by the browser, with `from` saying
	 * what they were. The body is read only up to the size limit, whatever its headers say.
	 */
	import: async (event) => {
		const actor = actorOf(event);
		const data = await formUpTo(event.request, IMPORT_MAX_BYTES + FORM_ROOM);
		if (data === 'too-big') return fail(413, { importProblem: TOO_BIG });
		if (data === null) return fail(400, { importProblem: 'Choose a file to import.' });
		const file = data.get('file');
		if (!(file instanceof File) || file.size === 0 || file.name === '')
			return fail(400, { importProblem: 'Choose a file to import.' });
		if (file.size > IMPORT_MAX_BYTES) return fail(413, { importProblem: TOO_BIG });
		const from = text(data, 'from');
		const made = await importNewDraft(
			await getDb(),
			actor,
			{
				name: file.name,
				type: file.type,
				bytes: new Uint8Array(await file.arrayBuffer()),
				read:
					from === ''
						? undefined
						: {
								from,
								title: text(data, 'title'),
								notes: data.getAll('note').filter((note) => typeof note === 'string')
							}
			},
			new Date()
		);
		if (!made.ok) return fail(400, { importProblem: made.problem });
		redirect(303, `${resolve('/(app)/documents/new')}?draft=${made.id}`);
	},
	/** Removes one of the person's own drafts. Gone already: nothing to say. */
	discard: async (event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const done = await discardNewDraft(await getDb(), actor, text(data, 'draft'));
		if (!done.ok) return fail(400, { draftProblem: done.problem });
		return { discarded: true };
	}
} satisfies Actions;
