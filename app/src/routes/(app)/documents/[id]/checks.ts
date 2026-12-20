import { ANTHROPIC_API_KEY, MEDIATOR } from '$app/env/private';
import type { Limits } from '#lib/server/checks/costs.ts';
import { checkerFor } from '#lib/server/checks/in-use.ts';
import { settingOf } from '#lib/server/checks/settings.ts';
import type { Db } from '#lib/server/db/types.ts';
import { checksShown, type ChecksShown, type CheckerInUse } from '#lib/server/findings/shown.ts';
import { usesTeamKey } from '#lib/server/mediator/choose.ts';

/**
 * Which clash checker is in use for this document's team, as the one place that picks it decides (ADR-0031). The
 * build says whether this is the published site; no request can. A team whose own key runs its checks (a model with
 * a recorded passing score, ADR-0040 rule 9) is on Claude, whether or not Kairan has a key of its own.
 */
export const checkerInUse = (db: Db, documentId: string): Promise<CheckerInUse> => {
	const setting = settingOf(MEDIATOR);
	return checkerFor(db, documentId, {
		setting,
		hosted: __KAIRAN_HOSTED__,
		ownerKey: ANTHROPIC_API_KEY,
		teamKeys: usesTeamKey(setting, __KAIRAN_HOSTED__)
	});
};

const NOTHING: ChecksShown = { changes: [], pass: null, lines: [] };

/** What the checker found on this document, for this reader. Nothing for anyone who may not read it. */
export async function loadChecks(
	db: Db,
	accountId: string,
	documentId: string,
	/** The limits for this load, shared with the history so each team's answer is worked out once. */
	limits: Limits
): Promise<ChecksShown> {
	const shown = await checksShown(
		db,
		accountId,
		documentId,
		await checkerInUse(db, documentId),
		limits
	);
	return shown.ok ? { changes: shown.changes, pass: shown.pass, lines: shown.lines } : NOTHING;
}
