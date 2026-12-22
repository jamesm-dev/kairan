import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { NOT_ON, NOT_YOUR_PASSWORD, TOO_BIG } from '#lib/server/backup/export.ts';
import { ownerOf } from '#lib/server/team/index.ts';
import { keyLock } from '#lib/server/team/key-secret.ts';
import type { PageServerLoad } from './$types';

/** What a refused download says, by the short word the redirect carries: only these fixed sentences, never the query. */
const REFUSED: Record<string, string> = {
	password: NOT_YOUR_PASSWORD,
	wait: 'Too many wrong passwords. Wait a few minutes, then try again.',
	copy_soon: 'A copy was made a moment ago. Wait ten minutes, then make the next.',
	copy_day: 'Ten copies were made in the last day. Try again tomorrow.',
	too_big: TOO_BIG,
	not_on: NOT_ON,
	person_only: 'Only you, signed in with your password, can download the team’s data.'
};

/** The team owner's Team data page: the full copy (ADR-0039). Everyone else gets the Team pages' 404 (see +layout.server.ts). */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.account) redirect(303, resolve('/signin'));
	const db = await getDb();
	if (!(await ownerOf(db, locals.account.id))) error(404);
	const asked = url.searchParams.get('refused') ?? '';
	return {
		ready: (await keyLock()) !== null,
		refused: Object.hasOwn(REFUSED, asked) ? REFUSED[asked]! : null
	};
};
