/** TSK-78C2C6: the Account password form and the sign-in recovery step carry the "withdraw my assistants' keys" choice. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { authenticate, createToken } from '#lib/server/agents/tokens.ts';
import { openLocal } from '#lib/server/db/local.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { createTeam } from '#lib/server/team/index.ts';
import { createAccount } from './index.ts';

// The pages ask for the database by name; here it is the one this test opened.
const current: { db?: Db } = {};
vi.mock('#lib/server/db/index.ts', () => ({ getDb: () => Promise.resolve(current.db!) }));

const OLD = 'correct horse battery';
const NEW = 'a brand new passphrase';

describe('TSK-78C2C6 the keys choice on the password forms', () => {
	let opened: Opened;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		current.db = opened.db;
	});
	afterAll(() => opened.close());

	/** A team owner with one assistant key. */
	const owner = async () => {
		const email = `forms${++n}@example.com`;
		const made = await createAccount(
			db(),
			{ email, password: OLD, confirm: OLD },
			new Date(),
			'c-f'
		);
		if (!made.ok) throw new Error('account not made');
		const team = await createTeam(db(), made.account.id, `Forms ${n}`, new Date());
		if (!team.ok) throw new Error(team.problem);
		const key = await createToken(db(), made.account.id, { name: 'Helper' }, new Date());
		if (!key.ok) throw new Error(key.problem);
		return {
			id: made.account.id,
			email,
			token: made.session.token,
			codes: made.recoveryCodes,
			key: key.token
		};
	};
	const works = async (key: string) =>
		(await authenticate(db(), `Bearer ${key}`, 'c-k', new Date())).ok;
	const post = (path: string, fields: Record<string, string>) =>
		new Request(`http://kairan.test${path}`, { method: 'POST', body: new URLSearchParams(fields) });
	const cookies = (token = '') => ({ get: () => token, set: () => {}, delete: () => {} });

	const changeOnAccount = async (
		who: Awaited<ReturnType<typeof owner>>,
		extra: Record<string, string>
	) => {
		const page = await import('../../../routes/(app)/account/+page.server.ts');
		return page.actions.password({
			locals: { account: { id: who.id, email: who.email } },
			request: post('/account?/password', { current: OLD, password: NEW, confirm: NEW, ...extra }),
			cookies: cookies(who.token),
			getClientAddress: () => 'c-form'
		} as never);
	};
	const recoverOnSignIn = async (
		who: Awaited<ReturnType<typeof owner>>,
		extra: Record<string, string>
	) => {
		const page = await import('../../../routes/signin/+page.server.ts');
		// A recovery signs the person in and sends them on: anything else means it did not happen.
		await expect(
			page.actions.recover({
				locals: {},
				url: new URL('http://kairan.test/signin?/recover'),
				request: post('/signin?/recover', {
					email: who.email,
					code: who.codes[0]!,
					password: NEW,
					confirm: NEW,
					...extra
				}),
				cookies: cookies(),
				getClientAddress: () => 'c-form'
			} as never)
		).rejects.toMatchObject({ status: 303 });
	};

	it('Account: a box left unticked keeps the keys; a post without the mark withdraws them', async () => {
		const kept = await owner();
		expect(await changeOnAccount(kept, { shown: '1' })).toEqual({ where: 'password', saved: true });
		expect(await works(kept.key)).toBe(true);
		const withdrawn = await owner();
		expect(await changeOnAccount(withdrawn, {})).toEqual({ where: 'password', saved: true });
		expect(await works(withdrawn.key)).toBe(false);
		const ticked = await owner();
		expect(await changeOnAccount(ticked, { shown: '1', withdraw: 'on' })).toEqual({
			where: 'password',
			saved: true
		});
		expect(await works(ticked.key)).toBe(false);
	});

	it('sign-in recovery: a box left unticked keeps the keys; a post without the mark withdraws them', async () => {
		const kept = await owner();
		await recoverOnSignIn(kept, { shown: '1' });
		expect(await works(kept.key)).toBe(true);
		const withdrawn = await owner();
		await recoverOnSignIn(withdrawn, {});
		expect(await works(withdrawn.key)).toBe(false);
		const ticked = await owner();
		await recoverOnSignIn(ticked, { shown: '1', withdraw: 'on' });
		expect(await works(ticked.key)).toBe(false);
	});
});
