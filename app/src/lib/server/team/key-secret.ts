import { TEAM_KEY_SECRET } from '$app/env/private';
import { databaseUrl } from '#lib/server/db/index.ts';
import { isPostgresUrl } from '#lib/server/db/postgres.ts';
import { lockFrom } from './key.ts';

/**
 * What the team keys are locked under (ADR-0021 rule 6): TEAM_KEY_SECRET, or null when it is unset or
 * too short. Only where the data is local, and never in the published build, does a local secret stand
 * in: a key saved next to Supabase must be one the published site can open.
 */
export async function keyLock(): Promise<Buffer | null> {
	const set = TEAM_KEY_SECRET?.trim();
	if (set) return lockFrom(set);
	if (__KAIRAN_HOSTED__) return null;
	const url = databaseUrl();
	if (!url || isPostgresUrl(url)) return null;
	const { localSecret } = await import('#lib/server/db/local.ts');
	return lockFrom(localSecret(url));
}
