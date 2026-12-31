import type { Cookies } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE, createAccount } from '#lib/server/accounts/index.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { sessionFromCookie } from './session-cookie.ts';

const T0 = new Date('2026-12-15T09:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

/** A cookie jar that remembers what was set and deleted. */
function jar(token?: string) {
	const sets: { name: string; value: string; expires?: Date }[] = [];
	const deletes: string[] = [];
	const cookies = {
		get: (name: string) => (name === SESSION_COOKIE ? token : undefined),
		set: (name: string, value: string, options: { expires?: Date }) =>
			sets.push({ name, value, expires: options.expires }),
		delete: (name: string) => deletes.push(name)
	} as unknown as Cookies;
	return { cookies, sets, deletes };
}

describe('TSK-186C54 the session cookie follows its session', () => {
	let opened: Opened;
	let token: string;
	const open = () => Promise.resolve(opened.db);

	beforeAll(async () => {
		opened = await openLocal('memory://');
		const made = await createAccount(
			opened.db,
			{ email: 'cookie@example.com', password: 'a long password', confirm: 'a long password' },
			T0,
			'203.0.113.7'
		);
		if (!made.ok) throw new Error('could not make the account');
		token = made.session.token;
	});
	afterAll(() => opened.close());

	it('touches nothing without a cookie', async () => {
		const { cookies, sets, deletes } = jar();
		const never = () => Promise.reject(new Error('the database was opened'));
		expect(await sessionFromCookie(cookies, T0, never)).toBeNull();
		expect([sets, deletes]).toEqual([[], []]);
	});

	it('leaves a fresh cookie alone', async () => {
		const { cookies, sets } = jar(token);
		const now = new Date(T0.getTime() + 1 * DAY);
		expect((await sessionFromCookie(cookies, now, open))?.email).toBe('cookie@example.com');
		expect(sets).toEqual([]);
	});

	it('sends a renewed cookie, 30 days from now, once under 15 days are left', async () => {
		const { cookies, sets } = jar(token);
		const now = new Date(T0.getTime() + 20 * DAY);
		expect((await sessionFromCookie(cookies, now, open))?.email).toBe('cookie@example.com');
		expect(sets).toHaveLength(1);
		expect(sets[0]).toMatchObject({ name: SESSION_COOKIE, value: token });
		expect(sets[0]?.expires?.getTime()).toBe(now.getTime() + 30 * DAY);
	});

	it('deletes a cookie that matches no session', async () => {
		const { cookies, sets, deletes } = jar('not-a-session');
		expect(await sessionFromCookie(cookies, T0, open)).toBeNull();
		expect([sets, deletes]).toEqual([[], [SESSION_COOKIE]]);
	});
});
