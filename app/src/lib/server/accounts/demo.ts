import type { Db } from '#lib/server/db/types.ts';
import { createAccount, signOut } from './index.ts';

/** The account a local copy opens with. Never reaches the production build (see db/index.ts). */
export const DEMO_ACCOUNT = { email: 'demo@kairan.test', password: 'demo-password' };

/** Adds the demo account unless its email already has one. Its recovery codes are shown nowhere. */
export async function seedDemoAccount(db: Db, now: Date): Promise<boolean> {
	const result = await createAccount(
		db,
		{ ...DEMO_ACCOUNT, confirm: DEMO_ACCOUNT.password },
		now,
		'seed'
	);
	if (!result.ok) return false;
	await signOut(db, result.session.token);
	return true;
}
