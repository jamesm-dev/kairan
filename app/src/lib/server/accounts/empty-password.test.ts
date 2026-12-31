/** TSK-B58243: an account with no password can never sign in, even if the dummy check were to say yes. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { account } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { createAccount, signIn } from './index.ts';

const dummy = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
vi.mock('./password.ts', async (original) => ({
	...(await original<typeof import('./password.ts')>()),
	verifyAgainstDummy: dummy
}));

const T0 = new Date('2026-12-17T09:00:00Z');

describe('TSK-B58243 an account with no password', () => {
	let opened: Opened;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());

	it('is refused outright, whatever the dummy check says', async () => {
		const made = await createAccount(
			opened.db,
			{
				email: 'empty@example.com',
				password: 'correct horse battery',
				confirm: 'correct horse battery'
			},
			T0,
			'c-1'
		);
		if (!made.ok) throw new Error('account not made');
		await opened.db
			.update(account)
			.set({ passwordHash: '' })
			.where(eq(account.id, made.account.id));
		const result = await signIn(
			opened.db,
			{ email: 'empty@example.com', password: 'anything at all' },
			T0,
			'c-2'
		);
		// The slow check ran anyway, so the answer takes as long as a wrong password.
		expect(dummy).toHaveBeenCalledTimes(1);
		expect(result).toEqual({
			ok: false,
			problems: { form: "That email and password don't match." }
		});
		// Nor does an email nobody has, which also takes the dummy path.
		const unknown = await signIn(
			opened.db,
			{ email: 'nobody@example.com', password: 'anything at all' },
			T0,
			'c-3'
		);
		expect(unknown.ok).toBe(false);
	});
});
