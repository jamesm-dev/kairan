/**
 * Which clash checker a document's team is on, for the words on its pages (ADR-0031, ADR-0040 rule 9): the one the
 * site's settings pick, or Claude when the team's own key runs its checks (a saved key from a company with an
 * offered model, failing or not: its checks wait for it and never move to Kairan's key). The caller passes the
 * settings in, so nothing here reads the environment.
 */
import { eq } from 'drizzle-orm';
import { document } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import { isId } from '#lib/server/team/index.ts';
import { chooseMediator, type MediatorSetting } from '../mediator/choose.ts';
import { ownKeys } from './costs.ts';

export async function checkerFor(
	db: Db,
	documentId: string,
	settings: {
		setting: MediatorSetting | undefined;
		hosted: boolean;
		ownerKey: string | undefined;
		/** Whether the settings let a team's own key run at all (`usesTeamKey`). */
		teamKeys: boolean;
	}
): Promise<'off' | 'practice' | 'claude'> {
	const plain = chooseMediator({
		setting: settings.setting,
		hosted: settings.hosted,
		ownerKey: settings.ownerKey
	}).kind;
	// An address that is not a document id finds no team: the page says 404, never a database error.
	if (plain === 'claude' || !settings.teamKeys || !isId(documentId)) return plain;
	const [found] = await db
		.select({ organizationId: document.organizationId })
		.from(document)
		.where(eq(document.id, documentId));
	if (!found?.organizationId) return plain;
	return (await ownKeys(db, [found.organizationId])).has(found.organizationId) ? 'claude' : plain;
}
