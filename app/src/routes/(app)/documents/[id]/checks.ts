import { ANTHROPIC_API_KEY, MEDIATOR } from '$app/env/private';
import type { Limits } from '#lib/server/checks/costs.ts';
import { settingOf } from '#lib/server/checks/settings.ts';
import type { Db } from '#lib/server/db/types.ts';
import { checksShown, type ChecksShown, type CheckerInUse } from '#lib/server/findings/shown.ts';
import { chooseMediator } from '#lib/server/mediator/choose.ts';

/**
 * Which clash checker is in use, as the one place that picks it decides (ADR-0031). The build says whether
 * this is the published site; no request can. A team's saved key is not looked at, as the worker does not
 * until a model has passed the clash test.
 */
export const checkerInUse = (): CheckerInUse =>
	chooseMediator({
		setting: settingOf(MEDIATOR),
		hosted: __KAIRAN_HOSTED__,
		ownerKey: ANTHROPIC_API_KEY
	}).kind;

const NOTHING: ChecksShown = { changes: [], pass: null, lines: [] };

/** What the checker found on this document, for this reader. Nothing for anyone who may not read it. */
export async function loadChecks(
	db: Db,
	accountId: string,
	documentId: string,
	/** The limits for this load, shared with the history so each team's answer is worked out once. */
	limits: Limits
): Promise<ChecksShown> {
	const shown = await checksShown(db, accountId, documentId, checkerInUse(), limits);
	return shown.ok ? { changes: shown.changes, pass: shown.pass, lines: shown.lines } : NOTHING;
}
