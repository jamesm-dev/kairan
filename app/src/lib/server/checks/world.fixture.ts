/** A small team with a gated onboarding document, for the tests of the clash checker. Not part of the app. */
import { eq } from 'drizzle-orm';
import { openLocal } from '#lib/server/db/local.ts';
import { checkEntry, event, membership, section } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createDocument } from '#lib/server/editor/index.ts';
import { at, shops, T0 } from '#lib/server/rounds/shop.fixture.ts';
import { lockFrom } from '#lib/server/team/key.ts';
import type { Deps } from './worker.ts';

export const ONBOARDING =
	'1. Hand over the laptop on day 1\n2. Give the badge on the first morning\n3. Count the till\n';
/** Ben's change: the laptop comes on day 3, where the line Ana wrote says day 1. */
export const DAY_3 = ONBOARDING.replace('day 1', 'day 3');

export const LOCK = lockFrom('a test secret that is long enough to lock with')!;

/** The free checker, as on a laptop with nothing set. */
export const practiceDeps = (over: Partial<Deps> = {}): Deps => ({
	hosted: false,
	lock: LOCK,
	...over
});

export async function world(roles = ['Editor', 'Editor', 'Viewer']) {
	const opened: Opened = await openLocal('memory://');
	const db: Db = opened.db;
	const fixture = shops(() => db);
	const s = await fixture.shop(roles);
	const made = await createDocument(
		db,
		s.owner,
		{ title: 'Onboarding', text: ONBOARDING, departmentIds: [] },
		at(-100)
	);
	if (!made.ok) throw new Error(made.problem);
	const doc = { ...s, id: made.id };
	const [ben, cat] = s.people as [string, string];
	const labelOf = async (accountId: string) =>
		(await db.select().from(membership).where(eq(membership.accountId, accountId)))[0]!.label;
	const lines = () =>
		db.select().from(section).where(eq(section.documentId, doc.id)).orderBy(section.position);
	const entries = () => db.select().from(checkEntry).where(eq(checkEntry.documentId, doc.id));
	const events = () =>
		db.select().from(event).where(eq(event.documentId, doc.id)).orderBy(event.id);
	return { opened, db, ...fixture, s: doc, ben, cat, labelOf, lines, entries, events, T0, at };
}
export type World = Awaited<ReturnType<typeof world>>;
